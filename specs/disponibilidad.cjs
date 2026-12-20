// Modelo determinista de tráfico ofrecido. No simula una base de datos.
const assert = require('node:assert/strict')

const normal = 4000
const pico = 12000
const segundoPico = 60
const duracion = 7200
const limite = intentos => Math.floor(intentos / 2000)
const evento = (rafagas, cantidad = 1) =>
  cantidad * ((duracion - segundoPico * rafagas) * normal + segundoPico * rafagas * pico)

// La caída comienza al inicio de una ráfaga aislada de 60 segundos.
function fallos(segundos, enPico) {
  const alta = enPico ? Math.min(segundos, segundoPico) : 0
  return Math.round(alta * pico + (segundos - alta) * normal)
}

const solicitudes = evento(1)
const presupuesto = limite(solicitudes)
// Importa la fracción de INTENTOS del partido afectada mientras dura la falla.
// Redondeamos hacia arriba las pérdidas estimadas. Otros fallos son disjuntos.
function impacto(segundos, fraccion, otros = 0, enPico = true) {
  assert.ok(fraccion >= 0 && fraccion <= 1)
  const perdidos = Math.ceil(fallos(segundos, enPico) * fraccion)
  const total = perdidos + otros
  return {
    perdidos, otros, total,
    disponibilidadPct: (100 * (1 - total / solicitudes)).toFixed(5),
    margen: presupuesto - total,
    cumpleEvento: total <= presupuesto
  }
}

// Una sola base afectada. El sesgo multiplica su participación media 1/N.
function minimoBases(segundos, sesgo = 1, otros = 0) {
  const carga = fallos(segundos, true)
  if (otros >= presupuesto) return Infinity
  if (carga <= presupuesto - otros) return 1
  return Math.ceil(carga * sesgo / (presupuesto - otros))
}

const filas = []
for (const [ventana, solicitudes] of [
  ['60 s de pico', segundoPico * pico],
  ['2 h constantes', evento(0)],
  ['2 h con 1 pico', evento(1)],
  ['2 h con 6 picos', evento(6)],
  ['30 eventos de 1 pico', evento(1, 30)],
  ['30 eventos de 6 picos', evento(6, 30)]
]) {
  filas.push({ventana, solicitudes, presupuesto: limite(solicitudes)})
}
console.table(filas)

// El SLO usa el volumen real del mes. Treinta partidos son un ejemplo.
function mes(intentos, errores) {
  const margen = limite(intentos) - errores
  return {
    intentos, errores, margen,
    disponibilidadPct: intentos ? (100 * (1 - errores / intentos)).toFixed(5) : null,
    cumpleMes: intentos ? margen >= 0 : null
  }
}
const mensual = evento(6, 30)
const incidente = fallos(35, true)
console.log('Mes de ejemplo con interrupciones de 35 s en picos distintos')
console.table([0, 1, 2].map(n => mes(mensual, n * incidente)))
assert.equal(mes(mensual, incidente).margen, 55200)
assert.equal(mes(mensual, incidente * 2).cumpleMes, false)
assert.equal(mes(mensual, incidente + 55200).cumpleMes, true)
assert.equal(mes(mensual, incidente + 55201).cumpleMes, false)
assert.equal(mes(0, 0).cumpleMes, null)
console.log('Sensibilidad por partido si el objetivo se aplicara a cada evento')

const escenarios = []
for (const segundos of [1, 1.22, 2, 10, 35, 60, 120]) {
  for (const enPico of [false, true]) {
    const errores = fallos(segundos, enPico)
    escenarios.push({
      segundos, enPico, errores,
      disponibilidadEventoPct: (100 * (1 - errores / evento(1))).toFixed(5),
      consumoPresupuesto30EventosPct: (100 * errores / limite(mensual)).toFixed(2)
    })
  }
}
console.table(escenarios)

const otros = presupuesto / 5
console.log('Una falla aislada en el pico, con distribución uniforme y con 25 % más tráfico que la media y 20 % del presupuesto ya gastado')
console.table([1, 5, 10, 15, 30, 35, 60].map(segundos => ({
  segundos,
  maxTraficoAfectadoPct: Math.min(100, 100 * presupuesto / fallos(segundos, true)).toFixed(3),
  basesUniformes: minimoBases(segundos),
  basesConSesgoYOtros: minimoBases(segundos, 1.25, otros)
})))
console.table([
  {caso: 'Un writer, 30 s', ...impacto(30, 1)},
  {caso: 'Un writer, 35 s', ...impacto(35, 1)},
  {caso: '1 de 32, 35 s', ...impacto(35, 1 / 32)},
  {caso: '1 de 32, 35 s, +25 %', ...impacto(35, 1.25 / 32)},
  {caso: '1 de 48, 35 s, +25 %, otros', ...impacto(35, 1.25 / 48, otros)},
  {caso: '16 de 48 en una zona, 35 s', ...impacto(35, 16 / 48)}
])

const tasaNecesaria = pausa => {
  const tiempo = 60 - 10 - pausa
  return tiempo > 0 ? Math.ceil(475000 / tiempo) : Infinity
}
console.log('Liquidaciones/s para el 95 % tras 10 s de preparación y 35 s de pausa', tasaNecesaria(35))
assert.equal(limite(720000), 360)
assert.equal(evento(1), 29280000)
assert.equal(limite(evento(1)), fallos(1.22, true))
assert.ok(fallos(1.221, true) > limite(evento(1)))
assert.equal(fallos(35, true), 420000)
assert.equal(fallos(120, true), 960000)
assert.equal(limite(mensual),475200)
assert.equal(tasaNecesaria(0), 9500)
assert.equal(tasaNecesaria(35), 31667)
assert.equal(tasaNecesaria(50), Infinity)
assert.equal(impacto(1.22, 1).margen, 0)
assert.equal(impacto(35, 1 / 32).margen, 1515)
assert.equal(impacto(35, 1.25 / 32).cumpleEvento, false)
assert.equal(impacto(35, 1.25 / 48, otros).cumpleEvento, true)
assert.equal(impacto(35, 16 / 48).perdidos, 140000)
assert.equal(impacto(35, 1, 0, false).perdidos, 140000)
assert.equal(minimoBases(30), 25)
assert.equal(minimoBases(35), 29)
assert.equal(minimoBases(35, 1.25, otros), 45)
for (const segundos of [1, 5, 10, 15, 30, 35, 60, 120]) {
  for (const [sesgo, previos] of [[1, 0], [1.25, otros]]) {
    const n = minimoBases(segundos, sesgo, previos)
    assert.ok(impacto(segundos, Math.min(1, sesgo / n), previos).cumpleEvento)
    if (n > 1) assert.ok(!impacto(segundos, Math.min(1, sesgo / (n - 1)), previos).cumpleEvento)
  }
}
