# 02 · Aceptación, cuotas y reintentos

Depende de 01

## Objetivo

Implementá PlaceBet y la actualización de mercado, incluida la carrera con cierre y vencimiento. Seguí el [orden de bloqueo](../../docs/decisions/003-concurrencia.md), el [contrato de claves](../seguridad-e-idempotencia.md) y el [ensayo existente](../../src/README.md).

## Entrega

- Agregá los perfiles PlaceBet y Markets de `cmd/wallet`, contratos HTTP, adaptadores Go y migraciones de mercado, apuesta e intención bajo `src/`. Usá un verificador local de garantías con proveedor de prueba. Conservá identidad, cuota exacta, regla, vencimiento e instante de decisión.
- Autorizá al usuario. Antes de pedir conexión, admití por wallet y proceso una solicitud activa y una en espera con plazo. Al excederlo devolvé 503 reintentable sin afectar fondos. El turno no sustituye la idempotencia ni los locks SQL. Resolvé la clave UUIDv7 en el writer, compará todos los términos originales y recuperá el mismo resultado ante commit incierto. Para una nueva decisión tomá wallet y advisory compartido, releé el mercado en otra sentencia, verificá que no haya transiciones pendientes y evaluá suspensión, frescura y tiempo real tras las esperas.
- Confirmá reserva, decisión, apuesta, asiento, `bet.placed` y `balance.changed` con el mismo ID de operación. Devolvé el saldo y la secuencia del commit. Un rechazo registrado no mueve dinero.

## Aceptación

- [ ] Probá en paralelo saturación, cancelación del segundo turno y una tercera petición. Otras wallets conservan acceso al pool. Contá los rechazos técnicos en el SLO y probá reintentos con la misma identidad entre réplicas.

- [ ] Dos apuestas distintas de 80 MXN sobre 100, realmente solapadas, producen una aceptación y un rechazo. Una clave concurrente repetida devuelve el mismo ID. Si el primero revierte, una ejecución puede confirmar.
- [ ] Un cierre o vencimiento durante la espera impide una nueva aceptación. Repetir después una decisión ya confirmada la recupera aunque haya vencido la cuota. Selección, importe o libro cambiados dan conflicto.
- [ ] Tras retirar una partición de decisiones vencidas, 100 reenvíos no producen otra reserva. Una wallet ajena no expone el resultado previo. Redis y Kafka desconectados permiten confirmar el outbox local.

## Prueba

Extendé las carreras de [Go](../../src/proof_test.go) contra las funciones nuevas, sin alterar la prueba de referencia. Reproducí los límites del [ensayo de reintentos](../reintento-tardio.sql) sobre el contrato real. Conciliá cada intención, asiento y par de eventos.
