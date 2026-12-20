// node specs/c1/run.cjs > resultados.csv con pg 8 y una base desechable
const {Client}=require('pg')
const {randomUUID}=require('node:crypto')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const read=file=>fs.readFileSync(__dirname+'/'+file,'utf8')
const connectionString=process.env.WALLET_TEST_DSN
assert(connectionString,'Falta WALLET_TEST_DSN')
const schema='bench_'+randomUUID().replaceAll('-','')
const pool=[]
async function connect(){
  const c=new Client({connectionString,statement_timeout:30000})
  await c.connect()
  pool.push(c)
  await c.query("SET search_path="+schema+",pg_catalog; SET default_transaction_isolation='read committed'; SET commit_siblings=0")
  return c
}
const market=read('../../src/market.sql')
function permission(original){
  let fn=market.slice(market.indexOf('CREATE FUNCTION read_market'),market.indexOf('-- Iniciar sin locks'))
  const query='SELECT * INTO STRICT m FROM market WHERE id=mid;'
  assert(fn.includes(query))
  if(original) fn=fn.replace('PERFORM pg_advisory_xact_lock_shared(731,mid);','')
  // La misma sentencia que lee el estado observa el snapshot del permiso.
  return fn.replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION').replace(query,`
    PERFORM set_config('bench.checked',clock_timestamp()::text,true);
    SELECT * INTO STRICT m FROM market WHERE id=mid
      AND set_config('bench.seen',pg_current_snapshot()::text,true) IS NOT NULL ${original?'FOR SHARE':''};`)
}
async function seed(db,kind,n,rate){
  const total=rate*335/100
  await db.query(`
    TRUNCATE market_command,settlement_job,market,decision,wallet,journal,outbox,effects,samples,phase;
    INSERT INTO market(id) VALUES(1);
    INSERT INTO wallet SELECT i,1000000,0,1 FROM generate_series(1,${n}) i;
    INSERT INTO journal SELECT id,1,'seed'||id,'cash','available',available,-1,1 FROM wallet;`)
  if(kind==='close')return
  await db.query(`
    INSERT INTO decision(intent,wallet_id,market_id,stake,outcome)
      SELECT i::text,1+(i-1)%${n},1,1,'accepted' FROM generate_series(1,${total}) i;
    INSERT INTO journal SELECT wallet_id,1+row_number() OVER (PARTITION BY wallet_id ORDER BY intent),
      intent,'available','held',1,0,1 FROM decision;
    INSERT INTO outbox SELECT intent,0 FROM decision;
    UPDATE wallet SET available=available-q.n,held=q.n,seq=seq+q.n FROM
      (SELECT wallet_id,count(*) n FROM decision GROUP BY wallet_id) q WHERE id=q.wallet_id;
    SELECT request_change(1,'initial',1,'win');`)
  await db.query('SELECT finish_change(1,1)')
}
// Comparar la proyección por wallet con todas las partidas e identidades por operación.
async function verify(db,kind,successes,offered){
  const {rows:[r]}=await db.query(`
    WITH balances AS (
      SELECT wallet_id, count(DISTINCT seq) versions,
        sum(CASE WHEN credit='available' THEN amount WHEN debit='available' THEN -amount ELSE 0 END) avail,
        sum(CASE WHEN credit='held' THEN amount WHEN debit='held' THEN -amount ELSE 0 END) held
      FROM journal GROUP BY wallet_id
    ) SELECT bool_and((w.available,w.held,w.seq)=(b.avail,b.held,b.versions)) balanced,
      (SELECT count(*)::int FROM effects) effects,
      (SELECT count(*)::int FROM decision WHERE outcome='accepted') bets,
      (SELECT count(*)::int FROM outbox) events,
      (SELECT count(*)::int FROM journal WHERE revision>=0) lines,
      (SELECT count(*)::int FROM pending_transition) pending,
      (SELECT count(*)::int FROM active_job) active,
      (SELECT revision FROM market) rev,(SELECT disputed FROM market) disputed,
      (SELECT accepting FROM market) accepting
    FROM wallet w JOIN balances b ON w.id=b.wallet_id`)
  const bets=kind==='close'?successes:offered, effects=kind==='close'?0:successes
  assert.deepEqual(r,{balanced:true,effects,bets,events:bets+effects,lines:bets+2*effects,pending:0,
    active:kind==='correction'?1:0,rev:kind==='close'?0:kind==='dispute'?1:2,disputed:kind==='dispute',accepting:false})
}
async function main(){
  const db=await connect()
  await db.query('CREATE SCHEMA '+schema)
  console.error((await db.query("SELECT version(),current_setting('fsync') fsync,current_setting('synchronous_commit') sync")).rows)
  await db.query(market+read('../../src/proof.sql')+read('load.sql'))
  for(let i=0;i<8;i++)await Promise.all(Array.from({length:8},connect))
  const writer=await connect()
  let header=false
  for(let trial=1;trial<=+(process.env.REPS||3);trial++){
    for(const us of [0,2000]){
      for(const kind of ['close','dispute','correction']){
        const [n,rate]=kind==='close'?[64,12200]:[48,11000]
        for(const original of trial%2?[true,false]:[false,true]){
          const group=pool.slice(1,n+1)
          await db.query(permission(original))
          await seed(db,kind,n,rate)
          await Promise.all([...group,writer].map(c=>c.query('SET commit_delay='+us)))
          const t0=(await db.query("SELECT (clock_timestamp()+interval '1.55s')::text t")).rows[0].t
          await Promise.all([writer.query('CALL change_market($1,$2,$3)',[kind,original,t0]),
            ...group.map((c,i)=>c.query('CALL load_worker($1,$2,$3,$4,$5)',[kind,i+1,n,rate,t0]))])
          const {rows:[r]}=await db.query('SELECT * FROM measurement')
          const row={trial,kind,variant:original?'original':'C1',n,rate,us,...r}
          if(!header){console.log(Object.keys(row).join(','));header=true}
          console.log(Object.values(row).join(','))
          assert.equal(+r.offered,rate*335/100)
          for(const key of ['old_visible','old_after_persist','old_after_drain','old_after_finish'])assert.equal(+r[key],0,key)
          if(!original){
            assert.equal(+r.active_after_1s,n)
            assert(+r.rejected_after_finish>=rate)
            assert(+r.pre_tps>=rate*0.95,'caudal previo insuficiente')
          }
          await verify(db,kind,+r.successes,+r.offered)
        }
      }
    }
  }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
  const [db,...others]=pool
  await Promise.allSettled(others.map(c=>c.end()))
  if(db)try{await db.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE')}finally{await db.end()}
})
