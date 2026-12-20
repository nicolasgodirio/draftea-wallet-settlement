# Arquitectura de wallet y liquidación

GetBalance y DispatchRanges corren en servicios Go separados en ECS Fargate. Las operaciones monetarias y los consumidores usan Lambdas independientes para reservar capacidad de aceptación y limitar trabajos en segundo plano. Comparten módulos Go y un writer PostgreSQL. Una apuesta aceptada compromete saldo y cuota en un solo commit. Ninguna llamada entre Lambdas interviene en esa decisión.

## Contexto

~~~mermaid
flowchart LR
    C[Cliente autenticado] -->|Apuestas, saldo y retiros| W[Wallet y liquidación]
    Q[Cuotas] -->|Garantías y suspensiones| W
    R[Resultados] -->|Revisiones por mercado| W
    W -->|Órdenes y consultas| P[Pagos]
    P -->|Confirmaciones| W
    W -->|Eventos| T[Notificaciones, bonos, riesgo y analítica]
    W -->|Eventos y diario verificable| A[Reportes regulatorios]
~~~

El proveedor fija el precio. Validamos localmente la garantía y la apertura del mercado. El proveedor de pagos confirma movimientos externos. Los consumidores reciben [hechos confirmados y versionados](data-and-events.md) y administran sus propios efectos.

## Contenedores y límites de consistencia

~~~mermaid
flowchart TB
    A[ALB] --> B[Lambda PlaceBet]
    A --> G[ECS Fargate GetBalance]
    A --> P[Lambdas de pagos]
    A --> R[Lambdas de mercados y resultados]
    B & P & R --> X[RDS Proxy]
    G --> C[(Redis Cluster Multi-AZ)]
    G -. Respaldo limitado .-> X
    X --> D[(RDS PostgreSQL Multi-AZ)]
    J[ECS Fargate DispatchRanges · 2 zonas] --> X
    J --> S[SQS Standard]
    S -->|12 a 15 lectores| W[Lambda de liquidación]
    W --> X
    D -->|WAL del outbox| K[Debezium y Kafka]
    D -->|Réplica de lectura| H[Exportación y conciliación]
    H --> F[(S3 Object Lock)]
    K --> V[Lambda ProjectBalance]
    V --> C
    K --> T[Equipos consumidores]
~~~

El diario y su proyección de saldo se actualizan juntos. Redis aplica snapshots por secuencia y la sesión conserva su versión mínima. La liquidación se recupera desde trabajos persistidos en PostgreSQL aunque Kafka esté atrasado. Preparamos las tareas y [dimensionamos Redis](../specs/redis-capacidad.md) antes del evento.

## Protección de operaciones

Cada adaptador autentica el origen y verifica permisos. El servidor deriva el usuario de la sesión y valida acceso a la wallet incluso al repetir una respuesta. Vincular la autorización de retiro a intención, destino, moneda e importe. Verificar cuotas, webhooks y resultados con los mecanismos acordados con cada proveedor. Aislar mensajes dudosos para conciliación.

Roles IAM por función y tarea, secretos rotados y cifrado en tránsito y en reposo. En SQL cada servicio ejecuta únicamente sus funciones autorizadas, sin escritura directa. Las excepciones requieren solicitante y aprobador distintos y un asiento compensatorio si corresponde. [Contrato y prueba de permisos](../specs/seguridad-e-idempotencia.md).

## Organización propuesta del monorepo

Un único `go.mod` bajo `src/`. Cada directorio de `cmd/` produce un ejecutable. El [plan de implementación](../specs/README.md) desglosa el árbol propuesto en tareas verificables. La [prueba incluida](../src/README.md) cubre el riesgo de concurrencia.

~~~text
src/
  go.mod
  cmd/
    placebet/  balanceapi/  projectbalance/
    marketupdate/  ingestresult/  dispatchranges/  settlerange/
    paymenthook/  withdraw/  sendwithdrawal/  reconcile/  archive/
  internal/
    money/  ledger/  market/
    betting/  settlement/  payments/  balance/
    events/
    adapters/
      alb/  http/  sqs/  kafka/  provider/  postgres/  redis/  s3/
    platform/
      config/  telemetry/
  migrations/
  contracts/events/
~~~

Cada `main` conecta el transporte, el caso de uso y sus dependencias. El adaptador de entrada autentica, interpreta el mensaje y traduce la respuesta. Los casos de uso definen interfaces pequeñas. Los adaptadores implementan esas interfaces. Los paquetes de negocio desconocen los tipos de AWS, pgx y Redis.

| Dueño | Qué comparte y qué conserva |
|---|---|
| `money` y `ledger` | Importes exactos y escala por moneda. Una rutina SQL común valida y contabiliza movimientos en el [libro de origen](../specs/segundo-pais.md). |
| `market` y `betting` | El primero define identidad y estado del mercado. El segundo decide los términos de una intención y valida la garantía de precio. |
| `settlement` | Revisión aplicable, retorno objetivo, corrección y faltante. Comparte ese cálculo entre liquidación inicial y correcciones. |
| `payments` | Una transición de retiro para respuesta, webhook y conciliación. El envío externo queda fuera de la transacción. |
| `balance` | Consulta por versión mínima y proyección monotónica. Puede leer saldo, carece de permisos para contabilizar. |
| `events` | Sobre y contratos versionados. Cada operación define qué hechos produce. CDC publica desde el outbox. |
| `archive` | Trabajo programado de exportación. Un verificador independiente concilia el archivo antes de retirar datos. [Reconstrucción y ajustes históricos](../specs/auditoria.md). |

## Patrones y alternativas

Usamos puertos y adaptadores en los límites externos, separación de comandos y consultas para el saldo, y outbox transaccional para la entrega al menos una vez. Cada comando monetario tiene una operación atómica específica en PostgreSQL. Exponer CRUD por tabla permitiría reservar y guardar la apuesta en commits distintos.

Go valida los datos de entrada antes de tomar una conexión. PostgreSQL comprueba las condiciones que pueden cambiar mientras la operación espera. Una [Unit of Work](https://martinfowler.com/eaaCatalog/unitOfWork.html) en Go tendría sentido si hubiera que coordinar varias escrituras en una misma transacción. Para PlaceBet alcanza una llamada a la función SQL. La clave única de intención impide repetir el efecto ante un reintento.

Descartamos una saga entre Lambdas para aceptar apuestas porque un débito compensado después del cierre no recupera la cuota. El diario reconstruye saldos sin exigir event sourcing para cada entidad. Un módulo Go por función agregaría versiones internas que coordinar. El módulo único obliga a recompilar a los consumidores de un cambio compartido y mantener compatibilidad entre despliegues. [Interfaces, pruebas y despliegue](../specs/organizacion-go.md).

## Alcance y límites elegidos

- Conservamos un writer regional y una transacción local. Postergamos múltiples escritores y operación activa en varias regiones por el costo de coordinar saldos y cierres. Aceptamos exposición a una caída regional. [Cuándo revisar](decisions/005-writer.md).
- El POST devuelve el saldo y la sesión exige su versión. Prescindimos de WebSockets y de lecturas linealizables entre dispositivos para evitar conexiones persistentes al cliente y presión sobre el writer.
- Entregamos eventos al menos una vez y ordenados lógicamente por entidad. Un orden global limitaría el paralelismo. Cada consumidor deduplica sus efectos. La conversión de monedas queda fuera porque cada operación pertenece a un libro.
- El brief excluye registro, KYC, frontend, cálculo de cuotas, integración interna del proveedor de pagos y sistemas consumidores. Definimos sus contratos, la validación en nuestros límites y la conciliación monetaria.

## Aceptación de una apuesta

~~~mermaid
sequenceDiagram
    participant C as Cliente
    participant B as PlaceBet
    participant D as PostgreSQL
    C->>B: Intención, importe y cotización
    B->>D: Decidir en una transacción
    D->>D: Verificar acceso, antigüedad y clave por usuario y operación
    alt Clave fuera de plazo o decisión registrada
        D-->>B: Decisión previa, conflicto o consulta histórica
    else Intención nueva
        D->>D: Wallet, advisory compartido y lectura fresca
        D->>D: Validar apertura, vigencia y disponible
        alt Aceptada
            D->>D: Reserva, diario, apuesta, decisión y outbox
        else Rechazo de negocio
            D->>D: Guardar decisión sin mover fondos
        end
        D-->>B: Resultado tras commit
    end
    B-->>C: Decisión y saldo confirmado si se aceptó
~~~

Durante siete días un reintento idéntico recupera el resultado aun si la cuota ya venció. Después se consulta el historial. Un commit incierto nunca habilita generar otra clave automáticamente. [Orden de bloqueo](decisions/003-concurrencia.md).

## Liquidación y correcciones

~~~mermaid
sequenceDiagram
    participant R as IngestResult
    participant D as PostgreSQL
    participant J as DispatchRanges en Fargate
    participant Q as SQS
    participant W as SettleRange
    R->>D: Registrar entrega y validar versión y plazo
    alt Duplicada o superada
        D-->>R: Registrar sin nuevo trabajo
    else Contradicción vigente
        D-->>R: Persistir intención y pausar nuevos efectos
        R->>D: Drenar y confirmar disputa
    else Requiere excepción
        D-->>R: Caso pendiente sin afectar saldos
    else Revisión admitida
    D-->>R: Confirmar intención durable
    R->>D: Drenar con exclusivo y publicar estado y trabajo
    J->>D: Reclamar pendientes y persistir rangos con vencimiento
    J->>Q: Priorizar rangos con apuestas abiertas
    Q->>W: Entregar rango, posiblemente repetido
    loop Por apuesta
        W->>D: Wallet, advisory compartido y revalidación de estado
        D->>D: Si procede, liquidar o ajustar por diferencia una vez
        D-->>W: Confirmada, omitida o pendiente registrada
    end
    W->>D: Guardar progreso y conciliar cobertura
    W-->>Q: Confirmar procesamiento
    end
~~~

Dos coordinadores en zonas distintas retoman [transiciones C1](decisions/003-concurrencia.md) y descubren pendientes cada segundo. Persisten rangos antes de enviarlos y recuperan concesiones vencidas. El worker confirma una transacción por apuesta. Una revisión superior completa sustituye a la anterior. En disputa, exigir resolución oficial. Medir [primeras liquidaciones y convergencia](../specs/revisiones.md) por separado. Una excepción aprobada usa el [mismo flujo](decisions/004-liquidacion.md).

## Fallo de un retiro tras el envío

~~~mermaid
sequenceDiagram
    participant A as Withdraw
    participant D as PostgreSQL
    participant S as SendWithdrawal
    participant P as Proveedor
    participant R as Reconcile
    A->>D: Confirmar intención, reserva y orden
    S->>D: Reclamar orden y confirmar SUBMITTING
    S->>P: Enviar referencia estable
    P--xS: Respuesta perdida
    S->>D: UNKNOWN, conservar reserva
    R->>P: Consultar la referencia original
    P-->>R: Pago confirmado
    R->>D: Aplicar observación y consumir reserva una vez
~~~

Una notificación concurrente ejecuta la misma transición. Si el proceso muere tras enviar, la recuperación trata la orden vencida en SUBMITTING como incierta. Liberar fondos exige evidencia de rechazo definitivo. [Contrato de pagos](decisions/008-pagos.md).
