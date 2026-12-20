# Implementación del monorepo en Go

## Primer cambio

Implementar primero el camino de PlaceBet en el [árbol propuesto](../docs/architecture.md). Conservar la prueba de concurrencia como prueba independiente. Crear los demás paquetes cuando exista un consumidor. Usar un solo módulo bajo `src/` y un paquete `main` en `cmd/wallet` según la [organización de proyectos Go](https://go.dev/doc/modules/layout). Para este equipo alcanza una versión de pgx, una configuración de pruebas y un historial de migraciones.

### Dependencias permitidas

- El perfil PlaceBet construye el cliente PostgreSQL, verificador local de cuotas, caso de uso y adaptador HTTP. Antes del pool, limitar por wallet a una operación activa y una en espera por proceso. Retirar esperas canceladas y liberar turnos en toda salida. Reutilizar el pool entre solicitudes. Mantener identidad, plazos y transacción en el ámbito de la solicitud.
- `adapters/http/placebet` depende de `betting`. Autenticar y derivar el usuario de la sesión. Traducir el DTO a un comando, exigir clave de intención y mapear decisiones a respuestas. El adaptador desconoce las tablas.
- `betting` depende de los tipos de `money`, `market` y `ledger`. Define el contrato que necesita para decidir. El adaptador `adapters/postgres/placement` lo implementa. Separar los adaptadores por operación evita importar accidentalmente infraestructura desde el dominio.
- `money` representa unidades menores con enteros, controla desbordamientos y rechaza mezclas de moneda. `ledger` depende de `money`. Ambos desconocen los transportes, los proveedores y los casos de uso. Las reglas de retorno, redondeo y corrección de una apuesta pertenecen a `settlement`.

## Qué se comparte

| Recurso | Consumidores y límite |
|---|---|
| Importe, moneda y snapshot de saldo | Apuestas, pagos, liquidación y consulta. Los DTO de ALB, Kafka y proveedor se convierten en el borde. |
| Contabilización SQL | Solo las rutinas monetarias autorizadas invocan la rutina interna de asiento. Valida contrapartidas, moneda y disponibilidad, actualiza reservas y secuencia, persiste líneas y genera `balance.changed` en la transacción del llamador. Sin permisos de modificación directa desde los servicios. |
| Intenciones de usuario | PlaceBet y Withdraw comparten la mecánica de reclamar y comparar términos. Cada operación define sus términos. Los depósitos deduplican por pago externo. Una liquidación se identifica por apuesta y revisión. |
| Observaciones de pago | PaymentHook, SendWithdrawal y Reconcile llaman a `payments.ApplyObservation`. Solo la primera transición válida resuelve la reserva. Cada origen verifica su evidencia. |
| Redis | ProjectBalance y la recarga de GetBalance usan la misma escritura condicional por secuencia. GetBalance decide si se satisface el mínimo de sesión. |
| Infraestructura | Compartir constructores de pools, configuración y trazas. Cada perfil elige dependencias, rol, presupuesto de conexiones y timeouts. Los reintentos de un GET, una apuesta y un retiro tienen efectos distintos. |

## Frontera de la transacción

Puerto propuesto en `internal/betting`. Los tipos del comando y de la decisión pertenecen a ese paquete.

~~~go
type PlacementStore interface {
    Decide(ctx context.Context, cmd Command) (Decision, error)
}
~~~

El caso de uso solicita una sola decisión atómica. El adaptador pgx ejecuta una función SQL de aceptación en READ COMMITTED y devuelve éxito solo tras confirmar la transacción. Las rutinas de asiento y outbox participan de esa misma transacción. Evitar exponer métodos independientes para leer disponible, debitar, guardar apuesta y publicar. La [prueba SQL](../src/proof.sql) ilustra el orden de bloqueo para un caso reducido.

1. Go normaliza los términos y verifica localmente la autenticidad de la garantía. Separar autenticidad de vigencia. Si la verificación ya no está disponible, permitir solo consultar una decisión previa del mismo usuario con términos idénticos. Una intención nueva exige una garantía verificada. No llamar a un proveedor dentro de la transacción.
2. PostgreSQL aplica el [contrato de admisión y reintentos](seguridad-e-idempotencia.md), reclama solo claves recientes y resuelve repeticiones antes de decidir una apuesta nueva. Compara todos los términos originales. Para una nueva, toma wallet y advisory compartido, relee el mercado según [C1](../docs/decisions/003-concurrencia.md) y comprueba estado y vencimiento con el reloj posterior a la espera y aplica la reserva condicionada al disponible.
3. La aceptación registra apuesta, respuesta y `bet.placed` junto con el movimiento. Ambos eventos tienen un `operation_id` común e IDs distintos. Un rechazo de negocio se confirma como `Decision` sin movimiento. Devolverlo como error técnico provocaría rollback y perdería la decisión idempotente.
4. Ante resultado incierto del commit, informar la incertidumbre y resolver con la misma clave en el writer. El handler nunca genera otra intención. Registrar por separado el intento técnico para observabilidad.

El costo de centralizar los invariantes de escritura en SQL es el acoplamiento a PostgreSQL. Probar las migraciones y las carreras con PostgreSQL real. Dejar en Go la interpretación del proveedor, el cálculo de retorno, la política de revisión y la coordinación de trabajos. Una revisión calculada fuera de la transacción debe confirmar bajo bloqueo que sigue vigente y que su base sigue siendo la última aplicada. Recalcular si cambió.

### Cuándo usar Unit of Work

Para validar formato, importe positivo, identidad y autenticidad del comprobante alcanza una función Go sin transacción. Una lectura previa del saldo puede quedar obsoleta incluso dentro de [READ COMMITTED](https://www.postgresql.org/docs/16/transaction-iso.html). Evitar el viaje adicional al writer. El saldo disponible, la elegibilidad del mercado y la vigencia pertenecen a la decisión bajo bloqueo.

Una llamada a `SELECT place_bet(...)` ya se ejecuta dentro de una [transacción PostgreSQL](https://www.postgresql.org/docs/16/tutorial-transactions.html). Si otro caso necesita coordinar varias operaciones locales, por ejemplo registrar diferencias de conciliación y avanzar el cursor de una página, Go puede abrir una sola transacción pgx y entregar a ambas operaciones adaptadores ligados a esa misma conexión y transacción. Solo quien abrió la transacción confirma o revierte. La descarga del extracto debe terminar antes de abrirla.

Atomicidad e idempotencia resuelven fallos distintos. Una transacción revierte cambios parciales. Una clave única por usuario, operación e intención permite reconocer otra ejecución de la misma solicitud incluso después de un commit exitoso. Dos claves distintas pueden representar dos apuestas válidas con términos idénticos. El cliente debe conservar la clave original durante los reintentos.

## Construcción y compatibilidad

1. Un solo punto de entrada selecciona el perfil al iniciar. Fallar ante perfil ausente, desconocido o incompatible con el rol. Inyectar solo sus clientes y secretos. Aislar la recuperación C1 en Markets y el reclamo en Settlement. [Distribución entre seis ingenieros](operacion-equipo.md).
2. En CI ejecutar pruebas de paquetes, PostgreSQL desechable, `go vet ./...` y `go build ./cmd/wallet` en el módulo propuesto. Verificar con `go list -deps` que el dominio no importe adaptadores. Probar que PlaceBet arranca sin Redis, Kafka ni secretos de pagos. Compartir binario implica que su grafo completo puede incluir esas librerías.
3. Aplicar una migración compatible una vez. Probar ambos binarios sobre el esquema ampliado. Promover la misma imagen por perfil, con canario, métricas y reversión por revisión de tarea. Retirar columnas antiguas solo tras drenar reintentos.
4. Al terminar, dejar de admitir solicitudes y reclamar trabajo. Drenar con plazo, devolver conexiones, confirmar progreso por generación y permitir reasignar concesiones vencidas. No confirmar offsets antes de aplicar o persistir el pendiente. Ensayar pérdida abrupta del proceso.

## Comprobaciones antes de aceptar

- Una carrera entre una apuesta y un retiro de 80 MXN cada uno sobre 100 MXN deja una sola reserva y 20 disponibles. Simular fallo antes del commit y pérdida de respuesta después del commit.
- Una liquidación repetida y una corrección posterior a un retiro dejan un único efecto por revisión. Verificar el faltante y reconstruir saldos desde el diario.
- Webhook y conciliador compiten por el mismo retiro. Debe existir un solo asiento terminal. Un timeout posterior conserva el estado confirmado.
- GetBalance nunca devuelve una versión inferior a la observada por la sesión. La consulta preserva esa garantía durante una promoción de Redis.
