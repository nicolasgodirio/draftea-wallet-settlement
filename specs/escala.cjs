// Modelo de demanda, sin latencias observadas en AWS.
// node escala.cjs [capacidad CDC en eventos/s] [ms medios PlaceBet] [ms medios GetBalance]
const assert = require('node:assert/strict')
const {carga} = require('./dimensionar.cjs')
const args=process.argv.slice(2).map(Number)
if (args.length>3 || args.some(n=>!Number.isFinite(n)||n<=0)) throw Error('Usar hasta tres números positivos.')
const [cdc=200000,msPlace=100,msGet=25]=args
const {fleet}=require('./costos.cjs')
const {fixed,closeMarkets}=require('./control-writer.cjs')
function perfil(apuestas,liquidaciones,msP=100,msG=25) {
  const consultas=20*apuestas
  const {eventos,sesiones,filas,wal}=carga(apuestas,liquidaciones)
  return {apuestas,consultas,liquidaciones,
    tareasPlace:fleet(apuestas,500),enCursoPlace:Math.ceil(apuestas*msP/1000),tareasGET:3*Math.ceil(consultas/2000),enCursoGET:Math.ceil(consultas*msG/1000),
    sesiones,filas,eventos,walMBs:+wal.toFixed(3)}
}
// Un solo cupo de liquidación. Diez segundos de preparación y 50 restantes.
function atraso(mercados,capacidad) {
  let pendientes=0
  function tramo(seg,rate){pendientes=Math.max(0,pendientes+seg*(rate-capacidad))}
  const work=mercados*500000
  const overlap=Math.min(work/fixed,50)
  tramo(10,240000)
  tramo(overlap,240000+2*fixed)
  tramo(50-overlap,240000)
  const backlog=pendientes
  const remaining=work/fixed-overlap
  const net=capacidad-80000-2*fixed
  if(net>0 && backlog<=net*remaining) return {mercados,capacidad,backlog,drenajeSeg:Math.ceil(backlog/net)}
  tramo(remaining,80000+2*fixed)
  return {mercados,capacidad,backlog,drenajeSeg:capacidad<=80000?Infinity:Math.ceil(remaining+pendientes/(capacidad-80000))}
}

console.log('Demanda durante cada fase, sin pagos ni reintentos')
console.table([[12000,fixed],[40000,0],[120000,0],[120000,fixed],[120000,closeMarkets(10).required]]
  .map(([apuestas,liquidaciones])=>perfil(apuestas,liquidaciones,msPlace,msGet)))
console.log('Peticiones de respaldo antes de agrupar y limitar, 2 ms de posesión por conexión')
console.table([0.001,0.01,0.05,1].map(miss=>{
  const consultas=2400000*miss
  return {porcentaje:100*miss,consultas,sesiones:consultas*0.002}
}))
console.log('Atraso hipotético de publicación al terminar el minuto')
console.table([1,10].map(n=>atraso(n,cdc)))
assert.equal(perfil(12000,fixed).eventos,48000)
assert.equal(perfil(120000,fixed).walMBs,401.783)
assert.equal(perfil(120000,95000).sesiones,1360)
assert.equal(perfil(120000,95000).walMBs,617.658)
assert.equal(perfil(120000,fixed,150).enCursoPlace,18000)
assert.equal(perfil(120000,fixed).tareasPlace,360)
assert.equal(perfil(120000,fixed).tareasGET,3600)
assert.equal(perfil(120000,fixed).enCursoGET,60000)
assert.equal(Math.round(atraso(1,200000).backlog),3400000)
assert.equal(atraso(1,200000).drenajeSeg,29)
assert.equal(atraso(10,200000).drenajeSeg,38)
assert.equal(atraso(10,80000).drenajeSeg,Infinity)
assert.equal(atraso(10,264000).backlog,0)
