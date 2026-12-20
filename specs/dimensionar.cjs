// node dimensionar.cjs [promedio/s] [aceptaciones/s] [liquidaciones/s] [ms de conexión para aceptar] [ms para liquidar]
// Las tasas se refieren a operaciones confirmadas. Tamaños de PostgreSQL 16.16
// medidos con capacidad.sql. Cada par representa bytes de tabla e índices.
const sizes = {
  wallet: [3383296,2424832], account: [5775360,4243456],
  bet: [10018816,5554176], journal: [11739136,10158080],
  transfer: [11198464,6168576], settlement: [5881856,2523136],
  command: [31547392,3973120], outboxPending: [65576960,17350656],
  outboxSent: [131129344,20226048], outboxCDC: [63062016,8462336]
}
const args = require.main === module ? process.argv.slice(2).map(Number) : []
if(args.length > 5 || args.some(x=>!Number.isFinite(x)||x<0)) throw Error('Usar hasta cinco números no negativos.')
const [avg=550,place=12000,settle=10000,msP=5,msS=8]=args
const sum=(...names)=>names.flatMap(n=>sizes[n]).reduce((s,x)=>s+x,0)
const history=['bet','journal','transfer','settlement']
const total=sum(...history)/50000
const heap=history.reduce((a,n)=>a+sizes[n][0],0)/50000
const fixed=sum('wallet','account')/25000*3e6
function carga(place,settle,msP=5,msS=8) {
  return {
    eventos:2*(place+settle),
    sesiones:(place*msP+settle*msS)/1000,
    filas:8*place+7.4*settle,
    wal:(3088.1*place+2600.9*settle)/1e6
  }
}
const {eventos:ack,sesiones:active,filas,wal}=carga(place,settle,msP,msS)
const metrics={
  'Transacciones principales/s':place+settle,
  'Filas modificadas/s con confirmaciones de publicación':8*place+7.4*settle+ack,
  'Filas modificadas/s CDC':filas,
  'Entradas de índice/s polling con HOT':10*place+8.4*settle+ack,
  'Entradas de índice/s CDC con HOT':8*place+6.4*settle,
  'WAL MB/s polling':(3030*place+2603.3*settle+510.3*ack)/1e6,
  'WAL MB/s CDC':wal,
  'Sesiones ocupadas de escritura en promedio':active,
  'Sesiones de escritura con margen inicial del 30%':Math.ceil(active*1.3),
  'Bytes históricos/apuesta con índices':total,
  'Bytes históricos/apuesta sin índices':heap
}
function storage(rate) {
  const n=rate*86400
  const activeBytes=n*(30*total+8*sum('command')/50000+sum('outboxSent')/50000)+fixed
  return Object.fromEntries(Object.entries({
    'apuestas/s': rate, 'apuestas/día':n,'GB historial/día':n*total/1e9,
    'GB índices/día':n*(total-heap)/1e9,'TB polling +30%':activeBytes*1.3/1e12,
    'TB CDC +30%':(activeBytes+n*(sum('outboxCDC')-sum('outboxSent'))/50000)*1.3/1e12,
    'TB 5 años sin índices':n*heap*1825/1e12,'TB 5 años con índices':n*total*1825/1e12
  }).map(([k,v])=>[k,Number(v.toFixed(3))]))
}
if (require.main === module) {
  console.table(metrics)
  console.table([...new Set([200,avg,1000,4000])].map(storage))
}
module.exports={carga}
