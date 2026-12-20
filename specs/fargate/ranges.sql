INSERT INTO market(id) VALUES (2);
INSERT INTO decision(intent,wallet_id,market_id,stake,outcome)
 SELECT 's'||i,2+(i-1)%25000,2,1,'accepted' FROM generate_series(1,500000)i;
INSERT INTO journal SELECT w.id,w.seq+1+(i-1)/25000,'s'||i,'available','held',1,0,1
 FROM generate_series(1,500000)i JOIN wallet w ON w.id=2+(i-1)%25000;
UPDATE wallet SET seq=seq+20,available=available-20,held=held+20 WHERE id BETWEEN 2 AND 25001;
INSERT INTO outbox SELECT intent,0 FROM decision WHERE market_id=2;
CREATE TABLE ranges(id int PRIMARY KEY, gen int default 0, expires timestamptz default '-infinity', finished timestamptz, claimed timestamptz);
CREATE INDEX eligible ON ranges(expires,id) where finished is null;
CREATE TABLE budget(k int primary key, tick bigint, used int);
INSERT INTO budget values (1,0,0);
CREATE FUNCTION take(n int) returns table(rid int,token int) language plpgsql AS $$
declare t bigint; allowed int; cnt int; now_at timestamptz;
begin
 perform from budget where k=1 for update;
 now_at:=clock_timestamp(); t:=floor(extract(epoch from now_at)*10);
 select least(n,12-case when tick=t then used else 0 end,150-(select count(*) from ranges where finished is null and expires>now_at)) into allowed from budget where k=1;
 if allowed<=0 or not exists(select from active_job where market_id=2 and revision=1) then return; end if;
 return query with q as (select id from ranges where finished is null and expires<=now_at order by expires,id limit allowed for update skip locked)
 update ranges r set gen=gen+1,claimed=now_at,expires=now_at+interval '3 seconds' from q where r.id=q.id returning r.id,r.gen;
 get diagnostics cnt=row_count;
 if cnt>0 then update budget set used=cnt+case when tick=t then used else 0 end,tick=t where k=1;end if;
end $$;
CREATE FUNCTION guarded(rid int, token int, idx int) returns text language plpgsql AS $$
begin
 perform from ranges where id=rid and gen=token and finished is null and expires>clock_timestamp() for share;
 if not found or idx not between 1 and 100 then return 'stale';end if;
 return apply_bet('s'||(100*rid+idx),1);
end $$;
