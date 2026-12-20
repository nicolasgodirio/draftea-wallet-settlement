# 003 · Concurrencia por wallet y corte del mercado

**Propuesta.** En PostgreSQL usar READ COMMITTED, una fila por wallet y moneda y transacciones breves. La aceptación debe comprobar en el mismo orden fondos, vigencia y cierre aunque haya esperado a otro escritor.

| Estrategia | Dónde alcanza | Límite |
|---|---|---|
| UPDATE condicionado por saldo | Débito simple sobre una fila. PostgreSQL vuelve a evaluar el filtro tras esperar un cambio confirmado. | Falta coordinar el cierre del mercado y fijar cuándo se toma la decisión. |
| Bloqueo explícito de la wallet y UPDATE condicionado | Permite verificar condiciones después de la espera y producir una sola decisión auditable. | Las operaciones sobre una misma wallet esperan turno. |
| Versión optimista y reintento | Poca contención, trabajo barato de repetir. | Las colisiones amplifican la carga y pueden consumir la vigencia de la cuota. |
| SERIALIZABLE con reintento completo | Invariantes entre conjuntos de filas sin un punto de coordinación natural. | Más abortos posibles. Requiere reintentos acotados y conserva la necesidad de idempotencia. |

**Orden elegido.** Reclamar la clave de intención. Bloquear la wallet con FOR NO KEY UPDATE y luego el mercado con FOR SHARE. Las aceptaciones comparten ese segundo bloqueo. El cierre actualiza el estado y confirma el trabajo pendiente en una transacción que jamás toma wallets. Así, esperar fondos no retiene el cierre. Usar clock_timestamp() tras ambas esperas para validar vigencia. Confirmar saldo, asiento, apuesta, decisión y outbox juntos.

**Costo y revisión.** El bloqueo compartido de una fila popular puede generar contención incluso entre lectores compatibles. Medir esperas y tiempo del cierre. Si domina, dividir la barrera de aceptación en filas por mercado y segmento de wallet. Cada apuesta toma una, y el cierre toma todas en orden en una transacción. Mantener una barrera única hasta medir ese problema.

**Evidencia.** La [prueba de concurrencia](../../src/README.md) verifica las carreras básicas con sesiones reales. Quedan por medir el p99 con alta concentración por mercado y las interferencias de liquidación.

PostgreSQL documenta el [aislamiento](https://www.postgresql.org/docs/16/transaction-iso.html), los [bloqueos](https://www.postgresql.org/docs/16/explicit-locking.html) y las [funciones de tiempo](https://www.postgresql.org/docs/16/functions-datetime.html).
