// node specs/tasas.cjs · Sin conexión a AWS ni a PostgreSQL.
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const {carga} = require('./dimensionar.cjs')
const {estimate,charge,hours,round} = require('./costos.cjs')
const {production,compare} = require('./costos-hibrida.cjs')
const rates = [10000,12000,13000]
const rows = rates.map(rate=>{
  const {sesiones,filas,wal,eventos} = carga(12000,rate)
  const t95 = 10+475000/rate
  const ranges = rate/100
  return {rate,t95:round(t95),margen:round(60-t95),t100:round(10+500000/rate),
    rendimientoMinPct:round(100*9500/rate),tps:12000+rate,filas,wal,eventos,
    cdc:Math.round(eventos*1.3),sesiones,subtotal:78+Math.ceil(rate*0.008*1.3)+7,
    rangos100ms:ranges/10,maxMediaMs:Math.floor(150000/ranges),vuelo1300ms:Math.ceil(ranges*1.3)}
})
console.table(rows)
assert.deepEqual(rows.map(r=>r.subtotal),[189,210,221])
assert.deepEqual(rows.map(r=>r.margen),[2.5,10.42,13.46])
const data = readFileSync(join(__dirname,'tasas.csv'),'utf8').trim().split(/\r?\n/).slice(2).map(line=>line.split(',').map(Number))
assert.equal(data.length,16)
console.table([0,...rates].map(rate=>{
  const trials = data.filter(r=>r[1]===rate)
  assert.equal(trials.length,4)
  assert(trials.every(r=>r[2]===24000 && r[3]===rate*2))
  function stats(column){
    const a = trials.map(r=>r[column]).sort((x,y)=>x-y)
    return {median:((a[1]+a[2])/2).toFixed(4),max:a[3]}
  }
  return {rate,p99SQL:stats(4).median,p99Programado:stats(5).median,peorP99Programado:stats(5).max}
}))
const baseline = compare(1000)
const peak = baseline.baseline.usage.horasPC
const budget = production(baseline).total
const extra = charge('sqsPoller',hours)+charge('provisionedIdle',10*3600*peak)
const db = estimate({largeDB:true}).total-estimate().total
console.log({peak,USD:round(budget),tresLectoresEnPico:round(charge('sqsPoller',3*peak)),
  tresLectoresSiempre:round(charge('sqsPoller',3*hours)),lectorYDiezEntornos:round(extra),dbYProxy:round(db)})
assert.equal(round(extra),15.66)
assert.equal(round(db),4680)
