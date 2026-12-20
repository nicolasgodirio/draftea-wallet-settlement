// Modelo de capacidad y reacción. Las señales son sintéticas. No predice el p99.
const assert=require('node:assert/strict')
const {carga}=require('./dimensionar.cjs')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')

function plan(placeMs,settleMs,getRate=2400){
  const occupied=[12000*placeMs/1000,10000*settleMs/1000,getRate*2/1000]
  const [place,settle,reads]=occupied.map(n=>Math.ceil(n*1.3))
  assert.equal(occupied[0]+occupied[1],carga(12000,10000,placeMs,settleMs).sesiones)
  return {placeMs,settleMs,getRate,place,settle,reads,subtotal:place+settle+reads}
}
console.table([plan(3,5),plan(5,8),plan(5,8,2160),plan(10,16)])
assert.equal(plan(5,8).subtotal,189)
assert.equal(plan(10,16).subtotal,371)

const N=500000, target=475000, batch=100
function required(t,initial){
  const need=(goal,deadline)=>t>=deadline?0:Math.max(0,goal-initial)/(deadline-t)
  return Math.ceil(Math.max(need(target,60),need(N,300)))
}
assert.equal(required(10,0),9500)
assert.equal(required(35,250000),9000)
assert.equal(required(60,475000),105)
assert.equal(required(300,490000),0) // el incumplimiento se registra en el corte

// Una decisión agregada por segundo. Recortar una vez al entrar en alerta.
// Los umbrales internos y el tiempo de recuperación son candidatos a ensayar.
function update(prev,{p99,healthy=true,pressure=false,stale=false},maxRanges=100){
  if(!healthy || p99>=350) return {ranges:0,green:0}
  if(stale || pressure || p99>=300) return {ranges:Math.min(80,prev.ranges),green:0}
  const green=prev.green+1
  const ranges=green<2 ? prev.ranges : prev.ranges===0 ? 50 : Math.min(prev.ranges+5,maxRanges)
  return {ranges,green}
}
assert.equal(update({ranges:0,green:0},{p99:210,stale:true}).ranges,0)

function simulate(name,{yellow=0,red=0,maxRanges=100,sql=maxRanges*batch,useful=1,start=10}={}){
  let state={ranges:maxRanges,green:0}, done=0, first60, first300, t95, t100, alarm
  // El cambio de cupo es efectivo al inicio del intervalo. Se omite la inercia real.
  for(let t=start;t<300;t++){
    const pressure=t>=20 && t<20+yellow
    const paused=t>=20 && t<20+red
    state=update(state,{p99:paused?360:pressure?310:200},maxRanges)
    const rate=Math.floor(Math.min(state.ranges*batch,sql)*useful)
    const need=required(t,done)
    if(need>rate) alarm??=t
    const next=Math.min(N,done+rate)
    if(done<target && next>=target) t95=t+(target-done)/rate
    if(done<N && next===N) t100=t+(N-done)/rate
    done=next
    if(t===59) first60=done
    if(t===299) first300=done
  }
  const fmt=x=>x===undefined?null:+x.toFixed(2)
  return {name,alarm:alarm??null,first60,first300,t95:fmt(t95),t100:fmt(t100),
    ok60:first60>=target,ok300:first300===N}
}
const cases=[
  simulate('Sin presión'),simulate('Alerta 3 s',{yellow:3}),
  simulate('Alerta 12 s',{yellow:12}),simulate('Pausa 1 s',{red:1}),
  simulate('Writer 9.000/s',{sql:9000}),simulate('95% útil',{useful:0.95}),
  simulate('94% útil',{useful:0.94}),simulate('Writer 1.500/s',{sql:1500})
]
console.table(cases)
assert.equal(cases[0].t95,57.5)
assert.equal(cases[1].t95,58.6)
assert.equal(cases[2].first60,471000)
assert.equal(cases[3].ok60,false)
assert.equal(cases[4].first60,450000)
assert(cases[5].ok60 && !cases[6].ok60)
assert(!cases[7].ok300)
assert.equal(cases[7].first300,435000)

const pilots=[100,120,130].flatMap(maxRanges=>[
  simulate(maxRanges+' rangos/s, alerta 12 s',{maxRanges,yellow:12}),
  simulate(maxRanges+' rangos/s, pausa 1 s',{maxRanges,red:1})
])
console.table(pilots)
assert.deepEqual(pilots.map(r=>r.ok60),[false,false,true,true,true,true])

// Estadísticos offline del ensayo PostgreSQL adjunto.
const csv=readFileSync(join(__dirname,'mezcla-writer.csv'),'utf8').trim().split(/\r?\n/).slice(1).map(s=>s.split(','))
console.table(['solo','regulado','libre'].map(mode=>{
  const rows=csv.filter(r=>r[1]===mode)
  assert.equal(rows.length,3)
  assert(rows.every(r=>+r[2]===24000 && +r[3]===(mode==='solo'?0:20000)))
  const median=i=>rows.map(r=>+r[i]).sort((a,b)=>a-b)[1]
  return {mode,p99_sql_ms:median(4),p99_scheduled_ms:median(5)}
}))
