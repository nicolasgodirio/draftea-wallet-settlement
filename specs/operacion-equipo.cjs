// Hipótesis para comparar operación y plazos. No mide Lambda, SQS ni RDS.
const assert = require('node:assert/strict')
const {charge,hours,round}=require('./costos.cjs')
const market=500000, target=market*0.95, perRange=100
const writes=10000, ranges=market/perRange
function deadline(delay){
  const remaining=60-delay
  return {demora_s:delay, pisoPorSegundo:remaining>0?Math.ceil(target/remaining):Infinity,
    confirmadasEn60:Math.min(market,Math.max(0,remaining)*writes),
    segundos95:delay+target/writes, segundos100:delay+market/writes}
}
// 1 mensaje de hasta 1 KB por rango. 1 mensaje por invocación de 1 s.
// Ver fórmula de AWS para event source mapping de SQS en modo provisionado.
const messagesPerPoller=Math.min(1024,10,100,10)
const minPollers=Math.ceil(writes/perRange/messagesPerPoller)
const {dispatchers,readers}=require('./costos-hibrida.cjs')
const prepared=charge('sqsPoller',readers.min*hours)
const upper=charge('sqsPoller',readers.max*hours)
console.table([5,10,12.5,15,30,60].map(deadline))
console.log({ranges,minPollers,despachoUSD:round(dispatchers),lectores12USD:round(prepared),
  lectores15USD:round(upper),totalDespachoConLectoresUSD:[round(dispatchers+prepared),round(dispatchers+upper)]})
assert.equal(ranges,5000)
assert.equal(deadline(12.5).confirmadasEn60,target)
assert.equal(deadline(15).confirmadasEn60,450000)
assert.equal(minPollers,10)
assert.equal(round(dispatchers+prepared),108.36)
assert.equal(round(dispatchers+upper),128.34)
// Una guardia común. Asignar de modo que el relevo sea de otra pareja.
// A1/A2, B1/B2 y C1/C2 son compañeros de área, no roles permanentes.
const roster=['A1','B1','C1','A2','B2','C2']
const rotation=roster.map((primary,i)=>({semana:i+1,primary,backup:roster[(i+2)%roster.length]}))
assert.equal(new Set(rotation.map(r=>r.backup)).size,6)
assert.ok(rotation.every(r=>r.primary[0]!==r.backup[0]))
console.table(rotation)
