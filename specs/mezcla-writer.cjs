// Ensayo de laboratorio. PostgreSQL 16 exclusivo y desechable con WALLET_TEST_DSN y pg 8.
// 12 sesiones de aceptación. Las mismas 32 de liquidación con y sin cadencia.
const {Client}=require('pg')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {randomUUID}=require('node:crypto')
const assert=require('node:assert/strict')
const ns='bench_'+randomUUID().replaceAll('-','')
const connectionString=process.env.WALLET_TEST_DSN
assert(connectionString,'Usar una base exclusiva desechable')
const clients=[]
async function open(){
  const c=new Client({connectionString})
  await c.connect()
  clients.push(c)
  await c.query('SET search_path TO '+ns+',pg_catalog')
  return c
}
// --tasas intercala las cuatro cargas. Sin opciones se reproduce el ensayo original.
const rates=process.argv.includes('--tasas')
const seconds=2, bets=12000*seconds
const order=rates ? [0,10000,13000,12000, 10000,12000,0,13000, 12000,13000,10000,0, 13000,0,12000,10000]
  : ['solo','regulado','libre','libre','solo','regulado','regulado','libre','solo']
const trials=[10000,...order]
function rate(mode){
  return typeof mode==='number'?mode:mode==='regulado'?10000:0
}
function quantity(mode){
  return seconds*(mode==='libre'?10000:rate(mode))
}
const preload=trials.reduce((sum,m)=>sum+quantity(m),0)
const src=readFileSync(join(__dirname,'capacidad.sql'),'utf8')
const schema=src.slice(0,src.indexOf('INSERT INTO mark VALUES(0'))
 .replaceAll('sizing',ns)
 .replace('100000,0,0,0 FROM fixture','1000000,0,0,0 FROM fixture')
 .replace('(sample_loop.i-1)*7919','(sample_loop.i-1)::bigint*7919')
 .replace(/CREATE INDEX outbox_pending[^;]+;/,'')
 .replace(', sent_at timestamptz','').replaceAll('now(),NULL)','now())')
 .replace('CREATE PROCEDURE sample(p int)',`
 CREATE UNLOGGED TABLE timing(trial int, op int, service float8[], finish float8[], overdue float8[]);
 CREATE PROCEDURE sample(p int,lo int,n int,workers int,idx int,trial int,rps int,origin timestamptz)`)
 .replace('DECLARE',`DECLARE
 planned timestamptz; started timestamptz; ended timestamptz;
 service float8[]:='{}'; finish float8[]:='{}'; overdue float8[]:='{}';`)
 .replace(' <<sample_loop>>',` IF trial>=0 AND p=1 THEN m:='00000000-0000-0000-0000-000000000003'; END IF;
 <<sample_loop>>`)
 .replace('1..50000 LOOP',`lo+idx..lo+n-1 BY workers LOOP
   IF trial>=0 THEN
     planned:=origin+CASE WHEN rps=0 THEN interval '0' ELSE
       ((i-lo)::float8/rps)*interval '1 second' END;
     IF clock_timestamp()<planned THEN PERFORM pg_sleep_until(planned); END IF;
     started:=clock_timestamp();
   END IF;`)
 .replace('COMMIT;',`COMMIT;
   IF trial>=0 THEN
     ended:=clock_timestamp();
     service:=array_append(service,1000*extract(epoch FROM ended-started)::float8);
     finish:=array_append(finish,1000*extract(epoch FROM ended-origin)::float8);
     overdue:=array_append(overdue,1000*extract(epoch FROM ended-planned)::float8);
   END IF;`)
 .replace('END LOOP;',`END LOOP;
 IF trial>=0 THEN INSERT INTO timing VALUES(trial,p,service,finish,overdue); END IF;`)
assert(schema.includes('BY workers') && !schema.includes('sent_at'))
async function main(){
 const db=await open()
 console.error((await db.query("SELECT current_setting('server_version') AS pg, current_setting('synchronous_commit') AS sync,current_setting('wal_level') AS wal")).rows)
 await db.query(schema)
 const pool=await Promise.all(Array.from({length:44},open))
 await Promise.all(pool.slice(0,8).map((c,i)=>c.query('CALL sample(1,1,'+preload+',8,'+i+',-1,0,NULL)')))
 await db.query("UPDATE market SET accepting=false; INSERT INTO market VALUES ('00000000-0000-0000-0000-000000000003',true)")
 let lo=1
 for(const [t,mode] of trials.entries()){
   const settled=quantity(mode)
   const start=(await db.query("SELECT (clock_timestamp()+ interval '250 ms')::text AS t")).rows[0].t
   const run=(p,offset,n,rps,group)=>group.map((c,i)=>c.query('CALL sample($1,$2,$3,$4,$5,$6,$7,$8)',[p,offset,n,group.length,i,t,rps,start]))
   const jobs=run(1,1+preload+t*bets,bets,12000,pool.slice(0,12))
   if(settled){
     jobs.push(...run(2,lo,settled,rate(mode),pool.slice(12)))
     lo+=settled
   }
   await Promise.all(jobs)
   const r=(await db.query(`
     WITH times AS (SELECT op,s,f,d FROM timing,LATERAL unnest(service,finish,overdue) x(s,f,d) WHERE trial=$1)
     SELECT count(*) FILTER (WHERE op=1)::int AS placed,count(*) FILTER (WHERE op=2)::int AS settled,
       round((percentile_disc(.99) WITHIN GROUP (ORDER BY s) FILTER (WHERE op=1))::numeric,3) AS p99_sql_ms,
       round((percentile_disc(.99) WITHIN GROUP (ORDER BY d) FILTER (WHERE op=1))::numeric,3) AS p99_scheduled_ms,
       count(*) FILTER (WHERE op=1 AND f<=2000)::int AS placed_2s,
       round(max(f) FILTER (WHERE op=1)::numeric,2) AS placed_end_ms,
       round(max(f) FILTER (WHERE op=2)::numeric,2) AS settled_end_ms
     FROM times`,[t])).rows[0]
   assert.equal(r.placed,bets)
   assert.equal(r.settled,settled)
   if(t===0)console.log('trial,mode,'+Object.keys(r).join(','))
   console.log([t,t?mode:'warmup',...Object.values(r)].join(','))
 }
 const checks=(await db.query(`
   SELECT (SELECT count(*)::int FROM bet) AS bets,(SELECT count(*)::int FROM settlement) AS settled,
   (SELECT count(*)::int FROM outbox) AS events,(SELECT count(*)::int FROM journal) AS entries,
   sum(held)::bigint AS held,bool_and(available>=0 AND held>=0) AS positive FROM wallet`)).rows[0]
 const total=preload+trials.length*bets
 assert.deepEqual(checks,{bets:total,settled:preload,events:2*(total+preload),entries:total+preload,held:String(10000*(total-preload)),positive:true})
 console.error(checks)
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>Promise.all(clients.map(c=>c.end())))
