// Demanda hipotética, no benchmark. node redis-capacidad.cjs [sesgo] [factor de prueba] [límite SQL/s]
const assert = require('node:assert/strict')
const {round} = require('./costos.cjs')
const {estimate} = require('./costos.cjs')
const [skew=1.25,stress=1.2,sql=2400] = process.argv.slice(2).map(Number)
assert.ok([skew,stress,sql].every(Number.isFinite) && skew>=1 && stress>=1 && sql>=0)
const get=240000, changes=12000+require('./control-writer.cjs').fixed

function sizing(n,replicas=1) {
  const rate=skew*stress/n
  const {cost,total}=estimate({shards:n,replicas})
  const redis=cost['ElastiCache Redis']
  // 512 B de respuesta y 512 B replicados por cambio, sin overhead de red.
  return {shards:n,replicas,GET:Math.ceil(get/n),CDC:Math.ceil(changes/n),
    GETprueba:Math.ceil(rate*get),scriptsPrueba:Math.ceil(rate*(changes+sql)),
    MbpsSalida:round(rate*(get+replicas*(changes+sql))*512*8/1e6),
    MiBporNodo:round(400000*1024/n/2**20),RedisUSD:round(redis),totalUSD:round(total)}
}
console.log({skew,stress,sql})
console.table([sizing(6),sizing(9),sizing(12),sizing(6,2),sizing(9,2)])
// Reparto uniforme. Ninguna agrupación ni reintento. Asignar todo el cupo a las claves afectadas.
function interruption(n,down,seconds) {
  const affected=get*down/n
  return {shards:n,caídos:down,segundos:seconds,GETs:Math.round(affected),
    GETexpuestos:Math.round(affected*seconds),
    sinCupo:Math.round(Math.max(0,affected-sql)*seconds),
    cambiosPendientes:Math.ceil(changes*down/n*seconds)}
}
console.table([interruption(6,1,5),interruption(9,1,5),interruption(9,3,5),interruption(9,9,5)])
console.table([60,180,300].map(ttl=>({ttl,renovacionesPorSegundo:Math.ceil(400000/ttl)})))
// Una promoción puede perder una escritura ya confirmada en Kafka.
// Solo una consulta al writer o un evento suficiente pueden reparar la sesión.
function visible(snapshot,minimum,writer) {
  for(const seq of [snapshot,writer]) if(seq!==null && seq>=minimum) return seq
  return null
}
assert.equal(visible(41,42,null),null)
assert.equal(visible(41,42,43),43)
assert.equal(visible(41,0,null),41)
assert.equal(visible(null,42,null),null)
assert.equal(visible(43,42,null),43)
assert.equal(sizing(6).totalUSD,23744.83)
assert.equal(sizing(9).totalUSD,24690.91)
assert.equal(interruption(9,3,5).GETexpuestos,400000)
assert.equal(interruption(9,1,5).cambiosPendientes,13334)
