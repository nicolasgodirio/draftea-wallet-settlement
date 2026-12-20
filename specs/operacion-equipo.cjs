// Hipótesis para comparar operación y plazos. No mide Fargate ni RDS.
const assert = require('node:assert/strict')
const {estimate}=require('./costos.cjs')
const market=500000, target=market*0.95, perRange=100
const writes=require('./control-writer.cjs').fixed, ranges=market/perRange
function deadline(delay){
  const remaining=60-delay
  return {demora_s:delay, pisoPorSegundo:remaining>0?Math.ceil(target/remaining):Infinity,
    confirmadasEn60:Math.min(market,Math.max(0,remaining)*writes),
    segundos95:delay+target/writes, segundos100:delay+market/writes}
}
const {tasks}=estimate().usage
const surviving=name=>tasks[name].peak*2/3
console.table([5,10,12.5,15,30,60].map(deadline))
assert.equal(ranges,5000)
assert.equal(deadline(12.5).confirmadasEn60,market)
assert.equal(deadline(35).confirmadasEn60,300000)
assert.ok(surviving('Settlement')*10>=150)
assert.equal(surviving('PlaceBet')*500,12000)
assert.equal(surviving('GetBalance')*1000,240000)
assert.ok(surviving('ProjectBalance')*4000>=31200)
console.table(tasks)
// Una guardia común. Asignar de modo que el relevo sea de otra pareja.
// A1/A2, B1/B2 y C1/C2 son compañeros de área, no roles permanentes.
const roster=['A1','B1','C1','A2','B2','C2']
const rotation=roster.map((primary,i)=>({semana:i+1,primary,backup:roster[(i+2)%roster.length]}))
assert.equal(new Set(rotation.map(r=>r.backup)).size,6)
assert.ok(rotation.every(r=>r.primary[0]!==r.backup[0]))
console.table(rotation)
