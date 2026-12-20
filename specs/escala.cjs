// Modelo de demanda, sin latencias observadas en AWS.
// node escala.cjs [capacidad CDC en eventos/s] [ms medios PlaceBet] [ms medios GetBalance]
const assert = require('node:assert/strict')
const {carga} = require('./dimensionar.cjs')
const args=process.argv.slice(2).map(Number)
if (args.length>3 || args.some(n=>!Number.isFinite(n)||n<=0)) throw Error('Usar hasta tres números positivos.')
const [cdc=200000,msPlace=100,msGet=25]=args
const {fleet}=require('./costos.cjs')
function perfil(apuestas,mercados,msP=100,msG=25) {
  const consultas=20*apuestas
  const liquidaciones=10000*mercados
  const {eventos,sesiones,filas,wal}=carga(apuestas,liquidaciones)
  return {apuestas,consultas,liquidaciones,
    tareasPlace:fleet(apuestas,500),enCursoPlace:Math.ceil(apuestas*msP/1000),tareasGET:3*Math.ceil(consultas/2000),enCursoGET:Math.ceil(consultas*msG/1000),
    sesiones,filas,eventos,walMBs:+wal.toFixed(3)}
}
function atraso(mercados,capacidad) {
  // 10 s de arranque y 50 s solapadas con la ráfaga. Cola inicial vacía.
  const inicio=carga(120000,0).eventos
  const pico=carga(120000,mercados*10000).eventos
  const posterior=carga(40000,0).eventos
  const pendientes=Math.max(0,(inicio-capacidad)*10)+Math.max(0,(pico-capacidad)*50)
  return {mercados,capacidad,pendientes,
    drenajeSeg:pendientes===0?0:capacidad<=posterior?Infinity:Math.ceil(pendientes/(capacidad-posterior))}
}
console.log('Demanda durante cada fase, sin pagos ni reintentos')
console.table([[12000,1],[40000,0],[120000,0],[120000,1],[120000,10]]
  .map(([apuestas,mercados])=>perfil(apuestas,mercados,msPlace,msGet)))
console.log('Peticiones de respaldo antes de agrupar y limitar, 2 ms de posesión por conexión')
console.table([0.001,0.01,0.05,1].map(miss=>{
  const consultas=2400000*miss
  return {porcentaje:100*miss,consultas,sesiones:consultas*0.002}
}))
console.log('Atraso hipotético de publicación al terminar el minuto')
console.table([1,10].map(n=>atraso(n,cdc)))
assert.equal(perfil(12000,1).eventos,44000)
assert.equal(perfil(120000,1).walMBs,396.581)
assert.equal(perfil(120000,10).sesiones,1400)
assert.equal(perfil(120000,10).walMBs,630.662)
assert.equal(perfil(120000,10,150).enCursoPlace,18000)
assert.equal(perfil(120000,1).tareasPlace,360)
assert.equal(perfil(120000,1).tareasGET,3600)
assert.equal(perfil(120000,1).enCursoGET,60000)
assert.equal(atraso(1,200000).pendientes,3400000)
assert.equal(atraso(10,200000).drenajeSeg,104)
assert.equal(atraso(10,80000).drenajeSeg,Infinity)
assert.equal(atraso(10,440000).pendientes,0)
