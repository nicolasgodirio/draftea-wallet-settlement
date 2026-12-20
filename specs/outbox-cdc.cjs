// Ensayo en una base desechable exclusiva con wal_level=logical, PostgreSQL 16 y pg 8.
// Requiere permisos para crear una publicación y un slot temporal. No conecta a Kafka.
const {Client}=require('pg')
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
if(!process.env.WALLET_TEST_DSN) throw Error('Falta WALLET_TEST_DSN')
const client=new Client({connectionString:process.env.WALLET_TEST_DSN})
const query=sql=>client.query(sql)
async function main(){
  await client.connect()
  assert.equal((await query('SHOW wal_level')).rows[0].wal_level,'logical')
  const source=fs.readFileSync(path.join(__dirname,'capacidad.sql'),'utf8')
  const schema=source.slice(0,source.indexOf('INSERT INTO mark VALUES(0'))
    .replaceAll('sizing','sizing_cdc')
    .replace(/CREATE INDEX outbox_pending[^;]+;/,'')
    .replace(', sent_at timestamptz','').replaceAll('now(),NULL)','now())')
  assert(!schema.includes('sent_at'))
  await query(schema)
  await query("CREATE PUBLICATION sizing_outbox FOR TABLE sizing_cdc.outbox WITH (publish='insert')")
  await query("SELECT pg_create_logical_replication_slot('sizing_outbox','pgoutput',true)")
  await query("BEGIN; INSERT INTO outbox(id) VALUES(gen_random_uuid()); ROLLBACK")
  await query("INSERT INTO mark VALUES(0,pg_current_wal_insert_lsn())")
  await query("CALL sample(1)")
  await query("INSERT INTO mark VALUES(1,pg_current_wal_insert_lsn())")
  await query("UPDATE market SET accepting=false")
  await query("CALL sample(2)")
  await query("INSERT INTO mark VALUES(2,pg_current_wal_insert_lsn())")
  console.table((await query(`SELECT phase,round((pos-lag(pos) OVER (ORDER BY phase))/50000,1) AS wal_bytes_per_action
    FROM mark ORDER BY phase`)).rows)
  console.log((await query("SELECT pg_table_size('outbox') AS heap,pg_indexes_size('outbox') AS indexes")).rows)
  // pgoutput v1, INSERT, primera columna UUID en texto. Verificar la longitud y el tipo.
  for(const mode of ['peek','get']){
    const result=await query(`
      WITH decoded AS (
        SELECT ord,CASE WHEN get_byte(data,8)=116 AND get_byte(data,12)=36
          THEN convert_from(substr(data,14,36),'UTF8')::uuid END AS id
        FROM pg_logical_slot_${mode}_binary_changes('sizing_outbox',NULL,NULL,
          'proto_version','1','publication_names','sizing_outbox') WITH ORDINALITY AS e(lsn,xid,data,ord)
        WHERE get_byte(data,0)=73
      ), inspected AS (
        SELECT d.id,o.id AS matched,o.seq,
          lag(o.seq,1,0::bigint) OVER (PARTITION BY o.aggregate_id ORDER BY d.ord) AS previous
        FROM decoded d LEFT JOIN outbox o ON o.id=d.id
      )
      SELECT count(*)::int AS total,count(DISTINCT matched)::int AS unique_matching,
        count(*) FILTER(WHERE seq<>previous+1)::int AS gaps FROM inspected`)
    console.log(mode,result.rows[0])
    assert.deepEqual(result.rows[0],{total:200000,unique_matching:200000,gaps:0})
  }
  assert.equal((await query("SELECT count(*)::int AS n FROM outbox")).rows[0].n,200000)
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>client.end())
