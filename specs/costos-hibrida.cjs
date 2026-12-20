// node costos-hibrida.cjs [GET/s seguros por tarea] [horas en vivo/día] [GET por apuesta] [mes 1..60]
const assert = require('node:assert/strict')
const {estimate,charge,hours,round} = require('./costos.cjs')
const dispatchers=2*hours*(charge('cpuArm',0.5)+charge('ramArm',1))
const hourly=charge('cpuArm',2)+charge('ramArm',4)

function compare(q,{live=2,ratio=20,month=12,alwaysPeak=false}={}) {
  assert.ok(Number.isSafeInteger(q) && q>0)
  const baseline=estimate({live,ratio,month})
  const {usage,getCosts}=baseline
  // Tres zonas equilibradas. Dos deben poder servir la demanda completa.
  const tasks=rps=>3*Math.ceil(rps/(2*q))
  const low=tasks(200*ratio), peak=tasks(12000*ratio)
  const readyHours=alwaysPeak ? hours : usage.horasPC
  const taskHours=low*(hours-readyHours)+peak*readyHours
  const cost={...baseline.cost}
  for (const [key,value] of Object.entries(getCosts)) cost[key]-=value
  cost['Fargate GetBalance']=taskHours*hourly
  cost['Fargate DispatchRanges']=dispatchers
  // ALB compartido. En el perfil original, los bytes dominan cada hora.
  const lcuHours=(usage.GET*1500+usage.apuestas*3000/0.4)/1e9
  cost.ALB=charge('alb',hours)+charge('lcu',lcuHours)
  const total=Object.values(cost).reduce((a,b)=>a+b,0)
  const saved=baseline.total-total
  const lambdaDemand=charge('request',usage.GET)+charge('lambdaGBs',usage.GET*0.25*0.025)
  const alt=baseline.total-baseline.getLambda+lambdaDemand
  return {q,low,peak,taskHours,lcuHours,cost,total,saved,alt,baseline}
}

function threshold(opts,ref='baseline') {
  // Con redondeo por zona, buscamos el primer entero con ahorro estricto.
  const wins=q=>{
    const r=compare(q,opts)
    return r.total<(ref==='baseline' ? r.baseline.total : r.alt)
  }
  let lo=0,hi=12000*opts.ratio
  if(!wins(hi)) return null
  while(hi-lo>1) {
    const mid=Math.floor((lo+hi)/2)
    if(wins(mid)) hi=mid
    else lo=mid
  }
  return hi
}

// La comparación histórica mantiene seis shards y lectura estándar en ambos lados.
// El presupuesto de producción usa nueve shards y el techo de lectores del mes.
const readers={min:12,max:15}
function production(base,shards=9,pollers=readers.max,replicas=1) {
  const redis=charge('redis',shards*(1+replicas)*hours)
  const polling=charge('sqsPoller',pollers*hours)
  return {redis,polling,total:base.total-base.cost['ElastiCache Redis']+redis+polling}
}
module.exports={compare,dispatchers,production,readers}
if (require.main===module) {
const [q=1000,live=2,ratio=20,month=12]=process.argv.slice(2).map(Number)
const opts={live,ratio,month}
const r=compare(q,opts)
const base=compare(1000)
assert.equal(round(base.baseline.total),35718.06)
assert.equal(round(dispatchers),28.44)
assert.equal(base.lcuHours,53460)
assert.equal(base.taskHours,30870)
assert.equal(round(base.cost['Fargate GetBalance']),2438.73)
assert.equal(round(base.saved),round(base.baseline.getLambda+64152*0.008-30870*0.079-28.44))
assert.equal(compare(1000,{alwaysPeak:true}).taskHours,360*720)
assert.equal(round(production(base).total),24556.95)
assert.equal(round(production(base,9,readers.min).total),24536.97)
console.table([readers.min,readers.max].map(n=>{
  const plan=production(r,9,n)
  return {lectores:n,USDlectores:round(plan.polling),USDproduccion9shards:round(plan.total)}
}))
console.log('Comparación sin lectores provisionados, USD/mes',opts,'GET/s seguros por tarea',q,'USD/h por tarea',hourly)
console.table(Object.entries(r.cost).map(([concepto,n])=>({
  concepto,original:round(r.baseline.cost[concepto]??0),híbrida:round(n)
})))
console.log({original:round(r.baseline.total),soloGETsinProvisionar:round(r.alt),híbrida:round(r.total),
  ahorro:round(r.saved),porcentaje:round(100*r.saved/r.baseline.total),
  porMillón:round(r.total*1e6/r.baseline.usage.apuestas)})
console.table([...new Set([250,500,1000,2000,4000,q])].sort((a,b)=>a-b).map(rate=>{
  const {low,peak,taskHours,cost,total,saved}=compare(rate,opts)
  assert.ok(low*2/3*rate>=ratio*200 && peak*2/3*rate>=ratio*12000)
  return {GETs:rate,base:low,pico:peak,horasTarea:taskHours,Fargate:round(cost['Fargate GetBalance']),
    total:round(total),ahorro:round(saved),pico24h:round(compare(rate,{...opts,alwaysPeak:true}).total)}
}))
for(const alwaysPeak of [false,true]) {
  const settings={...opts,alwaysPeak}
  console.log('Mínimo rentable en GET/s por tarea',alwaysPeak?'pico 24h':'programado',
    {vsOriginal:threshold(settings),vsGETsinProvisionar:threshold(settings,'demand')})
}
}
