// Ensayo de exclusión entre admisión y aplicación. Usar PostgreSQL 16 de ensayo y pg 8.
// WALLET_TEST_DSN debe apuntar a una base desechable. No implementa contabilidad ni SQS.
const {Client} = require('pg')
const assert = require('node:assert/strict')
const {randomUUID} = require('node:crypto')
const {setTimeout: pause} = require('node:timers/promises')
const connectionString = process.env.WALLET_TEST_DSN
assert(connectionString, 'Se requiere WALLET_TEST_DSN de ensayo')
const schema = 'test_revision_'+randomUUID().replaceAll('-', '')
const [admin, a, b] = Array.from({length:3},()=>new Client({connectionString,statement_timeout:8000}))
async function one(c,sql){
  return (await c.query(sql)).rows[0].value
}
// El primer participante ya tiene una transacción abierta. Confirmar solo
// cuando se observe que la otra conexión espera un lock de la primera.
async function race(sql,expected,finish='COMMIT'){
  let waiting = b.query(sql).then(r=>r.rows[0].value,e=>e)
  for(let i=0;i<200;i++){
    if (await one(admin,'SELECT '+a.processID+' = ANY(pg_blocking_pids('+b.processID+')) AS value')){
      await a.query(finish)
      assert.equal(await waiting,expected)
      return
    }
    await pause(10)
  }
  throw Error('No se observó la espera entre sesiones')
}
async function run(){
  try{
    await Promise.all([a,b,admin].map(c=>c.connect()))
    await admin.query('CREATE SCHEMA '+schema)
    for (const c of [a,b,admin]) await c.query('SET search_path TO '+schema+'; SET default_transaction_isolation TO \'read committed\'')
    await admin.query(`
      CREATE TABLE market(id int PRIMARY KEY, rev int, disputed boolean);
      INSERT INTO market VALUES(1,0,false);
      CREATE TABLE evidence(rev int, content text, PRIMARY KEY(rev,content));
      CREATE TABLE jobs(rev int PRIMARY KEY);
      CREATE TABLE wallet(id int PRIMARY KEY);
      INSERT INTO wallet VALUES(1),(2),(3);
      CREATE TABLE bet(id int PRIMARY KEY, owner_id int REFERENCES wallet, last_rev int);
      INSERT INTO bet VALUES(1,1,NULL),(2,2,NULL),(3,3,NULL);
      CREATE TABLE effects(bet_id int, rev int, kind text, PRIMARY KEY(bet_id,rev));
      CREATE UNIQUE INDEX first_effect ON effects(bet_id) WHERE kind='settled';

      -- El input es un resultado completo, auténtico y dentro de plazo.
      -- Si había disputa, una revisión mayor debe ser la resolución oficial.
      CREATE FUNCTION receive(v int, body text, official boolean DEFAULT false) RETURNS text LANGUAGE plpgsql AS $$
      DECLARE current_market market%ROWTYPE;
      BEGIN
        SELECT * INTO STRICT current_market FROM market WHERE id=1 FOR UPDATE;
        INSERT INTO evidence VALUES(v,body) ON CONFLICT DO NOTHING;
        IF v < current_market.rev THEN RETURN 'obsolete'; END IF;
        IF (SELECT count(*) FROM evidence WHERE rev=v)>1 THEN
          IF v=current_market.rev THEN UPDATE market SET disputed=true WHERE id=1; END IF;
          RETURN 'conflict';
        END IF;
        IF v=current_market.rev THEN RETURN 'duplicate'; END IF;
        IF current_market.disputed AND NOT official THEN RETURN 'hold'; END IF;
        UPDATE market SET rev=v,disputed=false WHERE id=1;
        INSERT INTO jobs VALUES(v);
        RETURN 'admitted';
      END $$;

      CREATE FUNCTION apply_bet(bid int,v int) RETURNS text LANGUAGE plpgsql AS $$
      DECLARE current_market market%ROWTYPE; prev int; kind text;
      BEGIN
        -- Una apuesta por wallet para este ensayo.
        PERFORM 1 FROM wallet WHERE id=bid FOR NO KEY UPDATE;
        SELECT * INTO STRICT current_market FROM market WHERE id=1 FOR SHARE;
        IF current_market.rev<>v THEN RETURN 'obsolete'; END IF;
        IF current_market.disputed THEN RETURN 'paused'; END IF;
        SELECT last_rev INTO STRICT prev FROM bet WHERE id=bid AND owner_id=bid FOR UPDATE;
        IF prev>=v THEN RETURN 'duplicate'; END IF;
        kind:=CASE WHEN prev IS NULL THEN 'settled' ELSE 'corrected' END;
        INSERT INTO effects VALUES(bid,v,kind);
        UPDATE bet SET last_rev=v WHERE id=bid;
        RETURN kind;
      END $$;`)
    const expect=async (c,expr,want)=>assert.equal(await one(c,'SELECT '+expr+' AS value'),want)
    await expect(a,"receive(1,'win')",'admitted')
    // Un efecto con lock compartido gana la carrera. La revisión espera al commit.
    await a.query('BEGIN')
    await expect(a,'apply_bet(1,1)','settled')
    await race("SELECT receive(2,'loss') AS value",'admitted')
    await expect(a,'apply_bet(2,1)','obsolete')
    await expect(a,'apply_bet(2,2)','settled')
    // La disputa gana la carrera contra una aplicación en vuelo.
    await a.query('BEGIN')
    await expect(a,"receive(2,'win')",'conflict')
    await race('SELECT apply_bet(3,2) AS value','paused')
    await expect(a,"receive(2,'loss')",'conflict')
    await expect(a,'apply_bet(1,2)','paused')
    await expect(a,"receive(3,'void')",'hold')
    await expect(a,"receive(3,'void',true)",'admitted')
    await expect(a,"receive(1,'other')",'obsolete')
    await expect(a,"receive(3,'void')",'duplicate')
    // Versión omitida, dos ejecuciones simultáneas, caída y reintento.
    await a.query('BEGIN')
    await expect(a,'apply_bet(1,3)','corrected')
    await race('SELECT apply_bet(1,3) AS value','duplicate')
    await a.query('BEGIN')
    await expect(a,'apply_bet(3,3)','settled')
    await race('SELECT apply_bet(3,3) AS value','settled','ROLLBACK')
    await expect(a,'apply_bet(2,3)','corrected')
    await expect(a,'apply_bet(2,2)','obsolete')
    await expect(a,"(SELECT count(*)::int FROM jobs)",3)
    await expect(a,"(SELECT count(*)::int FROM evidence WHERE rev=2)",2)
    await expect(a,"(SELECT count(*)::int FROM bet WHERE last_rev=3)",3)
    const effects=(await admin.query("SELECT bet_id,rev,kind FROM effects ORDER BY bet_id,rev")).rows
    assert.deepEqual(effects.map(x=>Object.values(x)),[[1,1,'settled'],[1,3,'corrected'],[2,2,'settled'],[2,3,'corrected'],[3,3,'settled']])
    console.table(effects)
    console.log('OK. Cuatro esperas observadas, tres primeras liquidaciones, dos ajustes, todas en v3.')
  } finally{
    await Promise.allSettled([a.end(),b.end()])
    try{await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE')} finally {await admin.end()}
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
