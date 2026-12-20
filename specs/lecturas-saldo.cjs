// Modelo de intercalaciones. No requiere Redis ni simula su rendimiento.
const assert = require('node:assert/strict')
const before = {seq:41, available:10000}
const placed = {seq:42, available:2000}
const deposit = {seq:43, available:5000}
const newer = (current, incoming) =>
  !current || incoming.seq > current.seq ? incoming : current
const events = {
  oldGet: ['client',before], accepted: ['client',placed],
  lateRetry: ['client',placed], freshGet: ['client',deposit],
  cdc42: ['cache',placed], cdc43: ['cache',deposit],
  oldRefill: ['cache',before], evict: ['cache',null]
}
let schedules=0,unsafe=0
function run(order){
  let client=before,cache=before,confirmed=false,regressed=false
  for(const name of order){
    const [target,snapshot]=events[name]
    if(target==='client'){
      if(confirmed && snapshot.seq<client.seq) regressed=true
      const previous=client
      client=newer(client,snapshot)
      assert(client.seq>=previous.seq)
      if(name==='accepted') confirmed=true
    }else{
      cache=snapshot ? newer(cache,snapshot) : null
    }
    // GET con el mínimo de sesión. Si el respaldo no está disponible, no hay dato nuevo.
    const reply=cache && cache.seq>=client.seq ? cache : null
    if(confirmed){
      assert(client.seq>=placed.seq)
      if(reply) assert(reply.seq>=placed.seq)
    }
  }
  assert.deepEqual(client,deposit)
  schedules++
  if(regressed) unsafe++
}
function permute(order,left){
  if(!left.length) return run(order)
  for(const event of left) permute([...order,event],left.filter(x=>x!==event))
}
permute([],Object.keys(events))
console.log({schedules,withStaleArrivalAfterConfirmation:unsafe})
