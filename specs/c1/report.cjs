// Validación de evidencia guardada o de una repetición completa, sin PostgreSQL.
const {readFileSync}=require('node:fs')
const assert=require('node:assert/strict')
const [header,...lines]=readFileSync(process.argv[2]||__dirname+'/runs.csv','utf8').trim().split(/\r?\n/)
const keys=header.split(',')
const rows=lines.map(line=>{
  const values=line.split(',')
  assert.equal(values.length,keys.length)
  return Object.fromEntries(keys.map((k,i)=>[k,values[i]]))
})
assert.equal(rows.length,36)
const summary=[]
for(const kind of ['close','dispute','correction']){
  const [n,rate]=kind==='close'?[64,12200]:[48,11000]
  for(const us of [0,2000])for(const variant of ['original','C1']){
    const group=rows.filter(r=>r.variant===variant&&r.kind===kind&&+r.us===us)
    assert.deepEqual(group.map(r=>+r.trial).sort(),[1,2,3])
    for(const r of group){
      assert.equal(+r.rate,rate)
      assert.equal(+r.n,n)
      assert.equal(+r.offered,rate*335/100)
      for(const k of ['old_visible','old_after_persist','old_after_drain','old_after_finish']){
        assert.equal(r[k],'0',k)
      }
      assert(+r.pre_tps>=0.95*rate,'revisar caudal ofrecido y completado')
      assert.equal(+r.active_after_1s,n,'la carga no continuó tras el primer rechazo')
      assert(+r.rejected_after_finish>0 && +r.after_first_reject>=rate)
      assert.equal(r.persist_ms==='',variant==='original')
      assert(Math.abs(+r.persist_ms + +r.drain_ms + +r.finish_ms - +r.total_ms)<0.003)
    }
    const median=k=>group.map(r=>+r[k]).sort((a,b)=>a-b)[1]
    const metrics=['pre_tps','p95_ms','p99_ms','persist_ms','drain_ms','finish_ms','total_ms','new_ok','checks_ok']
    summary.push({kind,us,variant,...Object.fromEntries(metrics.map(k=>[k,k==='persist_ms'&&variant==='original'?'—':median(k)])),
      maxChecks:Math.max(...group.map(r=>+r.checks_ok))})
  }
}
console.table(summary)
