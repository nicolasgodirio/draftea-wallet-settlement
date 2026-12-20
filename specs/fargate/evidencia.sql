-- Las filas de effects son insert-only. Ejecutar antes de congelar o truncar
-- los timestamps de commit de esta instancia temporal.
with t as (select extract(epoch from (pg_xact_commit_timestamp(e.xmin)-c.received_at)) dt
from effects e cross join market_command c where c.request_id='start')
select count(*),count(dt),round(percentile_disc(.95) within group(order by dt),6),round(max(dt),6),count(*) filter(where dt<=60),count(*) filter(where dt<=300) from t;
select count(*) filter(where abs(credited)<>2 or shortfall<>0 or o.intent is null or j1.ref is null or j2.ref is null) from effects e
left join outbox o using(intent,revision)
left join journal j1 on j1.ref=e.intent and j1.revision=e.revision and j1.line=1
left join journal j2 on j2.ref=e.intent and j2.revision=e.revision and j2.line=2;
