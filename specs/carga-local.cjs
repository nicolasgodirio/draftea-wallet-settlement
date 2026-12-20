// Ensayo de saturación exclusivamente en una base vacía y aislada.
// Usar node con el módulo pg y WALLET_TEST_DSN. Sin dependencias del servicio.
const {Client} = require('pg')
const fs = require('node:fs')
const path = require('node:path')
const {performance} = require('node:perf_hooks')
const dsn = process.env.WALLET_TEST_DSN
if (!dsn) throw Error('Falta WALLET_TEST_DSN')
const clients = []
async function connect() {
  const c = new Client({connectionString:dsn})
  await c.connect()
  clients.push(c)
  await c.query('SET search_path = sizing_mix, pg_catalog')
  return c
}
async function main() {
  const source = fs.readFileSync(path.join(__dirname,'capacidad.sql'),'utf8')
  const schema = source.slice(0,source.indexOf('INSERT INTO mark VALUES(0'))
    .replaceAll('sizing','sizing_mix')
    .replace('sample(p int)','sample(p int, lo int, hi int)')
    .replace('1..50000','lo..hi')
    .replace('BEGIN\n <<sample_loop>>',`BEGIN
 IF lo>60000 THEN m:='00000000-0000-0000-0000-000000000003'; END IF;
 <<sample_loop>>`)
  if (!schema.includes('lo..hi') || !schema.includes('IF lo>60000')) throw Error('Revisar SQL')
  const db=await connect()
  await db.query(schema)
  await db.query('CALL sample(1,1,60000)')
  await db.query(`UPDATE market SET accepting=false;
      INSERT INTO market VALUES ('00000000-0000-0000-0000-000000000003',true)`)
  const workers=await Promise.all(Array.from({length:11},connect))
  const start=performance.now()
  const times=await Promise.all(workers.map(async (worker,i)=>{
    const offset=i*12000
    await worker.query(`CALL sample(${i<5?2:1},${offset+1},${offset+12000})`)
    return Math.round(performance.now()-start)
  }))
  const seconds=Math.max(...times)/1000
  const counts=(await db.query(`SELECT count(*) AS bets,count(*) FILTER (WHERE revision=1) AS settled,
    (SELECT count(*) FROM outbox) AS events,(SELECT sum(held) FROM wallet) AS held FROM bet`)).rows[0]
  if (+counts.bets!==132000 || +counts.settled!==60000 || +counts.events!==384000 || +counts.held!==720000000)
    throw Error(JSON.stringify(counts))
  console.log({times_ms:times,seconds,placement_per_s:72000/seconds,settlement_per_s:60000/seconds,counts})
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>Promise.all(clients.map(c=>c.end())))
