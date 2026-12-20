// Modelo de una wallet, una apuesta y un retiro, en centavos. Sin red ni persistencia.
// Cada transición local representa un commit bajo el bloqueo de la wallet.
const assert = require('node:assert/strict')
const terms = {wallet:'W', currency:'MXN', destination:'D', amount:15000}

function deposit(inbox, payment, data) {
  const prior = inbox.get(payment)
  if (prior) return prior.wallet===data.wallet && prior.currency===data.currency &&
    prior.amount===data.amount ? 'duplicate' : 'investigate'
  inbox.set(payment,{...data})
  return 'credit'
}
const inbox=new Map()
const paidIn={wallet:'W',currency:'MXN',amount:10000}
assert.equal(deposit(inbox,'provider/account/pay-1',paidIn),'credit')
assert.equal(deposit(inbox,'provider/account/pay-1',paidIn),'duplicate')
for(const change of [{wallet:'B'},{amount:9999},{currency:'USD'}])
  assert.equal(deposit(inbox,'provider/account/pay-1',{...paidIn,...change}),'investigate')
assert.equal(inbox.size,1)

// Doble del proveedor: la respuesta del primer envío se pierde tras pagar.
const accepted=new Map()
let calls=0,externalPaid=0
function dispatch(key,body,allowRetry){
  if(calls && !allowRetry) return 'reconcile'
  calls++
  if(!accepted.has(key)){
    accepted.set(key,{...body})
    externalPaid+=body.amount
    return 'timeout'
  }
  assert.deepEqual(accepted.get(key),body)
  return 'paid'
}
const ref='withdrawal-12'
assert.equal(dispatch(ref,terms,false),'timeout')
assert.equal(dispatch(ref,terms,false),'reconcile')
assert.equal(calls,1)
assert.equal(dispatch(ref,terms,true),'paid')
assert.equal(externalPaid,15000)

function wallet() {
  // La v1 ya pagó 200, se reservaron 150 y la respuesta externa es incierta.
  return {available:5000,reserved:15000,paid:0,short:0,linked:0,
    revision:1,target:20000,state:'UNKNOWN',finalizations:0}
}
function revise(s,revision,target) {
  if(revision<=s.revision) return
  const delta=target-s.target
  if(delta<0){
    const take=Math.min(s.available,-delta)
    s.available-=take
    s.short+=-delta-take
  }else{
    const cancel=Math.min(s.short,delta)
    s.short-=cancel
    s.available+=delta-cancel
  }
  s.linked=Math.min(s.short,s.reserved)
  s.target=target
  s.revision=revision
}
function resolve(s,outcome) {
  if(s.state!=='UNKNOWN') return s.state===outcome?'duplicate':'investigate'
  if(outcome==='PAID') s.paid+=s.reserved
  else {
    // Solo al confirmar que no hubo pago y con compensación autorizada.
    s.available+=s.reserved-s.linked
    s.short-=s.linked
  }
  s.linked=0
  s.reserved=0
  s.state=outcome
  s.finalizations++
  return 'resolved'
}
function check(s) {
  assert.equal(s.available+s.reserved+s.paid-s.short,s.target)
  assert(s.available>=0 && s.reserved>=0 && s.short>=0)
  assert(s.linked<=s.reserved && s.linked<=s.short)
}
let cases=0
function explore(events,s) {
  check(s)
  if(!events.length) {
    assert.equal(s.finalizations,1)
    assert.equal(s.reserved,0)
    assert.equal(s.revision,3)
    assert.equal(s.available,Math.max(0,s.target-s.paid))
    assert.equal(s.short,Math.max(0,s.paid-s.target))
    const copy={...s}
    assert.equal(resolve(s,s.state==='PAID'?'FAILED':'PAID'),'investigate')
    assert.deepEqual(s,copy)
    cases++
    return
  }
  events.forEach((event,i)=>{
    const next={...s}
    event(next)
    explore(events.filter((_,j)=>j!==i),next)
  })
}
for(const outcome of ['PAID','FAILED']){
  for(const target of [0,10000,20000]){
    // Dos fuentes de confirmación y una repetición de v2, en todos los órdenes.
    explore([s=>revise(s,2,0),s=>revise(s,2,0),s=>revise(s,3,target),
      s=>resolve(s,outcome),s=>resolve(s,outcome)],wallet())
  }
}
console.log({cases,providerCalls:calls,externalPaid,depositCredits:inbox.size})
