// Modelo continuo para un mercado. No predice la curva de AWS.
// Ambos modos comparten la cola Standard, los entornos Lambda y el cupo SQL.
const assert=require('node:assert/strict')
const {readers}=require('./costos-hibrida.cjs')
const {charge,hours,round}=require('./costos.cjs')
const count=500000, range=100, target=count*0.95, environments=150
const perReader=10 // como máximo 10 invocaciones y 10 consultas/s, BatchSize=1
function scenario(label,{start=4,duration=1,sql=10000,pollers=readers.min,dispatch=100}={}){
  const standard=pollers===0
  const ceiling=Math.min(sql,range*dispatch,range*environments/duration)
  // Una referencia <=1 KB por invocación. Se evita redondear la tasa al alza.
  const rate=standard ? ceiling :
    Math.min(ceiling,range*pollers*perReader,range*pollers*perReader/duration)
  const initial=standard ? Math.min(rate,5*range/duration) : rate
  const slope=5*range/duration // hipótesis de +5 invocaciones/s en modo estándar
  const ramp=(rate-initial)/slope
  function progress(t){
    const delta=Math.max(0,t-start), rising=Math.min(delta,ramp)
    return Math.min(count,initial*rising+slope*rising**2/2+rate*(delta-rising))
  }
  function elapsed(n){
    const during=progress(start+ramp)
    if(n>during) return start+ramp+(n-during)/rate
    return start+(Math.sqrt(initial**2+2*n*slope)-initial)/slope
  }
  return {label,start,duration,rate:Math.round(rate),first60:Math.floor(progress(60)),
    first300:Math.floor(progress(300)),t95:+elapsed(target).toFixed(3),
    t100:+elapsed(count).toFixed(3),cumple:progress(60)>=target&&progress(300)===count}
}
const cases=[
  scenario('Estándar',{pollers:0}),scenario('12 listos'),
  scenario('Estándar',{pollers:0,start:10}),scenario('12 listos',{start:10}),
  scenario('12 sin escalar',{start:10,duration:1.3}),
  scenario('15 listos',{start:10,duration:1.3,pollers:readers.max}),
  scenario('15 listos',{start:10,duration:1.6,pollers:readers.max}),
  scenario('Writer a 9.000/s',{start:10,sql:9000}),
  scenario('Despacho a 90/s',{start:10,dispatch:90}),
  scenario('35 s extra de caída',{start:45})
]
console.table(cases)
assert.equal(cases[0].first60,469750)
assert.equal(cases[1].t95,51.5)
assert.equal(cases[2].first60,409750)
assert.equal(cases[3].t95,57.5)
assert.equal(cases[4].cumple,false)
assert.equal(cases[5].cumple,true)
assert.equal(cases[6].first60,468750)
assert.equal(cases[7].first60,450000)
assert.equal(cases[8].first60,450000)
assert.equal(cases[9].first60,150000)
assert(scenario('límite',{start:12.5}).cumple)
assert(!scenario('exceso',{start:12.51}).cumple)
assert.equal(scenario('cola detenida',{start:251}).first300,490000)
console.table([10,readers.min,readers.max].map(n=>({lectores:n,
  capacidadTeoricaPorSegundo:n*perReader*range,
  USD720h:round(charge('sqsPoller',n*hours))})))
