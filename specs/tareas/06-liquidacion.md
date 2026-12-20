# 06 · Liquidación recuperable y correcciones

Depende de 03, 05

## Objetivo

Implementá SettleRange para resultados ganadores, perdedores, anulados y corregidos. Usá el [ADR de liquidación](../../docs/decisions/004-liquidacion.md), la [contabilidad de pagos](../pagos.md) y el [contrato del coordinador](05-despacho.md).

## Entrega

- Agregá `src/cmd/settlerange`, cálculo de retorno y migraciones de aplicación por apuesta y revisión, faltante y pendientes. Cargá el rango desde PostgreSQL. Revalidá generación, revisión admitida y ausencia de disputa en una lectura fresca bajo el advisory compartido hasta el commit. Ante transición, diferí la apuesta. Mantené como máximo una transacción en vuelo por worker. Ante [pausa por presión](../control-writer.md) conservá el resto como pendiente duradero antes del acuse. Si el writer está inaccesible permití la reentrega.
- Una transacción breve por apuesta. Tomá wallet, advisory compartido y apuesta en ese orden. Si la wallet está ocupada, registrá un pendiente duradero antes de avanzar y reintentá con espera acotada. No des por terminado el mercado hasta conciliar su cobertura, incluidos pendientes.
- Consumí la reserva inicial una vez. Ante corrección aplicá solo la diferencia contra la última revisión de cada apuesta. Revertí hasta el disponible y separá faltante. Un aumento cancela primero el faltante de esa apuesta. Respetá asignaciones de retiro autorizadas. Emití evento de apuesta para una revisión sin movimiento sin avanzar la secuencia monetaria.
- Persistí progreso y cobertura antes de confirmar en SQS. Fijá la primera liquidación completa del mercado una sola vez. Distinguí revisiones superadas. Exponé [cobertura inicial, vigente y convergencia](../revisiones.md) y antigüedad de pendientes.

## Aceptación

- [ ] Con apuesta de 100 MXN a 2,00, v1 ganadora y retiro confirmado de 150, v2 perdedora deja cero disponibles y 150 de faltante. V3 ganadora cancela el faltante y acredita 50. Repetir cualquiera mantiene el mismo resultado.
- [ ] Anulación inicial devuelve el importe exacto. Pérdida consume la reserva. Una corrección que llega a mitad de v1 respeta las apuestas aún sin liquidación inicial y las ya pagadas.
- [ ] Tras 250.000 commits de 500.000, interrumpí el consumidor y repetí rangos. Al terminar hay cobertura completa y cero efectos dobles. Un pendiente ocupado reaparece y se liquida.
- [ ] Si v3 es la primera aplicación emití `bet.settled`. Si reemplaza v1, emití `bet.corrected` contra v1. Tras el commit de disputa no se aplica ningún nuevo efecto de la versión bloqueada.

## Prueba

Repetí las carreras de [PostgreSQL](../revisiones-pg.cjs) contra las funciones nuevas. Usá `node specs/pagos.cjs` como referencia. Ejecutá casos pequeños deterministas y una prueba de recuperación de volumen independiente. Compará diario, reservas, faltantes, eventos y apuestas distintas. Documentá la duración y el entorno de cada corrida.
