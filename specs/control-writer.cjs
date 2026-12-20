// Escenarios ideales con un solo cupo compartido. No simula la latencia de AWS.
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {carga}=require('./dimensionar.cjs')
const fixed=12000
const size=500000
const initial=size*.95
function closeMarkets(markets=1,pause=0,rate=fixed) {
  const delay=10+pause
  const by=deadline=>Math.min(markets*size,Math.max(0,deadline-delay)*rate)
  return {markets,pause,rate,first60:by(60),first300:by(300),
    t95:+(delay+markets*initial/rate).toFixed(2),
    t100:+(delay+markets*size/rate).toFixed(2),
    required:delay>=60?Infinity:Math.ceil(markets*initial/(60-delay))}
}
function sessions(rate,msP=5,msS=8) {
  const {sesiones}=carga(12000,rate,msP,msS)
  const [place,settle,reads]=[12*msP,rate*msS/1000,2.4*2].map(n=>Math.ceil(1.3*n))
  return {rate,msP,msS,sesiones,place,settle,reads,subtotal:place+settle+reads}
}
module.exports={fixed,closeMarkets,sessions}
if(require.main===module){
  console.table([closeMarkets(),closeMarkets(2),closeMarkets(10),closeMarkets(1,35)])
  console.table([sessions(10000),sessions(fixed),sessions(fixed,10,16)])
  assert.equal(closeMarkets().t95,49.58)
  assert.equal(closeMarkets(2).required,19000)
  assert.equal(closeMarkets(10).required,95000)
  assert.equal(closeMarkets(10).first300,3480000)
  assert.equal(closeMarkets(1,35).first60,180000)
  assert.equal(closeMarkets(1,35).required,31667)
  assert.equal(sessions(fixed).subtotal,210)
  assert.equal(sessions(fixed,10,16).subtotal,413)
  // Datos históricos de interferencia con cadencia constante o sin límite.
  const csv=readFileSync(join(__dirname,'mezcla-writer.csv'),'utf8').trim().split(/\r?\n/).slice(1).map(s=>s.split(','))
  console.table(['solo','regulado','libre'].map(mode=>{
    const rows=csv.filter(r=>r[1]===mode)
    assert.equal(rows.length,3)
    assert(rows.every(r=>+r[2]===24000 && +r[3]===(mode==='solo'?0:20000)))
    const median=i=>rows.map(r=>+r[i]).sort((a,b)=>a-b)[1]
    return {mode,p99_sql_ms:median(4),p99_scheduled_ms:median(5)}
  }))
}
