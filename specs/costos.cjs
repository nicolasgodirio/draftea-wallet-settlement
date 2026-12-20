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

function estimate({live=2,ratio=20,month=12,logsB=32,getMs=25,getGB=0.25,
                   pcFullDay=false,largeDB=false,responseFactor=1,proxyNodes=3}={}) {
  assert.ok(Number.isInteger(live) && live>=1 && live<=23)
  assert.ok(Number.isInteger(ratio) && ratio>0 && ratio<=40)
  assert.ok(Number.isInteger(month) && month>=1 && month<=60)
  const high = days*live*(57*60*4000 + 3*60*12000)
  const bets = high + days*(24-live)*3600*200
  const get = bets*ratio, events = bets*4
  const pcHours = pcFullDay ? hours : days*(live+0.5)
  const pcBets = high+(pcHours-days*live)*3600*200
  const getPC = Math.ceil(Math.max(12000*ratio/10,12000*ratio*getMs/1000)*1.25)
  // PlaceBet 100 ms a 512 MiB. Una liquidación consume en promedio
  // 10 ms a 1 GiB dentro de lotes de 100. Se supone la misma mezcla horaria.
  const gbPerBet = ratio*getGB*getMs/1000 + 0.5*0.100 + 1*0.010
  const batches = Math.ceil(bets/100)
  const projections = Math.ceil(bets*2/100)
  const aux = Math.ceil(bets*0.01)
  const invocations = get+bets+batches+projections+aux
  const onDemand = (bets-pcBets)*gbPerBet + projections*0.5*0.1 + aux*0.5*0.1
  assert.ok(onDemand <= 7.5e9 && batches*3 <= 1e11)
  const usage = {
    apuestas:bets, GET:get, eventos:events, invocaciones:invocations,
    horasPC:pcHours, concurrenciaGET:getPC, unidadesPC:getPC+1500+150,
    segundosGB_PC:pcHours*3600*(getPC*getGB+1500*0.5+150),
    segundosGB_ejecucionPC:pcBets*gbPerBet, segundosGB_demanda:onDemand
  }
  const cost={}
  cost['Lambda solicitudes']=charge('request',invocations)
  cost['Lambda ejecución']=charge('lambdaGBs',onDemand)+charge('provisionedGBs',usage.segundosGB_ejecucionPC)
  cost['Lambda capacidad provisionada']=charge('provisionedIdle',usage.segundosGB_PC)
  // Vista parcial de las mismas tres líneas. No volver a sumar al presupuesto.
  const getBilled=getGB*getMs/1000
  const getCosts={
    'Lambda solicitudes':charge('request',get),
    'Lambda ejecución':charge('lambdaGBs',(bets-pcBets)*ratio*getBilled)+charge('provisionedGBs',pcBets*ratio*getBilled),
    'Lambda capacidad provisionada':charge('provisionedIdle',getPC*getGB*pcHours*3600)
  }
  const getLambda=Object.values(getCosts).reduce((a,b)=>a+b,0)
  // El SKU Multi-AZCluster ya incluye los tres nodos.
  const scale = bets/1425600000
  usage.gp3GiB = Math.max(4096,Math.ceil((2.79e12*scale/GiB+512)/1024)*1024)
  cost['RDS clúster']=charge(largeDB?'db12':'db8',hours)
  cost['RDS gp3 e IOPS']=charge('gp3',usage.gp3GiB)+charge('iops',32000-12000)
  cost['RDS backup adicional']=charge('backup',1024*scale)
  cost['RDS Proxy']=charge('proxy',hours*proxyNodes*(largeDB?48:32))
  const shards = Math.ceil(12000*ratio/40000)
  cost['ElastiCache Redis']=charge('redis',2*shards*hours)
  usage.kafkaGiB=3*Math.max(1024,Math.ceil(events*7/days*500*3*1.3/GiB/3/256)*256)
  cost['MSK brokers y disco']=charge('kafka',3*hours)+charge('storageKafka',usage.kafkaGiB)
  cost['MSK Connect']=charge('connect',2*4*hours)
  cost['SQS']=charge('sqs',3*batches)
  const outbound = (get*600+bets*900)*responseFactor
  usage.salidaGiB=outbound/GiB
  // Bytes decimales en el ejemplo de ALB. Predominan sobre las otras dimensiones.
  usage.lcuHoras=(outbound+get*900+bets*2100)/1e9/0.4
  cost['ALB']=charge('alb',hours)+charge('lcu',usage.lcuHoras)
  cost['Salida a Internet']=charge('egress',usage.salidaGiB)
  // NAT se toma de la página pública de VPC. Tráfico entre zonas ya facturable.
  cost['NAT, IPv4 y entre zonas']=3*hours*0.045+500*scale*0.045+charge('ipv4',6*hours)+charge('regional',20000*scale)
  usage.logsGiB=logsB*invocations/GiB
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
  cost['Archivo y control en Fargate']=hours*2*(charge('cpu',1)+charge('ram',2))
  const total=Object.values(cost).reduce((a,b)=>a+b,0)
  return {usage,cost,total,getLambda,getCosts}
}
module.exports={estimate,charge,hours,round}
if (require.main===module) {
  const base=estimate()
  assert.equal(base.usage.apuestas,550*86400*30)
  assert.equal(base.usage.GET,28512000000)
  assert.equal(base.usage.eventos,5702400000)
  assert.equal(base.usage.segundosGB_PC,2268000000)
  assert.equal(base.usage.kafkaGiB,3072)
  assert.equal(base.usage.gp3GiB,4096)
  assert.ok(Math.abs(charge('egress',10241)-(10240*0.09+0.085))<1e-8)
  assert.ok(estimate({month:1}).total<base.total && base.total<estimate({month:60}).total)
  const [live=2,ratio=20,month=12]=process.argv.slice(2).map(Number)
  const selected=estimate({live,ratio,month})
  console.log('Perfil solicitado', {live,ratio,month},selected.usage)
  console.table(Object.entries(selected.cost).map(([concepto,n])=>({concepto,USD:round(n)})))
  console.log('USD mensuales',round(selected.total),'USD por millón de apuestas',round(selected.total*1e6/selected.usage.apuestas))
  console.log('De ese total, USD de Lambda atribuibles a GetBalance',round(selected.getLambda))
  console.log('Sensibilidad frente al escenario base de 2 h, 20 GET y mes 12')
  console.table(Object.entries({
    base:{},'1 h diaria':{live:1},'4 h diarias':{live:4},'Mes 1':{month:1},'Mes 60':{month:60},
    'GET a 50 ms':{getMs:50},'GET a 512 MiB':{getGB:0.5},'Capacidad pico 24 h':{pcFullDay:true},
    '400 B de logs por invocación':{logsB:400},'Respuestas dobles':{responseFactor:2},
    'RDS 12xl y proxy':{largeDB:true},'Proxy solo writer':{proxyNodes:1}
  }).map(([escenario,opts])=>{
    const {usage,total}=estimate(opts)
    return {escenario,apuestas_s:usage.apuestas/(days*86400),USD:round(total),diferencia:round(total-base.total)}
  }))
}
