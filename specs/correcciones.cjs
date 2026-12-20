// Modelo secuencial de admisión para un mercado. Cada llamada representa
// una transición bajo bloqueo. La contabilización se prueba por separado.
const assert = require('node:assert/strict')
const hour = 3600000
function market() {
  let deadline = null, active = 1
  const known = new Map([[1,{body:'A', state:'admitted'}]])
  const jobs = []
  function complete(at) { deadline ??= at + 24*hour }
  function admit(version) {
    active = version
    jobs.push(version)
    return known.get(version).state = 'admitted'
  }
  function allowed(version) {
    return version === active && known.get(version).state === 'admitted'
  }
  // official representa una resolución autenticada, independiente del contenido.
  function receive(version, body, received, official=false) {
    const prior = known.get(version)
    if (prior) {
      if (prior.body !== body) return prior.state = 'conflict'
      // La evidencia oficial no reemplaza la aprobación de una excepción tardía.
      if (prior.state === 'review' && official) prior.official = true
      if (prior.state !== 'hold' || !official) return prior.state
    }
    const record = prior ?? {body,received,base:active}
    record.official = official
    known.set(version,record)
    if (version < active) return record.state = 'obsolete'
    if (!allowed(active) && !official) return record.state = 'hold'
    if (deadline === null || record.received <= deadline) return admit(version)
    return record.state = 'review'
  }
  function decide(version, body, author, reviewer, approved) {
    const r = known.get(version)
    if (r.state !== 'review') return r.state
    if (author === reviewer || r.body !== body) return 'blocked'
    if (!approved) return r.state = 'rejected'
    if (version <= active) return r.state = 'obsolete'
    if (active !== r.base) return r.state = 'reassess'
    if (!allowed(active) && !r.official) return 'blocked'
    return admit(version)
  }
  return {complete,receive,decide,jobs,allowed}
}
const m = market()
const end = 24*hour
m.complete(0)
assert.equal(m.receive(2,'B',end-1),'admitted')
m.complete(end-1)
assert.equal(m.receive(3,'C',end),'admitted')
assert.equal(m.receive(2,'B',end+1),'admitted') // Reenvío de una admisión previa.
assert.equal(m.receive(4,'D',end+1),'review')
assert.equal(m.receive(4,'D',end+hour),'review')
assert.equal(m.decide(4,'D','ops','ops',true),'blocked')
assert.equal(m.decide(4,'otro','ops','risk',true),'blocked')
assert.deepEqual(m.jobs,[2,3])
assert.equal(m.decide(4,'D','ops','risk',true),'admitted')
assert.equal(m.decide(4,'D','ops','risk',true),'admitted')
assert.equal(m.receive(5,'E',end+hour),'review')
assert.equal(m.decide(5,'E','ops','risk',false),'rejected')
assert.equal(m.receive(5,'E',end+2*hour),'rejected')
assert.deepEqual(m.jobs,[2,3,4])
const n = market()
n.complete(0)
for (const v of [2,3,4,5]) n.receive(v,String(v),end+v)
assert.equal(n.receive(5,'contradicción',end+6),'conflict')
assert.equal(n.decide(5,'5','ops','risk',true),'conflict')
assert.equal(n.decide(3,'3','ops','risk',true),'admitted')
assert.equal(n.decide(2,'2','ops','risk',true),'obsolete')
assert.equal(n.decide(4,'4','ops','risk',true),'reassess')
assert.deepEqual(n.jobs,[3])
const live = market()
assert.equal(live.receive(3,'C',1),'admitted')
assert(!live.allowed(1) && live.allowed(3))
assert.equal(live.receive(1,'X',2),'conflict')
assert(live.allowed(3))
assert.equal(live.receive(3,'otro',3),'conflict')
assert.equal(live.receive(3,'C',4),'conflict')
assert(!live.allowed(3))
assert.equal(live.receive(4,'D',5),'hold')
assert(!live.allowed(4))
assert.equal(live.receive(4,'D',6,true),'admitted')
assert(live.allowed(4))
assert.deepEqual(live.jobs,[3,4])
live.complete(10)
assert.equal(live.receive(4,'otro',end+11),'conflict')
assert.equal(live.receive(5,'E',end+12,true),'review')
assert(!live.allowed(5))
assert.equal(live.decide(5,'E','ops','risk',true),'admitted')
assert(live.allowed(5))
const late = market()
late.complete(0)
assert.equal(late.receive(2,'B',end+1),'review')
assert.equal(late.receive(1,'otro',end+2),'conflict')
assert.equal(late.decide(2,'B','ops','risk',true),'blocked')
assert.equal(late.receive(2,'B',end+3,true),'review')
assert(!late.allowed(2))
assert.equal(late.decide(2,'B','ops','risk',true),'admitted')
console.log('OK: plazo, duplicados, autorizaciones, rechazo, conflicto y cambio de base')
