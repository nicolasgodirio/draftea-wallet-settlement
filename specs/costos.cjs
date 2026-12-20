// Producción en us-east-1. node costos.cjs [horas en vivo/día] [GET por apuesta] [mes 1..60]
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const rates = {}
for (const row of readFileSync(join(__dirname,'tarifas-aws.csv'),'utf8').trim().split(/\r?\n/).slice(1)) {
  const [key,,,,,start,usd] = row.split(',')
  ;(rates[key] ??= []).push({start:Number(start),usd:Number(usd)})
}
function charge(key,quantity) {
  assert.ok(Number.isFinite(quantity) && quantity >= 0, key)
  const tiers = rates[key]
  assert.equal(tiers[0].start,0)
  return tiers.reduce((sum,t,i) => sum + t.usd *
    Math.max(0,Math.min(quantity,tiers[i+1]?.start ?? Infinity)-t.start),0)
}
const days=30, hours=days*24, GiB=2**30
const round = n=>Math.round(n*100)/100

// Tres zonas. Las dos sobrevivientes deben sostener toda la tasa.
function fleet(rate,perTask){
  assert.ok(Number.isFinite(perTask) && perTask>0)
  return 3*Math.ceil(rate/(2*perTask))
}
function estimate({live=2,ratio=20,month=12,logsB=32,getRate=1000,betRate=500,
                   slots=10,projection=4000,settleHours=hours,largeDB=false,
                   responseFactor=1,proxyNodes=3,shards=Math.ceil(12000*ratio*1.5/40000),replicas=1}={}) {
  assert.ok(Number.isInteger(live) && live>=1 && live<=23)
  assert.ok(Number.isInteger(ratio) && ratio>0 && ratio<=40)
  assert.ok(Number.isInteger(month) && month>=1 && month<=60)
  assert.ok(settleHours>=0 && settleHours<=hours)
  const high=days*live*(57*60*4000+3*60*12000)
  const bets=high+days*(24-live)*3600*200
  const get=bets*ratio, events=bets*4
  const ready=days*(live+0.5)
  const hourly=charge('cpuArm',1)+charge('ramArm',2)
  const cost={},tasks={}
  function service(name,vcpu,low,peak,h=hours) {
    tasks[name]={low,peak,peakHours:h,vcpu,GiB:2*vcpu}
    cost['Fargate '+name]=hourly*vcpu*(low*(hours-h)+peak*h)
  }
  service('PlaceBet',2,fleet(200,betRate),fleet(12000,betRate),ready)
  service('GetBalance',2,fleet(200*ratio,getRate),fleet(12000*ratio,getRate),ready)
  service('Settlement',2,3,fleet(150,slots),settleHours)
  service('ProjectBalance',1,fleet(31200,projection),fleet(31200,projection))
  for(const name of ['Markets','Withdraw','PaymentHook','SendWithdrawal','Reconcile']){
    service(name,0.5,3,3)
  }
  // Una muestra de log por petición, rango, lote de proyección u operación auxiliar.
  const samples=get+bets+Math.ceil(bets/100)+Math.ceil(bets*2/100)+Math.ceil(bets*0.01)
  const usage={apuestas:bets,GET:get,eventos:events,horasPico:ready,shards,replicas,tasks}
  // El SKU Multi-AZCluster ya incluye los tres nodos.
  const scale = bets/1425600000
  usage.gp3GiB = Math.max(4096,Math.ceil((2.79e12*scale/GiB+512)/1024)*1024)
  cost['RDS clúster']=charge(largeDB?'db12':'db8',hours)
  cost['RDS gp3 e IOPS']=charge('gp3',usage.gp3GiB)+charge('iops',32000-12000)
  cost['RDS backup adicional']=charge('backup',1024*scale)
  cost['RDS Proxy']=charge('proxy',hours*proxyNodes*(largeDB?48:32))
  cost['ElastiCache Redis']=charge('redis',(1+replicas)*shards*hours)
  usage.kafkaGiB=3*Math.max(1024,Math.ceil(events*7/days*500*3*1.3/GiB/3/256)*256)
  cost['MSK brokers y disco']=charge('kafka',3*hours)+charge('storageKafka',usage.kafkaGiB)
  cost['MSK Connect']=charge('connect',2*4*hours)
  const outbound = (get*600+bets*900)*responseFactor
  usage.salidaGiB=outbound/GiB
  // Bytes decimales en el ejemplo de ALB. Predominan sobre las otras dimensiones.
  usage.lcuHoras=(outbound+get*900+bets*2100)/1e9
  cost['ALB']=charge('alb',hours)+charge('lcu',usage.lcuHoras)
  cost['Salida a Internet']=charge('egress',usage.salidaGiB)
  // NAT se toma de la página pública de VPC. Tráfico entre zonas ya facturable.
  cost['NAT, IPv4 y entre zonas']=3*hours*0.045+500*scale*0.045+charge('ipv4',6*hours)+charge('regional',20000*scale)
  usage.logsGiB=logsB*samples/GiB
  cost['Logs, métricas, alarmas y trazas']=charge('logs',usage.logsGiB)+charge('logStorage',0.2*usage.logsGiB)
    +charge('metric',500)+charge('alarm',50)+charge('xray',0.001*(get+bets))
  // Media del mes elegido, una ventana de 30 días Standard y luego Glacier IR.
  const added=bets*1024/GiB
  usage.archivoGBMes=added*(month-0.5)
  const warm = month===1 ? added/2:added
  const ops = 100000*scale
  const albLogs=(get+bets)*120/GiB
  cost['S3 auditoría y CloudTrail']=charge('standard',warm)+charge('glacier',usage.archivoGBMes-warm)
    +charge('put',ops)+charge('get',ops)+charge('transition',month>1?ops:0)+charge('cloudtrail',2*ops)
  cost['S3 accesos ALB']=charge('standard',albLogs*(month===1?0.5:1))
  cost['Archivo y verificación en Fargate']=hours*2*(charge('cpu',1)+charge('ram',2))
  const total=Object.values(cost).reduce((a,b)=>a+b,0)
  return {usage,cost,total}
}
module.exports={estimate,charge,hours,round,fleet}
if (require.main===module) {
  const base=estimate()
  assert.equal(base.usage.apuestas,550*86400*30)
  assert.equal(base.usage.GET,28512000000)
  assert.equal(base.usage.eventos,5702400000)
  assert.equal(round(base.total),24690.91)
  assert.equal(round(estimate({settleHours:75}).total),23620.86)
  assert.equal(round(estimate({proxyNodes:0}).total),23654.11)
  assert.equal(Object.keys(base.usage.tasks).length,9)
  assert.deepEqual(Object.values(base.usage.tasks).map(t=>t.peak),[36,360,24,12,3,3,3,3,3])
  assert.equal(base.usage.lcuHoras,47044.8)
  assert.equal(base.usage.kafkaGiB,3072)
  assert.equal(base.usage.gp3GiB,4096)
  assert.ok(Math.abs(charge('egress',10241)-(10240*0.09+0.085))<1e-8)
  assert.ok(estimate({month:1}).total<base.total && base.total<estimate({month:60}).total)
  const [live=2,ratio=20,month=12]=process.argv.slice(2).map(Number)
  const selected=estimate({live,ratio,month})
  console.log('Perfil solicitado', {live,ratio,month},selected.usage)
  console.table(Object.entries(selected.cost).map(([concepto,n])=>({concepto,USD:round(n)})))
  console.log('USD mensuales',round(selected.total),'USD por millón de apuestas',round(selected.total*1e6/selected.usage.apuestas))
  console.log('Sensibilidad frente al escenario base de 2 h, 20 GET y mes 12')
  console.table(Object.entries({
    base:{},'1 h diaria':{live:1},'4 h diarias':{live:4},'Mes 1':{month:1},'Mes 60':{month:60},
    '500 GET/s':{getRate:500},'2000 GET/s':{getRate:2000},'Settlement 75 h':{settleHours:75},'Sin proxy':{proxyNodes:0},
    '400 B de logs por muestra':{logsB:400},'Respuestas dobles':{responseFactor:2},
    'RDS 12xl y proxy':{largeDB:true},'Proxy solo writer':{proxyNodes:1}
  }).map(([escenario,opts])=>{
    const {usage,total}=estimate(opts)
    return {escenario,apuestas_s:usage.apuestas/(days*86400),USD:round(total),diferencia:round(total-base.total)}
  }))
}
