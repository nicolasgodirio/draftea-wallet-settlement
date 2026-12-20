// Base de pruebas vacía, exclusiva y desechable. PostgreSQL 16, pg 8.
// Compara la misma apuesta y el mismo mercado con una o 16 filas de control.
const {Client} = require('pg')
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const assert = require('node:assert/strict')
const {performance} = require('node:perf_hooks')
const clients = []
const namespace = 'sizing_gate_' + Date.now()
const sampleSize = 24000
const cases = [[8,1], [32,1], [32,16], [64,1], [64,16]]
if (!process.env.WALLET_TEST_DSN) throw Error('Configurar WALLET_TEST_DSN para una base desechable')

async function connect() {
  const c = new Client({connectionString:process.env.WALLET_TEST_DSN})
  await c.connect()
  clients.push(c)
  await c.query(`SET search_path = ${namespace}, pg_catalog`)
  return c
}

function schema() {
  const src = readFileSync(join(__dirname,'capacidad.sql'),'utf8')
  const sql = src.slice(0, src.indexOf('INSERT INTO mark VALUES(0'))
    .replaceAll('sizing',namespace)
    .replace('(sample_loop.i-1)*7919','(sample_loop.i-1)::bigint*7919')
    .replace(/CREATE INDEX outbox_pending[^;]+;/,'')
    .replace(', sent_at timestamptz','').replaceAll('now(),NULL)','now())')
    .replace('CREATE PROCEDURE sample(p int)',`
      CREATE TABLE gate(market_id uuid, bucket int, accepting boolean, PRIMARY KEY(market_id,bucket));
      INSERT INTO gate SELECT id, g, true FROM market CROSS JOIN generate_series(0,15) AS g;
      ANALYZE gate;
      UPDATE wallet SET available=1000000;
      CREATE UNLOGGED TABLE timing(run int, waits float8[], durations float8[]);
      CREATE PROCEDURE sample(p int, lo int, hi int, buckets int, trial int)`)
    .replace('DECLARE',`DECLARE
      t0 timestamptz; lock_start timestamptz;
      waits float8[] := '{}'; durations float8[] := '{}';`)
    .replace('1..50000 LOOP','lo..hi LOOP\n   t0:=clock_timestamp();')
    .replaceAll('PERFORM 1 FROM market WHERE id=m FOR SHARE;',`
      lock_start:=clock_timestamp();
      PERFORM 1 FROM gate WHERE market_id=m AND bucket=mod(f.i,buckets) AND accepting FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'closed'; END IF;
      waits:=array_append(waits,extract(epoch from clock_timestamp()-lock_start)::float8*1000);`)
    .replace('COMMIT;',`COMMIT;
   durations:=array_append(durations,extract(epoch from clock_timestamp()-t0)::float8*1000);`)
    .replace('END LOOP;', 'END LOOP; INSERT INTO timing VALUES(trial, waits, durations);')
  assert.ok(sql.includes('lo..hi') && sql.includes('FROM gate') && !sql.includes('sent_at'))
  return sql
}

async function main() {
  const db = await connect()
  console.log(namespace)
  console.log((await db.query("SELECT version(),current_setting('wal_level') AS wal_level,current_setting('synchronous_commit') AS sync")).rows)
  await db.query(schema())
  const pool = await Promise.all(Array.from({length:64},connect))
  let total=0, trial=0
  async function run(workers, buckets, n) {
    const size=n/workers
    assert.ok(Number.isInteger(size))
    const start=performance.now()
    await Promise.all(pool.slice(0,workers).map((c,i)=>
      c.query(`CALL sample(1, ${total+i*size+1}, ${total+(i+1)*size}, ${buckets}, ${trial})`)))
    const ms=performance.now()-start
    const {rows:[s]}=await db.query(`
      SELECT count(*)::int AS n,
        round(percentile_disc(0.99) WITHIN GROUP (ORDER BY w)::numeric,3) AS gate_ms,
        round(percentile_disc(0.99) WITHIN GROUP (ORDER BY d)::numeric,3) AS tx_ms
      FROM timing, LATERAL unnest(waits,durations) AS sample(w,d) WHERE run=$1`,[trial])
    assert.equal(s.n,n)
    total+=n
    return {trial:trial++,workers,buckets,tps:Math.round(n*1000/ms),p99_gate_ms:+s.gate_ms,p99_tx_ms:+s.tx_ms}
  }
  await run(8,1,2400)
  const results=[]
  // Cambiar el orden en cada pasada para repartir el efecto del crecimiento.
  for (const order of [[0,1,2,3,4],[4,3,2,1,0],[2,3,0,4,1]]) {
    for (const idx of order) results.push(await run(...cases[idx], sampleSize))
  }
  console.table(results)
  const median = a => a.sort((a,b)=>a-b)[1]
  console.table(cases.map(([workers,buckets])=>{
    const subset=results.filter(r=>r.workers===workers && r.buckets===buckets)
    assert.equal(subset.length,3)
    return {workers,buckets,...Object.fromEntries(['tps','p99_gate_ms','p99_tx_ms'].map(k=>[k,median(subset.map(r=>r[k]))]))}
  }))
  const {rows:[counts]}=await db.query(`SELECT (SELECT count(*) FROM bet) AS bets,
    (SELECT count(*) FROM journal) AS entries, (SELECT count(*) FROM outbox) AS events,
    sum(held) AS held, bool_and(available+held=1000000 AND held=seq*10000) AS balanced FROM wallet`)
  assert.deepEqual(counts,{bets:String(total),entries:String(total),events:String(2*total),held:String(10000*total),balanced:true})
  console.log(counts)
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>Promise.all(clients.map(c=>c.end())))
