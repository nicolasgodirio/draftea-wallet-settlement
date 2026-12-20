# Arquitectura de wallet y liquidación

Un [monolito modular en Go](decisions/001-ejecucion-del-nucleo.md) en ECS Fargate comparte una imagen, contratos y migraciones. Cada tarea ejecuta un único perfil. Separamos nueve servicios por carga o permisos y programamos dos tareas de archivo. Una apuesta compromete cuota y saldo en una transacción local del writer.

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
    subgraph ECS["ECS Fargate · nueve servicios"]
      B[PlaceBet]
      G[GetBalance]
      R[Markets]
      W[Settlement]
      V[ProjectBalance]
      P[Withdraw]
      U[PaymentHook]
      S[SendWithdrawal]
      L[Reconcile]
    end
    A[ALB] --> B & G & R & P & U
    B & R & P & U & S & L --> X[RDS Proxy]
    W -->|Reclamar y aplicar| X
    G --> C[(Redis Cluster Multi-AZ)]
    G -. Respaldo limitado .-> X
    X --> D[(RDS PostgreSQL Multi-AZ)]
    S & L --> Z[Proveedor de pagos]
    Z -->|Webhook| A
    D -->|WAL del outbox| K[Debezium y Kafka]
    D -->|Réplica| H[Exportar en Fargate]
    H --> F[(S3 Object Lock)]
    F --> Y[Verificar en Fargate]
    D -->|Conciliar| Y
    K --> V
    V --> C
    K --> T[Equipos consumidores]

~~~

El diario y su proyección de saldo se actualizan juntos. Para el [respaldo de GET](decisions/007-lecturas-de-saldo.md), agrupar durante 6 ms por wallet, libro y moneda en cada proceso. Redis aplica snapshots por secuencia y la sesión conserva su versión mínima. La liquidación se recupera desde trabajos persistidos en PostgreSQL aunque Kafka esté atrasado. Preparamos las tareas y [dimensionamos Redis](../specs/redis-capacidad.md) antes del evento.

## Protección de operaciones

Cada adaptador autentica el origen y verifica permisos. El servidor deriva el usuario de la sesión y valida acceso a la wallet incluso al repetir una respuesta. Vincular la autorización de retiro a intención, destino, moneda e importe. Verificar cuotas, webhooks y resultados con los mecanismos acordados con cada proveedor. Aislar mensajes dudosos para conciliación.

Roles IAM por perfil de tarea, secretos rotados y cifrado en tránsito y en reposo. En SQL cada servicio ejecuta únicamente sus funciones autorizadas, sin escritura directa. Las excepciones requieren solicitante y aprobador distintos y un asiento compensatorio si corresponde. [Contrato y prueba de permisos](../specs/seguridad-e-idempotencia.md).

## Organización propuesta del monorepo

El objetivo es un módulo bajo `src/` y un binario `wallet`. La [prueba incluida](../src/README.md) cubre el núcleo de concurrencia. El [plan](../specs/README.md) describe lo que falta construir.

~~~text
src/
  go.mod
  cmd/wallet/
  internal/
    money/  ledger/  market/
    betting/  settlement/  payments/  balance/
    events/
    adapters/
      http/  kafka/  provider/  postgres/  redis/  s3/
    platform/
      config/  telemetry/
  migrations/
  contracts/events/
~~~

El único `main` selecciona el perfil y conecta el transporte, el caso de uso y sus dependencias. El adaptador de entrada autentica, interpreta el mensaje y traduce la respuesta. Los casos de uso definen interfaces pequeñas. Los adaptadores implementan esas interfaces. Los paquetes de negocio desconocen los tipos de AWS, pgx y Redis.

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

Descartamos una saga entre servicios para aceptar apuestas porque un débito compensado después del cierre no recupera la cuota. El diario reconstruye saldos sin exigir event sourcing para cada entidad. Un módulo Go por perfil agregaría versiones internas que coordinar. El módulo único obliga a recompilar a los consumidores de un cambio compartido y mantener compatibilidad entre despliegues. [Interfaces, pruebas y despliegue](../specs/organizacion-go.md).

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
    B->>B: Autorizar y tomar turno local de wallet antes del pool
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

Por tarea, permitir una operación activa y una en espera por wallet. El exceso devuelve 503 reintentable con la misma identidad. La espera consume vigencia y presupuesto de latencia. El turno local protege conexiones, mientras PostgreSQL serializa todas las réplicas.

Durante siete días un reintento idéntico recupera el resultado aun si la cuota ya venció. Después se consulta el historial. Un commit incierto nunca habilita generar otra clave automáticamente. [Orden de bloqueo](decisions/003-concurrencia.md).

## Liquidación y correcciones

~~~mermaid
sequenceDiagram
    participant R as Markets
    participant D as PostgreSQL
    participant W as Settlement
    R->>D: Autenticar, clasificar entrega y registrar evidencia
    alt Duplicada, superada o excepcional
        D-->>R: Decisión previa o caso pendiente
    else Cambio válido o contradicción
        D-->>R: Intención durable y pausa
        R->>D: Drenar y publicar por generación en otro commit
        alt Disputa
            D-->>R: Mantener pausa hasta resolución oficial
        else Revisión habilitada
            W->>D: Descubrir trabajo y persistir límites de rangos
            W->>D: Reclamar con cupo global y vencimiento
            D-->>W: Rango y generación de concesión
            loop Una transacción por apuesta
                W->>D: Validar concesión, wallet, permiso C1 y revisión
                D-->>W: Efecto único, repetición o pendiente
            end
            W->>D: Guardar progreso por generación y conciliar
        end
    end

~~~

Markets recupera las [transiciones C1](decisions/003-concurrencia.md) interrumpidas por generación. Settlement reparte un [cupo fijo global](../specs/control-writer.md). Descubre trabajos aunque el proceso de ingreso haya caído y reasigna rangos vencidos. Una revisión superior sustituye a la anterior. En disputa exigir resolución oficial. Medir [primeras liquidaciones y convergencia](../specs/revisiones.md) por separado. Una excepción aprobada usa el [mismo flujo](decisions/004-liquidacion.md).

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
