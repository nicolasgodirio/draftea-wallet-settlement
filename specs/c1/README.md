# C1 · Evidencia de cierre, disputa y corrección

[Decisión](../../docs/decisions/003-concurrencia.md) · [Implementación](../../src/README.md) · [36 corridas](runs.csv) · [Verificador](report.cjs)

**Resultado local.** Se ofrecieron 687.420 operaciones por variante. Ninguna autorización del estado anterior leyó un snapshot que ya incluyera el commit de intención. Al terminar el drenaje, todos los efectos anteriores confirmados eran visibles. Las 18 interrupciones del escritor conservaron la decisión tras recuperación o reentrega. La muestra no establece una cota temporal ni de dinero.

## Protocolo

1. **T0, aviso.** El reloj del servicio empieza con la recepción válida. La prueba mide desde la entrada del aviso en SQL. No cubre red, autenticación ni espera de conexión. Una solicitud en SQS, un rango concedido o una espera por wallet todavía no son autorizaciones.
2. **T1, intención persistida.** El ingreso serializa únicamente a otros escritores de control sobre la fila del mercado. Resuelve duplicados y guarda solicitud, hora, contenido, resultado y generación. La diferencia entre generación solicitada y aplicada impide autorizar el estado anterior. Confirmar la recepción al proveedor después del commit. Reentregar con el mismo ID si se pierde el acuse. Un resultado superior válido sustituye al anterior. Evidencia contradictoria de la revisión vigente exige resolución oficial superior.
3. **T2, drenaje.** Cada lector monetario toma primero la wallet, luego el advisory compartido hasta el commit y relee el estado en una sentencia nueva en READ COMMITTED. Solo quedan habilitadas las decisiones tomadas antes de T1. Un finalizador separado pide el exclusivo sin sostener filas. Cuando lo obtiene, todos los permisos anteriores terminaron. No convertir locks, esperar proveedores en la transacción ni tomar wallets, apuestas o rangos desde el finalizador.
4. **T3, publicación.** Tras el exclusivo, bloquear la fila del mercado y verificar la generación. Publicar el estado y, si corresponde, un trabajo por mercado y revisión. No habilitar estados intermedios. Un finalizador repetido devuelve el resultado ya aplicado. Una generación futura espera su turno. La liquidación conserva el conjunto de cierre, la unicidad por apuesta y revisión y el ajuste diferencial.

Los coordinadores consultan el índice parcial de pendientes en cada pasada. La vista de trabajo activo excluye disputas, generaciones incompletas y revisiones anteriores. No mantener un cursor abierto durante el drenaje. Ante timeout, deadlock o commit incierto, reconciliar y repetir por ID y generación. Alertar por antigüedad y bloqueo prolongado. Nunca reabrir por timeout. En una caída del writer de base de datos exigir que el nuevo primario conserve la intención confirmada. Falta ensayar ese failover en AWS.

## Medición por etapa

PostgreSQL 16.16 local ARM64, fsync y synchronous_commit activos. Tres ejecuciones por escenario con orden alternado. Se usa la lógica de dinero de [proof.sql](../../src/proof.sql) en ambas rutas. El control reproduce la estrategia original de FOR SHARE y cambio exclusivo en una transacción. C1 usa una sola clave compartida y dos commits. El [generador](run.cjs) instrumenta la lectura dentro de un esquema desechable. No hay una segunda implementación de producción.

Un mercado y una wallet por cliente, sin contención entre wallets. Cierre con 64 conexiones a 12.200 apuestas/s. Disputa y corrección con 48 workers a 11.000 liquidaciones/s de v1. El aviso contiene v1 contradictoria o v2 perdedora. Hay además una sesión de control y una de observación. Tras 350 ms de calentamiento medimos un segundo previo y seguimos ofreciendo carga dos segundos tras el aviso programado. Cada operación tiene identidad nueva. El generador conserva el horario aunque una sesión se atrase. En las 36 corridas todas las sesiones siguieron iniciando operaciones al menos un segundo después del primer rechazo. En C1 hubo al menos 21.953 inicios posteriores a ese primer rechazo por corrida.

Se probó [commit_delay](https://www.postgresql.org/docs/16/runtime-config-wal.html#GUC-COMMIT-DELAY) de 0 y 2.000 µs con commit_siblings=0. Es una demora antes de vaciar el WAL, compartible entre commits. No representa una latencia fija por transacción ni una réplica de RDS. Se eligieron 2 ms para conservar la tasa solicitada con 48 y 64 sesiones.

Medianas independientes de tres corridas, en ms. El total se calcula por corrida y luego se toma la mediana, por lo que puede diferir de la suma de las columnas. En el control no existe T1 separado.

| Aviso | WAL | Original total | C1 T0→T1 | C1 T1→T2 | C1 T2→T3 | C1 total |
|---|---:|---:|---:|---:|---:|---:|
| Cierre | 0 | 0,534 | 1,034 | 0,095 | 0,374 | 1,567 |
| Disputa | 0 | 0,922 | 0,662 | 0,003 | 0,218 | 0,986 |
| Corrección | 0 | 1,398 | 0,865 | 0,003 | 0,327 | 1,217 |
| Cierre | 2 | 330,418 | 1,651 | 2,317 | 3,003 | 7,231 |
| Disputa | 2 | 414,652 | 2,922 | 2,454 | 2,925 | 8,146 |
| Corrección | 2 | 35,019 | 1,640 | 2,458 | 2,901 | 6,321 |

## Caudal y exposición

Cada par muestra **original → C1**. El caudal y los percentiles corresponden a operaciones exitosas completadas durante el segundo previo. P95 y p99 van desde el instante programado hasta regresar del commit, incluidos atrasos del generador. No miden el SLA HTTP ni los percentiles del cambio de estado.

| Aviso | WAL ms | Operaciones/s | p95 ms | p99 ms | Inicios nuevos exitosos tras T0 | Validaciones exitosas iniciadas tras T0 |
|---|---:|---:|---:|---:|---:|---:|
| Cierre | 0 | 12.203 → 12.197 | 1,80 → 1,80 | 2,21 → 1,99 | 2 → 10 | 6 → 11 |
| Disputa | 0 | 11.000 → 10.999 | 1,70 → 1,68 | 1,94 → 1,85 | 1 → 6 | 3 → 9 |
| Corrección | 0 | 10.997 → 10.998 | 1,71 → 1,71 | 1,88 → 1,90 | 3 → 10 | 9 → 12 |
| Cierre | 2 | 12.193 → 12.195 | 4,21 → 4,21 | 5,86 → 5,33 | 3.994 → 16 | 3.995 → 19 |
| Disputa | 2 | 11.007 → 10.989 | 3,89 → 3,94 | 4,36 → 5,22 | 4.519 → 36 | 4.523 → 38 |
| Corrección | 2 | 10.991 → 10.997 | 3,93 → 3,90 | 4,94 → 4,80 | 338 → 7 | 338 → 13 |

Sin demora extra, el primer commit puede ampliar la exposición inicial. Con demora, el control llegó a tardar 807,343 ms en una disputa. La espera de los lectores compatibles depende del solapamiento real. Los resultados no prueban una latencia máxima. El mayor conteo de validaciones nuevas exitosas de C1 en la muestra fue 39.

**Qué medir en producción.** Por mercado, aviso, revisión y moneda registrar hora del proveedor, ingreso autenticado, persistencia, drenaje y finalización. Distinguir inicio de solicitud, validación bajo permiso y commit. Separar las operaciones ya autorizadas en T0 de las admitidas entre T0 y T1. Sumar la responsabilidad máxima de pago de apuestas y los créditos positivos potencialmente retirables de liquidaciones, sin contar un efecto dos veces. Conciliar contra diario, importes recuperados y faltante. Alertar por cualquier autorización antigua que vea T1, efecto obsoleto tras T2 o transición estancada. Medir demora y distribución del importe expuesto sin prometer topes.

**A validar con Draftea.** Qué instante es vinculante, cuánto tiempo e importe se tolera por mercado y moneda, y cómo tratar una apuesta con cuota vigente si el aviso llega tarde. Una restricción de cero desde la recepción física requeriría otra autoridad de orden. Una disputa no bloquea por sí sola retiros de premios ya acreditados. Registrar ese riesgo y decidir por separado la política de retiro durante la pausa. La capacidad ante wallets calientes queda para la revisión de escalabilidad.

## Cómo auditar y repetir

El [SQL de carga](load.sql) registra el snapshot de la misma lectura que autoriza, el XID principal de cada operación y el snapshot inmediatamente después de obtener el exclusivo. Los [snapshots de PostgreSQL](https://www.postgresql.org/docs/16/functions-info.html#FUNCTIONS-PG-SNAPSHOT) permiten verificar visibilidad sin deducirla del orden de retorno de los procesos. Solo se usan XID de nivel superior.

- `new_ok` cuenta inicios exitosos tras T0. `checks_ok` cuenta verificaciones iniciadas tras T0, incluyendo solicitudes anteriores. `returned_after_notice` incluye commits en curso y retrasos del backend al devolver control.
- `old_visible` detecta autorizaciones antiguas cuyo snapshot ya ve el commit del aviso. `old_after_persist` verifica además el reloj al volver del primer commit, solo aplicable a C1. `old_after_drain` cuenta efectos exitosos ausentes del snapshot de T2. `old_after_finish` comprueba los inicios tras T3. Todos dieron cero.
- Cada corrida verifica estado final, trabajo habilitado, ausencia de pendientes, conteo de efectos, líneas y outbox, secuencias y reconstrucción de saldos por wallet. El verificador exige al menos 95 % del caudal solicitado como control interno del generador y continuidad de todas las sesiones después del primer rechazo.

Desde la raíz, para revisar los datos guardados basta Node y `node specs/c1/report.cjs`. Para repetir usar Go 1.25, Node con pg 8 y PostgreSQL 16 exclusivo, vacío y desechable. Configurar `WALLET_TEST_DSN` con permisos para crear esquemas, ajustar commit_delay y terminar las propias sesiones. Dejar libres al menos 66 conexiones. No correr otras pruebas en paralelo.

```bash
(cd src && go test -race -count=3 ./... && go vet ./... && go build ./...)
node specs/revisiones-pg.cjs
node specs/c1/run.cjs > /tmp/c1-nueva.csv
node specs/c1/report.cjs /tmp/c1-nueva.csv
```

El [ensayo de interrupciones](../revisiones-pg.cjs) termina solo el backend de prueba que emite la transición, antes y después del primer commit, durante la espera del exclusivo, después de drenar, antes del commit final y tras perder el acuse final. Repite para cierre, disputa y corrección. Únicamente antes de T1 se reentrega el aviso para poder continuar. En las demás etapas verifica pausa o estado final, recuperación desde pendientes, repetición de la solicitud y del finalizador, y ausencia de duplicados. También comprueba que una espera por la wallet no retenga el cierre.
