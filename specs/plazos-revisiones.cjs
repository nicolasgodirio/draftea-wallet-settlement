// Modelo determinista por 100 ms, sin red. Todos los rangos y la capacidad
// adicional se suponen disponibles al terminar cada pausa indicada.
const assert = require('node:assert/strict')
const N=500000, target=N*0.95
function simulate({start=10, rate=10000, v2, pause=0, adjustmentsFirst=false}={}){
  const batch=rate/10
  let pending=N, old=0, active=0, first95, first100, current95, current100, snapshot
  for(let tick=0;tick<3000;tick++){
    const t=tick/10, end=(tick+1)/10
    if(t===v2){ old=active; active=0; current95=current100=undefined }
    let capacity = t<start || (t>=v2 && t<v2+pause) ? 0 : batch
    let first = Math.min(pending,adjustmentsFirst?Math.max(0,capacity-old):capacity)
    let corrections=Math.min(old,capacity-first)
    pending-=first
    old-=corrections
    active+=first+corrections
    assert.equal(pending+old+active,N)
    if(N-pending>=target) first95??=end
    if(!pending) first100??=end
    if(active>=target) current95??=end
    if(active===N) current100??=end
    if(end===60) snapshot={initial60:N-pending,active60:active}
  }
  return {...snapshot,first95,first100,current95,current100}
}
const cases={
  'Sin revisión':simulate(),
  'Esperar 3 s adicionales':simulate({start:13}),
  'v2 en 35 s, abiertas primero':simulate({v2:35}),
  'v2 en 35 s, ajustes primero':simulate({v2:35,adjustmentsFirst:true}),
  'v2 en 35 s, pausa de 3 s':simulate({v2:35,pause:3}),
  'v2 en 35 s, disputa de 40 s':simulate({v2:35,pause:40})
}
console.table(cases)
const preferred=cases['v2 en 35 s, abiertas primero']
assert.deepEqual(preferred,{initial60:500000,active60:250000,first95:57.5,first100:60,current95:82.5,current100:85})
assert.equal(cases['v2 en 35 s, ajustes primero'].initial60,250000)
assert.equal(cases['v2 en 35 s, pausa de 3 s'].initial60,470000)
assert.equal(cases['Esperar 3 s adicionales'].initial60,470000)
assert.equal(cases['v2 en 35 s, disputa de 40 s'].first100,100)
assert.equal(simulate({v2:35,pause:2.5}).initial60,target)
assert.equal(simulate({v2:35,rate:19000}).active60,target)
