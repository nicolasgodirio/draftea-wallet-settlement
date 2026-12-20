// Ensayo en memoria de una wallet en MXN. Los importes viajan en centavos decimales.
// La clave efímera simula un verificador separado. No conecta a S3 ni a PostgreSQL.
const assert = require('node:assert/strict')
const {createHash, generateKeyPairSync, sign, verify} = require('node:crypto')
const {privateKey, publicKey} = generateKeyPairSync('ed25519')
const bytes = value => Buffer.from(JSON.stringify(value))
const digest = data => createHash('sha256').update(data).digest('hex')
const wallet = 'w1', currency = 'MXN'
const opening = {seq:0, available:0n, bet:0n, withdrawal:0n, short:0n}
const line = (debit,credit,amount) => ({debit,credit,amount:String(amount)})
const entry = (seq,ref,lines) => ({wallet,currency,seq,id:'j'+seq,ref,lines})
const history = [
  entry(1,'deposit',[line('cash','available',10000)]),
  entry(2,'b1',[line('available','bet',10000)]),
  entry(3,'b1/v1',[line('bet','available',10000),line('house','available',10000)])
]
const live = [
  entry(4,'reserve',[line('available','withdrawal',15000)]),
  entry(5,'paid',[line('withdrawal','cash',15000)])
]
const archived = bytes({entries:history,base:{market:'m1',bet:'b1',version:1,target:'20000',journal:'j3'}})
const manifest = bytes({key:'m1/part',version:'original',sha256:digest(archived),rows:3})
const signature = sign(null,manifest,privateKey)
const versions = new Map([['original',archived],['later',bytes({entries:[]})]])
function read(data, sig, store) {
  assert.ok(verify(null,data,publicKey,sig),'firma')
  const m = JSON.parse(data)
  const body = store.get(m.version)
  assert.ok(body,'versión ausente')
  assert.equal(digest(body),m.sha256,'contenido alterado')
  const batch = JSON.parse(body)
  assert.equal(batch.entries.length,m.rows)
  return batch
}
const batch = read(manifest,signature,versions)

// Solo se admite solapamiento idéntico entre dos fuentes. Dentro de una fuente
// se rechaza cualquier repetición. Se comprueba también el extremo final.
function rebuild(base, sources, target) {
  const rows = new Map(), ids = new Set()
  for (const source of sources) {
    const seen = new Set()
    for (const e of source) {
      assert.equal(e.wallet,wallet)
      assert.equal(e.currency,currency,'moneda')
      assert.ok(!seen.has(e.seq),'duplicado')
      seen.add(e.seq)
      if (rows.has(e.seq)) assert.deepEqual(e,rows.get(e.seq),'solapamiento contradictorio')
      rows.set(e.seq,e)
    }
  }
  const s = {...base}
  const accounts = new Set(['cash','house','available','bet','withdrawal','short'])
  for (let i=base.seq+1; i<=target; i++) {
    const e = rows.get(i)
    assert.ok(e,'hueco en '+i)
    assert.ok(!ids.has(e.id) && e.lines.length>0,'asiento inválido')
    ids.add(e.id)
    for (const l of e.lines) {
      assert.ok(accounts.has(l.debit) && accounts.has(l.credit) && l.debit!==l.credit)
      const amount=BigInt(l.amount)
      assert.ok(amount>0n)
      for (const [account,change] of [[l.credit,amount],[l.debit,-amount]]) {
        if (account==='short') s.short-=change
        else if (Object.hasOwn(s,account)) s[account]+=change
      }
    }
    s.seq=i
    assert.ok(['available','bet','withdrawal','short'].every(k=>s[k]>=0n),'saldo negativo')
  }
  return s
}
// Un corte antiguo puede sobrevivir a los movimientos que dieron origen al saldo.
const atThree = rebuild(opening,[batch.entries],3)
const checkpointBytes = bytes({wallet,currency,seq:atThree.seq,origin:digest(manifest),
  amounts:[atThree.available,atThree.bet,atThree.withdrawal,atThree.short].map(String)})
const checkpointSig = sign(null,checkpointBytes,privateKey)
function restoreCheckpoint(raw) {
  assert.ok(verify(null,raw,publicKey,checkpointSig),'firma del corte')
  const c = JSON.parse(raw)
  assert.equal(c.wallet,wallet)
  assert.equal(c.currency,currency)
  const [available,bet,withdrawal,short]=c.amounts.map(BigInt)
  return {seq:c.seq,available,bet,withdrawal,short}
}
const checkpoint = restoreCheckpoint(checkpointBytes)
assert.throws(()=>restoreCheckpoint(bytes({seq:3})),/firma del corte/)
assert.equal(checkpoint.available,20000n)
const snapshot = () => rebuild(opening,[batch.entries,live],live.at(-1).seq)
assert.equal(snapshot().available,5000n)
assert.deepEqual(rebuild(opening,[batch.entries,[history[2],...live]],5),snapshot())

// Una sola apuesta. Cada transición representa un commit. Una revisión posterior
// usa la última aplicación durable incluso si vuelve a leer el archivo de v1.
const applied = new Map([[1,BigInt(batch.base.target)]])
function correct(version,target) {
  if(applied.has(version)) {
    assert.equal(applied.get(version),target,'revisión contradictoria')
    return 'duplicate'
  }
  const previous = Math.max(...applied.keys())
  if(version<previous) return 'obsolete'
  const s = snapshot(), delta = target-applied.get(previous)
  const lines=[]
  const move=(d,c,n)=>{if(n>0n) lines.push(line(d,c,n))}
  if(delta<0n) {
    const take=s.available < -delta ? s.available : -delta
    move('available','house',take)
    move('short','house',-delta-take)
  } else {
    const cancel=s.short < delta ? s.short : delta
    move('house','short',cancel)
    move('house','available',delta-cancel)
  }
  if(lines.length) live.push(entry(s.seq+1,'b1/v'+version,lines))
  applied.set(version,target)
  return 'applied'
}
assert.equal(correct(2,0n),'applied')
assert.deepEqual(snapshot(),{seq:6,available:0n,bet:0n,withdrawal:0n,short:15000n})
assert.equal(correct(2,0n),'duplicate')
assert.throws(()=>correct(2,20000n),/contradictoria/)
assert.equal(correct(3,20000n),'applied')
assert.equal(correct(4,20000n),'applied') // La revisión sin efecto no crea asiento.
assert.equal(correct(2,0n),'duplicate')
const result = snapshot()
assert.deepEqual(result,{seq:7,available:5000n,bet:0n,withdrawal:0n,short:0n})
assert.deepEqual(rebuild(checkpoint,[live],7),result)
assert.equal(result.available+15000n-result.short,applied.get(4))
assert.deepEqual(read(manifest,signature,versions),batch)
assert.throws(()=>read(bytes({}),signature,versions),/firma/)
assert.throws(()=>read(manifest,signature,new Map()),/ausente/)
assert.throws(()=>read(manifest,signature,new Map([['original',bytes({})]])),/alterado/)
assert.throws(()=>rebuild(opening,[history.slice(1),live],7),/hueco/)
assert.throws(()=>rebuild(opening,[history,live.slice(0,-1)],7),/hueco/)
assert.throws(()=>rebuild(opening,[[...history,history[2]]],3),/duplicado/)
assert.throws(()=>rebuild(opening,[history,[{...history[2],ref:'other'}]],3),/contradictorio/)
assert.throws(()=>rebuild(opening,[[{...history[0],currency:'USD'}]],1),/moneda/)
console.log('Archivo verificado. Reconstrucción completa y desde corte coinciden.',result)
