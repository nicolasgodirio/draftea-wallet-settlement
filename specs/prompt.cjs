// Ejecutar desde la raíz con node specs/prompt.cjs --lista. Solo usa módulos de Node.
const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const root = path.dirname(__dirname)
const tasks = new Map()
const check = (ok, message) => { if (!ok) throw new Error(message) }
function read(file) {
  const abs = path.join(__dirname,file)
  // Las rutas de un prompt pegado en el agente se interpretan desde la raíz.
  return fs.readFileSync(abs,'utf8').trim().replace(/\]\(([^)]+)\)/g,(link,url)=>{
    if (/^https?:|^#/.test(url)) return link
    const [ref,fragment] = url.split('#')
    const dest = path.resolve(path.dirname(abs),ref)
    const rel = path.relative(root,dest).split(path.sep).join('/')
    check(!rel.startsWith('../') && fs.existsSync(dest),file+' → '+url)
    return ']('+rel+(fragment?'#'+fragment:'')+')'
  })
}
const rules=read('reglas.md'), review=read('revision.md')
for (const file of fs.readdirSync(path.join(__dirname,'tareas')).sort()) {
  if (!file.endsWith('.md')) continue
  const body=read('tareas/'+file)
  const id=file.slice(0,2)
  const [title,,needs]=body.split(/\r?\n/)
  check(/^\d{2}-/.test(file) && title.startsWith('# '+id+' · ') && !tasks.has(id),file)
  check(/^(Sin dependencias|Depende de \d{2}(, \d{2})*)$/.test(needs),file+' sin dependencias legibles')
  const deps=needs.match(/\d{2}/g) || []
  for (const prior of deps) check(tasks.has(prior),file+' depende de una tarea inexistente o posterior '+prior)
  for (const section of ['Objetivo','Entrega','Aceptación','Prueba']) check(body.includes('## '+section),file+' sin '+section)
  check((body.match(/^- \[ \]/gm)||[]).length>=3,file+' sin criterios suficientes')
  tasks.set(id,{title:title.slice(2),file,body,deps,needs})
}
check(tasks.size>0,'Faltan tareas')
function prompt(id,readonly) {
  const task=tasks.get(id)
  check(task,'Identificador desconocido. Consultá --lista.')
  const header=readonly?'Revisá en modo de solo lectura la tarea '+id+'. No edites archivos.':
    'Implementá únicamente la tarea '+id+' en el repositorio disponible. Verificá el resultado con pruebas.'
  const prior=task.deps.map(n=>'– '+tasks.get(n).title+' (specs/tareas/'+tasks.get(n).file+')')
  return [header,'Las rutas del prompt parten de la raíz del repositorio.',rules,
    ...(prior.length?['## Contratos previos que hay que comprobar\n\n'+prior.join('\n')]:[]),
    ...(readonly?[review,'## Especificación a auditar, solo como referencia']:[]), task.body].join('\n\n')
}
const args=process.argv.slice(2)
const [mode,id]=args
if (args.length===0 || (mode==='--lista' && args.length===1)) {
  for(const t of tasks.values()) console.log(t.title+' · '+t.needs)
} else if (mode==='--check' && args.length===1) {
  const guide=read('README.md')
  for(const [n,t] of tasks){
    check(guide.includes('(specs/tareas/'+t.file+')'),'Falta '+t.file+' en README')
    for(const ro of [false,true]) check(prompt(n,ro).includes(t.body),'Prompt incompleto '+n)
  }
  console.log(tasks.size+' tareas y '+2*tasks.size+' prompts validados. Dependencias en orden y referencias locales presentes.')
} else if (mode==='--modelos' && args.length===1) {
  for(const name of ['auditoria','correcciones','plazos-revisiones','lectores-sqs','control-writer','tasas','pagos','lecturas-saldo','dimensionar','disponibilidad','escala',
                      'costos','costos-hibrida','redis-capacidad','operacion-equipo']){
    execFileSync(process.execPath,[path.join(__dirname,name+'.cjs')],{stdio:'inherit'})
    console.log('OK '+name)
  }
} else if (mode==='--revision' && args.length===2 && tasks.has(id)) {
  console.log(prompt(id,true))
} else if(args.length===1 && tasks.has(mode)) {
  console.log(prompt(mode,false))
} else {
  console.error('Uso: node specs/prompt.cjs [--lista | --check | --modelos | NN | --revision NN]')
  process.exitCode=1
}
