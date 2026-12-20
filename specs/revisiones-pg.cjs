// Fallos deterministas de C1. Solo sobre PostgreSQL 16 desechable con pg 8.
const {Client}=require('pg')
const {readFileSync}=require('node:fs')
const {randomUUID}=require('node:crypto')
const {setTimeout:pause}=require('node:timers/promises')
const assert=require('node:assert/strict')
const connectionString=process.env.WALLET_TEST_DSN
assert(connectionString,'Falta WALLET_TEST_DSN')
const schema='recovery_'+randomUUID().replaceAll('-','')
const clients=[]
async function connect(){
  const c=new Client({connectionString,statement_timeout:6000})
  c.on('error',e=>{
    if(!c.terminating || (e.code!=='57P01' && e.message!=='Connection terminated unexpectedly')) {
      console.error(e); process.exitCode=1
    }
  })
  await c.connect()
  clients.push(c)
  await c.query('SET search_path='+schema+',pg_catalog')
  return c
}
const one=async(c,expr)=>(await c.query('SELECT '+expr+' AS v')).rows[0].v
async function blocked(admin,waiter,holder){
  for(let i=0;i<300;i++){
    if(await one(admin,holder.processID+'=ANY(pg_blocking_pids('+waiter.processID+'))'))return
    await pause(3)
  }
  throw Error('No se observó el bloqueo esperado')
}
const kinds={
  close:{input:"0,'close'",expected:'closed',after:'closed'},
  dispute:{input:"1,'loss'",expected:'conflict',after:'paused'},
  correction:{input:"2,'loss'",expected:'admitted',after:'obsolete'}
}
async function main(){
  const db=await connect(),h=await connect(),worker=await connect()
  await db.query('CREATE SCHEMA '+schema)
  for(const f of ['market','proof'])await db.query(readFileSync(__dirname+'/../src/'+f+'.sql','utf8'))
  for(const [kind,{input,expected,after}] of Object.entries(kinds)){
    const close=kind==='close'
    const gen=close?1:2
    const receive="request_change(1,'event',"+input+")"
    const finish='finish_change(1,'+gen+')'
    const attempt=(c,id)=>one(c,close?`place('p${id}',1,'infinity',${id})`:`apply_bet('p${id}',1)`)
    for(const phase of ['before_commit','persisted','draining','drained','publishing','ack_lost']){
      await db.query(`TRUNCATE market_command,settlement_job,market,decision,wallet,journal,outbox,effects;
        INSERT INTO market(id) VALUES(1);
        INSERT INTO wallet SELECT i,10000,0,1 FROM generate_series(1,5) i;
        INSERT INTO journal SELECT id,1,'seed'||id,'cash','available',10000,-1 FROM wallet;`)
      if(!close){
        await db.query("SELECT place('p'||i,100,'infinity',i) FROM generate_series(1,5) i")
        await one(db,"request_change(1,'initial',1,'win')")
        await one(db,'finish_change(1,1)')
      }
      const writer=await connect()
      if(phase==='draining'){
        await h.query('BEGIN')
        assert.equal(await attempt(h,1),close?'accepted':'settled')
      }
      if(phase==='before_commit')await writer.query('BEGIN')
      assert.equal(await one(writer,'('+receive+').outcome'),expected)
      let waiting
      if(phase==='draining'){
        waiting=one(writer,finish).catch(e=>e.code)
        await blocked(db,writer,h)
      }
      if(phase==='drained')await writer.query('BEGIN; SELECT pg_advisory_xact_lock(731,1)')
      if(phase==='publishing')await writer.query('BEGIN')
      if(phase==='publishing'||phase==='ack_lost')assert.equal(await one(writer,finish),expected)
      // Exclusivamente el backend creado por este ensayo.
      writer.terminating=true
      assert(await one(db,'pg_terminate_backend('+writer.processID+',3000)'))
      if(waiting)assert.equal(await waiting,'57P01')
      if(phase==='before_commit'){
        assert.equal(await attempt(worker,2),close?'accepted':'settled')
        assert.equal(await one(db,'(SELECT count(*) FROM pending_transition)'),'0')
      }else{
        assert.equal(await attempt(worker,2),phase==='ack_lost'?after:close?'closed':'frozen')
      }
      if(phase==='draining')await h.query('COMMIT')
      // Solo antes del primer commit se necesita reentrega del proveedor.
      if(phase==='before_commit')assert.equal(await one(db,'('+receive+').generation'),String(gen))
      const pending=(await db.query('SELECT * FROM pending_transition')).rows
      assert.equal(pending.length,phase==='ack_lost'?0:1)
      for(const p of pending)assert.equal(await one(worker,`finish_change(${p.market_id},${p.generation})`),expected)
      assert.equal(await one(db,'('+receive+').generation'),String(gen))
      assert.equal(await one(db,finish),expected)
      assert.equal(await attempt(worker,3),after)
      assert.equal(await one(db,"(SELECT count(*) FROM market_command WHERE request_id='event' AND finished_at IS NOT NULL)"),'1')
      assert.equal(await one(db,'(SELECT count(*) FROM settlement_job)'),String(close?0:kind==='dispute'?1:2))
      assert.equal(await one(db,'(SELECT count(*) FROM pending_transition)'),'0')
      const previous=phase==='draining'||phase==='before_commit'?1:0
      assert.equal(await one(db,'(SELECT count(*) FROM outbox)'),String((close?0:5)+previous))
      assert.equal(await one(db,'(SELECT count(*) FROM effects)'),String(close?0:previous))
      console.log(kind,phase,'OK')
    }
  }
  // Esperar la wallet no debe retener el exclusivo. La comprobación posterior
  // debe usar el estado nuevo aunque la llamada empezó antes del aviso.
  await db.query('INSERT INTO market(id) VALUES(2)')
  await h.query('BEGIN; SELECT id FROM wallet WHERE id=4 FOR NO KEY UPDATE')
  const p=one(worker,"place('queued',1,'infinity',4,2)")
  await blocked(db,worker,h)
  await one(db,"request_change(2,'stop',0,'close')")
  assert.equal(await one(db,'finish_change(2,1)'),'closed')
  await h.query('COMMIT')
  assert.equal(await p,'closed')
  console.log('OK: 18 interrupciones y carrera con wallet bloqueada')
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
  const [db,...others]=clients
  await Promise.allSettled(others.map(c=>c.end()))
  if(db)try{await db.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE')}finally{await db.end()}
})
