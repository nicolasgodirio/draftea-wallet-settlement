# 003 · Concurrencia por wallet y corte del mercado

**Decisión C1.** En PostgreSQL READ COMMITTED, persistir la intención de cierre, disputa o corrección antes de drenar. Usar una clave de [advisory lock transaccional](https://www.postgresql.org/docs/16/functions-admin.html#FUNCTIONS-ADVISORY-LOCKS) por mercado. Preferimos poder recuperar la pausa aunque cueste un commit adicional. El bloqueo de fila FOR SHARE permitió que nuevos lectores adelantaran al escritor bajo carga sostenida.

**Antes del pool.** PlaceBet admite una operación activa y una en espera por wallet y proceso. El exceso recibe un error técnico y conserva su intención. No hay exclusión entre réplicas. [Resultados y límites](../../specs/fargate/README.md).

**Operación monetaria.** Resolver la idempotencia. Para liquidar, validar antes la generación del rango bajo lock compartido, sin mantener el lock de asignación ni el de presupuesto. Para trabajo nuevo tomar wallet con FOR NO KEY UPDATE, permiso compartido del mercado y después la apuesta. Leer el mercado en otra sentencia, con snapshot fresco tras adquirir el permiso. Si hay generaciones pendientes, cerrar la aceptación y diferir la liquidación. Verificar vencimiento con clock_timestamp(), revisión y disputa. Confirmar fondos condicionados, asiento, apuesta, decisión y outbox juntos. Conservar el permiso hasta el commit.

**Transición recuperable.** El ingreso serializa comandos por mercado, guarda evidencia y generación y confirma sin pedir el advisory. El finalizador toma primero el exclusivo, después la fila del mercado y jamás una wallet. Así drena las autorizaciones previas. Publica solo la siguiente generación y su trabajo en un commit. Mientras queden pendientes, la pausa continúa. Las réplicas de Markets recorren pendientes y repiten tras fallo. Una disputa exige resolución oficial superior.

| Alternativa descartada | Motivo |
|---|---|
| FOR SHARE sobre la fila | Se mantuvo la espera hasta retirar el tráfico. |
| Prioridad con advisory sin intención | Menor exposición inicial, pero el aborto del escritor liberó la pausa. |
| Intención con 16 claves | Más coordinación. Una clave sostuvo unas 24.000 apuestas/s en la prueba local exploratoria. |
| Intención y drenaje por horizonte MVCC | Una transacción ajena al mercado demoró el drenaje. |

**Límites.** Desde la recepción hasta persistir la intención hay exposición sin cota garantizada. Medir tiempo, cantidad e importe por moneda. Acordar el instante vinculante y el riesgo aceptable con Draftea. [Pruebas y comparación](../../specs/c1/README.md). Revisar si se satura la clave o cambia el contrato.
