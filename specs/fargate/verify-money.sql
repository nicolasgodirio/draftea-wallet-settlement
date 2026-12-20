select count(*) from (select wallet_id,sum(amount*((credit='available')::int-(debit='available')::int)) a,sum(amount*((credit='held')::int-(debit='held')::int)) h,max(seq) v,count(distinct seq) nv from journal group by 1) j full join wallet w on w.id=j.wallet_id where (a,h,v,nv) is distinct from (w.available,w.held,w.seq,w.seq);
select deadlocks from pg_stat_database where datname=current_database();
select split_part(intent,':',1),wallet_id=2,count(*) from decision where outcome='accepted' group by 1,2 order by 1,2;
