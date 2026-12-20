select count(*),sum(gen),count(finished),min(gen),max(gen) from ranges;
select round(extract(epoch from percentile_disc(.95) within group(order by finished)-min(received_at))::numeric,3) as sec95,round(extract(epoch from max(finished)-min(received_at))::numeric,3) as sec100,count(*) filter(where finished<=received_at+interval '60 seconds') as ranges60,round(extract(epoch from avg(finished-claimed))::numeric,4) from ranges cross join market_command where request_id='start';
select guarded(0,1,38);
select count(*),sum(credited),sum(shortfall) from effects;
select count(*) from decision where market_id=2 and (last_rev<>1 or payout<>2 or shortfall<>0);
select revision,count(*) from outbox group by 1 order by 1;
select count(*) from (select wallet_id,sum(amount*((credit='available')::int-(debit='available')::int)) a,sum(amount*((credit='held')::int-(debit='held')::int)) h,max(seq) v,count(distinct seq) nv from journal group by 1) j full join wallet w on w.id=j.wallet_id where (a,h,v,nv) is distinct from (w.available,w.held,w.seq,w.seq);
select deadlocks from pg_stat_database where datname=current_database();
