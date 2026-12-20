# Escalabilidad a diez veces la carga

El ensayo de filas de control corresponde al diseño anterior. La [decisión vigente](../docs/decisions/003-concurrencia.md) usa una única clave advisory por mercado.

**Hipótesis.** El salto sin preparación satura la capacidad de Fargate y Redis para GetBalance. Si se prepara la entrada para 10×, el writer es el principal riesgo de latencia de PlaceBet. En paralelo, una captura de eventos insuficiente puede atrasar Redis y reenviar consultas al mismo writer. El orden de las saturaciones depende de capacidades que aún hay que medir.

## Demanda

Multiplicamos apuestas y GET por diez. El cupo de Settlement sigue fijo en 12.000/s entre todos los mercados. La última fila muestra la demanda mínima para cumplir el primer plazo con diez cierres de 500.000 y 10 s sin avance. Requeriría capacidad adicional y un cambio de límite.

| Fase | Apuestas/s | GET/s | Liquidaciones/s | Sesiones medias | WAL MB/s | Eventos/s |
|---|---:|---:|---:|---:|---:|---:|
| Ráfaga actual con cierre | 12.000 | 240.000 | 12.000 | 156 | 68,3 | 48.000 |
| Sostenido 10× sin cierre | 40.000 | 800.000 | 0 | 200 | 123,5 | 80.000 |
| Ráfaga 10× sin cierre | 120.000 | 2.400.000 | 0 | 600 | 370,6 | 240.000 |
| Ráfaga 10× con cupo compartido | 120.000 | 2.400.000 | 12.000 | 696 | 401,8 | 264.000 |
| Demanda de diez cierres a tiempo | 120.000 | 2.400.000 | 95.000 | 1.360 | 617,7 | 430.000 |

Ejecutar `node specs/escala.cjs`. Estimamos 5 y 8 ms de posesión de conexión, dos eventos por operación y los [bytes de WAL de la muestra](outbox.md). Si las latencias se duplican, 696 sesiones pasan a 1.392. Se excluyen pagos, reintentos y concesiones. El cupo compartido [incumple ambos plazos con diez cierres](control-writer.md). Una ráfaga no multiplica por diez el histórico diario.

## Qué medir y qué cambiar primero

### 1. Entrada y consultas

Con 1.000 GET/s seguros por tarea, tres zonas y capacidad para perder una, preparar 3.600 tareas para 2.400.000 GET/s. A 25 ms de media hay 60.000 consultas en curso. Revisar las [cuotas de ECS](https://docs.aws.amazon.com/general/latest/gr/ecs-service.html), IP y [destinos por ALB y grupo](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-limits.html). Repartir entre servicios y balanceadores si hace falta. Escalar antes del partido y probar la pérdida de una zona. Conservar el límite agregado de respaldo al writer al aumentar tareas.

Para PlaceBet a 120.000/s se proyectan 360 tareas con reserva de una zona a 500/s por tarea. A 150 ms medios habría 18.000 solicitudes en curso. Verificar cuotas, ALB, IP y presión de los pools antes de multiplicar procesos. El escalado horizontal de Fargate no multiplica la capacidad del writer.

### 2. Redis y presión sobre el writer

Con la [misma hipótesis de 40.000 GET/s por nodo bajo prueba](redis-capacidad.md) y factor 1,5, la lectura sola sugiere 90 shards. Verificar scripts, cuotas y conexiones. Evitar que cada tarea abra pools a todos los nodos. Medir por nodo latencia, [CPU del motor](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/CacheMetrics.Redis.html), red, conexiones, expulsiones y distribución de claves. Medir en la aplicación qué porcentaje satisface versión y frescura. Si solo un nodo se satura, revisar claves calientes y reparto por wallet antes de ampliar el clúster. Si todos llegan al límite, añadir shards de caché y ensayar rebalanceo fuera del evento. Evitar GET redundantes tras apostar.

Si Redis no puede servir el 1 % de las consultas, llegarían hasta 24.000 consultas/s al writer. Al 5 %, 120.000. Agrupar por wallet y exigir un presupuesto global de respaldo medido con escrituras concurrentes. Por ejemplo, si admite 2.400/s, sin agrupación se requiere 99,9 % de aciertos útiles para servir todo el pico. Si se agota, devolver 503 con reintento diferido y conservar el saldo confirmado en sesión. Nunca autorizar con Redis.

### 3. PostgreSQL y liquidación

Desglosar la traza de PlaceBet en espera de conexión, wallet, mercado, sentencias y commit. Cruzar con [espera y límite de RDS Proxy](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy.monitoring.html), CPU, I/O, WAL, retraso de réplicas y transacciones/s confirmadas.

- Si crece la espera de pool con recursos libres, revisar sesiones fijadas y duración de transacciones. Si al subir conexiones cae la tasa confirmada, volver al último nivel estable.
- Medir la protección local de una operación activa y una en espera por wallet. Con más tareas, una clave caliente todavía puede ocupar una conexión por réplica. Separar fallos por clave y del resto. La autorización sigue en PostgreSQL.
- Si domina el commit o WAL aun con claves uniformes, reducir índices y escrituras accesorias, probar más capacidad de almacenamiento y CPU y comparar Aurora. Si persiste la saturación por escrituras independientes, evaluar [grupos de wallets](resiliencia.md) con dueño único, cierre coordinado y CDC por origen. No repartir por mercado una wallet que puede apostar en varios a la vez.
- Limitar workers por conexiones y operaciones en vuelo. Calcular cada segundo la tasa pendiente hasta 60 y 300 s por mercado. Tras 10 s sin progreso, diez mercados requieren 95.000/s agregadas para el primer plazo. Si excede la capacidad segura, avisar y preservar los trabajos pendientes sin comprometer la reserva de aceptación.

### 4. CDC, Kafka y proyección

El [conector PostgreSQL de Debezium](https://debezium.io/documentation/reference/3.8/connectors/postgresql.html) usa una tarea por conector. Comparar eventos confirmados, publicados y aplicados, edad del más antiguo, WAL retenido y espacio libre. Si crece el desfase del slot con Kafka sano, probar lotes y recursos del conector. Si crece la latencia de confirmación del broker, revisar bytes/s, réplicas y particiones calientes. Si solo se atrasa la proyección, escalar consumidores hasta el paralelismo de las particiones. Conservar orden por clave incluso durante migraciones.

Ejemplo estimado con una capacidad de 200.000 eventos/s. Los 120.000 intentos aceptados/s ya generan 240.000 eventos/s antes de liquidar. En un minuto, un cierre agrega un millón y el atraso llega a 3,4 millones. Con diez mercados compartiendo cupo, tras 10 s iniciales se completan 600.000 apuestas hasta el segundo 60. El atraso llega a 3,6 millones. A 40.000 apuestas/s posteriores, el drenaje llevaría unos 29 s para un mercado y 38 s para diez, porque sigue entrando trabajo de liquidación. Ponerse al día con Kafka no cierra las apuestas pendientes.

Escalar brokers o consumidores no paraleliza la captura de un slot. Si una tarea no alcanza, probar el publicador por segmentos de outbox con deduplicación y orden por entidad. Adoptarlo exige validar la carga adicional al writer y un cambio de publicador sin huecos. Con fuentes de datos separadas, asignar captura por origen y conservar la propiedad de cada wallet. Una pausa de diez minutos a 401,8 MB/s sostenidos retendría unos 241 GB de WAL. Es una prueba de estrés, no la duración prevista del pico. [Recuperación del slot](outbox.md).

## Ensayo local de concurrencia en un mercado

Ejecutar `node mercado-concurrente.cjs` con pg 8, PostgreSQL 16, wal_level=logical y WALLET_TEST_DSN de una base desechable exclusiva. El [ensayo](mercado-concurrente.cjs) genera un esquema aislado y lo deja para inspección. Usa 25.000 wallets, una llamada SQL por sesión con un commit interno por apuesta, 2.400 operaciones de calentamiento y 15 corridas de 24.000 apuestas. Alterna el orden de las configuraciones. Se mide la sentencia que adquiere el bloqueo, incluida su ejecución, y el intervalo desde el inicio de la operación interna hasta después del commit.

Medianas de tres corridas por configuración en PostgreSQL 16.16 local con commit síncrono. Cada p99 de la tabla es la mediana de los tres p99 respectivos. [Resultados individuales](mercado-concurrente.csv).

| Sesiones | Filas de control | Apuestas/s | p99 control en ms | p99 operación interna en ms |
|---:|---:|---:|---:|---:|
| 8 | 1 | 30.980 | 0,068 | 0,639 |
| 32 | 1 | 40.707 | 2,794 | 5,589 |
| 32 | 16 | 44.765 | 1,512 | 4,626 |
| 64 | 1 | 36.381 | 14,462 | 22,130 |
| 64 | 16 | 38.182 | 8,286 | 23,091 |

Se conciliaron 362.400 apuestas, 362.400 asientos, 724.800 eventos y 3.624.000.000 de centavos reservados. Se verificó conservación del saldo por wallet. La primera ejecución incompleta detectó un desbordamiento del generador de IDs de prueba. Se usó bigint en ese cálculo y se repitió el ensayo completo en un esquema nuevo.

Con la estrategia previa, pasar de 32 a 64 sesiones redujo el rendimiento un 10,6 %. La prueba no mide C1, la red, las réplicas ni la lectura de WAL. No permite dimensionar RDS.

## Cómo identificar el primer límite en AWS

1. Repetir la [prueba de tasa fija](latencia.md) a 1×, 2×, 4×, 6×, 8× y 10× con al menos tres corridas por nivel. Escalar tanto la fase sostenida como el salto de 60 s. Comprobar primero la tasa ofrecida por el generador y preparar los recursos declarados. Comparar la configuración original con la preescalada. Registrar el primer componente cuya salida deja de acompañar la entrada.
2. Aislar lecturas con caché caliente, aceptación sola, mezcla sin cierre y mezcla con uno y diez cierres. Repetir con wallets concentradas, 1 % y 5 % de lecturas sin versión suficiente y pausa del publicador. Observar por segundo en la aplicación y contrastar después con métricas de infraestructura. Probar un cambio por vez entre el último nivel sano y el primero degradado.
3. Exigir p99 de aceptación inferior a 400 ms, registrar pérdidas contra el presupuesto mensual y verificar por mercado 475.000 en 60 s y 500.000 en 300 s. Informar GET rechazados aunque la aceptación siga sana. Verificar conciliación del diario, reintentos sin doble efecto y atraso drenado antes de la próxima ráfaga. Ante incumplimiento, conservar trazas y medir de nuevo después del cambio. Quedan pendientes estas mediciones en AWS.
