# Proteger PlaceBet durante un cierre

**Propuesta de ensayo.** Dimensionar por el tiempo de ocupación de PostgreSQL. Limitar a la vez la tasa de rangos y el trabajo en vuelo. Compartir el writer implica que el p99 puede aumentar aun con conexiones disponibles. La aceptación exige p99 servidor < 400 ms, disponibilidad mensual en vivo de 99,95 % y seguimiento de la diferencia respecto de una corrida sin liquidación.

La prueba de interferencia precede al [cambio de admisión C1](c1/README.md). Las cifras siguientes describen el perfil base de 10.000/s. Para el [ensayo a 12.000 y 13.000/s](tasas.md) cambian el techo de despacho y el presupuesto de sesiones. Se conservan las mismas reglas de protección.

## Sesiones necesarias

Para cada carga usar tasa de intentos que llegan al writer × tiempo medio con sesión de base ocupada, desde la asignación hasta la liberación, incluidos locks y commit. Contar abortos, rechazos y reintentos en la medición real. Separar la espera previa en la aplicación y en el proxy. Las medias de la tabla son supuestos.

| Carga | Por segundo | Tiempo medio | Ocupación media | Ensayo con 30 % adicional |
|---|---:|---:|---:|---:|
| PlaceBet | 12.000 | 5 ms | 60 | 78 |
| Liquidación | 10.000 | 8 ms | 80 | 104 |
| Respaldo de saldo, techo global | 2.400 | 2 ms | 4,8 | 7 |
| Subtotal | | | 144,8 | 189 |

Redondear cada fila hacia arriba. Con 360 tareas a seis recargas/s el [techo operativo](redis-capacidad.md#procedimiento-de-failover) baja a 2.160/s y el subtotal a 188. CDC evita sumar los 440 lotes/s de confirmación del modelo de polling. Añadir pagos, Markets, concesiones, pendientes, mantenimiento y administración según medición. Reservar espacio fuera del proxy para conexiones directas, incluida replicación. **189 es un subtotal para diseñar el ensayo.** No fijar `max_connections` ni el límite del proxy con ese número.

- Duplicar las medias a 10 y 16 ms lleva la demanda calculada a 371 con respaldo. Esa cifra describe una demanda insatisfecha. A 16 ms por transacción, 150 workers en serie solo pueden completar 9.375/s aun sin overhead. Aumentar conexiones por sí solo no recupera el primer minuto.
- Como ensayo de máximos de conexiones cliente, 36 tareas de aceptación × 5, 24 de liquidación × 10 y 360 de lectura × 1 de respaldo suman 780, sin pagos, control ni despliegues. Abrir respaldo bajo demanda. El proxy multiplexa según uso y fijación. El cupo global de 150 rangos limita actividad, pero no cierra sesiones ociosas.
- Los presupuestos por carga son objetivos de ocupación, sin reserva física garantizada por el proxy compartido. Mantener roles separados. Acotar desde el origen las recargas y los trabajos secundarios. Ensayar el peor caso con 150 workers activos aunque se esperen 80 sesiones de liquidación ocupadas en promedio. Si 150 comprometen la aceptación, bajar el techo de rangos activos y medir de nuevo.
- Barrer límites con la base envejecida y observar la primera degradación de PlaceBet o de commits útiles. Comparar conexiones físicas, prestadas, fijadas y `MaxDatabaseConnectionsAllowed`. Para configurar el proxy, [AWS recomienda al menos 30 % sobre el máximo reciente observado](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy-connections.html). Distinguir esa comprobación del margen ilustrativo aplicado aquí a medias. Investigar [sesiones fijadas](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy-pinning.html) y esperas antes de subir límites. Si falta aislamiento aun con cuotas, evaluar un proxy dedicado para operaciones secundarias con límite propio. CPU, disco y WAL continuarían compartidos.

## Despacho sin ráfagas

Settlement comparte un cupo por flota. Cada réplica pide hasta sus slots libres. Usar el reloj del writer, con diez concesiones por 100 ms en la referencia y doce en el objetivo de ensayo. Una ventana fija permite ráfagas entre dos intervalos. Medir la concentración subsegundo y escalonar inicios. Respetar un máximo de 150 rangos vigentes entre todos los mercados, incluso durante despliegues.

1. Descubrir trabajo activo y materializar páginas con límites persistidos. Usar la revisión y el conjunto de cierre. Priorizar iniciales y acotar la espera de pendientes.
2. Tomar presupuesto y después rangos elegibles con SKIP LOCKED en una sola transacción breve. Contabilizar también las reasignaciones. Confirmar generación y vencimiento, liberar locks y conexión. Nunca conceder por un sondeo vacío.
3. Por apuesta validar el token sin tomar el presupuesto, luego wallet, permiso C1 y apuesta. Releer estado. Una concesión no autoriza dinero. En pausa guardar los restantes antes de liberar el rango. La reasignación debe esperar a los efectos ya protegidos y rechazar tokens viejos.
4. Confirmar con la generación vigente. Un vencimiento no borra pendientes ni invalida commits anteriores. Verificar cobertura contra IDs y reservar capacidad de recuperación. [Prueba de referencia](fargate/README.md).

## Decisión cada segundo

Sea I el total de apuestas distintas con primera liquidación confirmada, N el conjunto al cierre y t el tiempo transcurrido desde el primer resultado válido. Para un mercado calcular el máximo entre cero y las dos tasas pendientes, redondeado hacia arriba.

- Hasta el segundo 60, (ceil(0,95 × N) − I) / (60 − t).
- Hasta el segundo 300, (N − I) / (300 − t).

Al vencer un plazo registrar el resultado y retirarlo del cálculo. Medir la tasa efectiva por primeras liquidaciones confirmadas en ventanas cortas, con progreso por rango y conciliación al corte. Descontar huecos, repeticiones, ajustes y tiempo de reacción. Si la tasa necesaria excede la segura, alertar enseguida y mantener el límite. La urgencia no autoriza saturar el escritor.

Con diez segundos sin avance se requieren 9.500 primeras/s. A 10.000/s quedan 25.000 operaciones de margen en el primer minuto. Al segundo 35 con 250.000 iniciales se necesitan 9.000/s. Con 475.000 al segundo 60 se necesitan 105/s hasta el segundo 300. Conservar capacidad para el último pendiente.

### Señales y reacción propuesta

Medir en la aplicación la duración de la llamada a PostgreSQL, la espera de pool y los timeouts. Medir el p99 de PlaceBet de extremo a extremo y por separado el p99 de aceptadas. Comparar con el control sin liquidación y vigilar también rechazos técnicos. A 100 ms medios y 12.000/s hay 1.200 solicitudes en curso. El promedio no determina el p99.

Usar tiempos recientes de las réplicas de Settlement al reclamar trabajo, espera y edad de transacciones en el writer y ritmo de commits como señales rápidas. Medir el retraso de los histogramas de aplicación antes de usarlos para tomar decisiones. Agregar muestras por ventana, nunca promediar percentiles. [Las métricas nativas de RDS Proxy](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy.monitoring.html), incluida la espera de préstamo, tienen granularidad de un minuto. Usarlas para diagnóstico y calibración. El p99 del ALB verifica el objetivo de servicio.

| Condición de ensayo | Respuesta global |
|---|---|
| Salud verificada antes del cierre | Arrancar con el techo validado. |
| p99 reciente ≥ 300 ms, deterioro sostenido de esperas o señal rápida vencida | Reducir a un máximo de 80 rangos/s. Recortar recargas de saldo y trabajo aplazable. Alertar si el plazo queda en riesgo. |
| p99 reciente ≥ 350 ms, writer incierto o errores de capacidad graves | Pausar nuevas concesiones y detener los rangos en puntos seguros. Si el writer está incierto, reconciliar antes de reabrir. |
| Dos ventanas sanas consecutivas | Tras una pausa probar 50 rangos/s. En recuperación subir de cinco en cinco cada segundo sano hasta el techo. |

Los umbrales 300/350 ms y las velocidades son hipótesis internas. Calibrar las señales tempranas con la línea de base y la latencia de reacción. El cupo fijo protege durante el retraso de telemetría. Una ventana sin muestras suficientes no acredita recuperación. Si el p99 ya falla sin liquidar, investigar la ruta de aceptación.

### ¿Cuánto margen queda?

Desde la raíz, `node specs/control-writer.cjs` calcula sesiones, simula cambios de cupo y comprueba el CSV del ensayo. Para aislar el efecto de la política, supone diez segundos iniciales, 100 primeras por rango, señal desde el segundo 20 y cambio de cupo efectivo inmediato. No estima la probabilidad de un incidente ni simula la latencia de AWS.

| Escenario | Primeras a 60 s | Tiempo al 95 % | Tiempo al 100 % |
|---|---:|---:|---:|
| Sin presión | 500.000 | 57,5 s | 60 s |
| Alerta 3 s y recuperación gradual | 489.000 | 58,6 s | 61,1 s |
| Alerta 12 s y recuperación gradual | 471.000 | 60,4 s | 62,9 s |
| Pausa de 1 s y recuperación desde 50 | 452.500 | 62,25 s | 64,75 s |
| Solo 94 % de capacidad útil | 470.000 | 60,53 s | 63,19 s |

La recuperación también consume margen. Ensayar reacción tardía, rangos en curso, caída de una réplica, wallets calientes y ajuste de la revisión en vuelo. Publicar el incumplimiento aunque se recupere el segundo plazo.

## Ensayo local de interferencia

Con PostgreSQL 16 desechable y exclusivo, WAL lógico, commit síncrono, pg 8 disponible y WALLET_TEST_DSN configurado, ejecutar `node specs/mezcla-writer.cjs` desde la raíz. El [script](mezcla-writer.cjs) deriva el esquema de [capacidad.sql](capacidad.sql), deja un esquema de prueba único y escribe CSV por salida estándar. El [CSV guardado](mezcla-writer.csv) incluye calentamiento y tres repeticiones en orden alternado.

En PostgreSQL 16.16 local programamos 24.000 aceptaciones en dos segundos con 12 sesiones. Las mismas 32 sesiones liquidaron 20.000 apuestas de otro mercado sin límite o con salidas programadas a 10.000/s. Ambas cargas comparten 25.000 wallets. La tabla muestra la mediana de los tres p99 de aceptación. El primer tiempo va desde el inicio interno de cada operación hasta después del commit. El segundo incluye el atraso respecto del instante programado, incluso si la sesión seguía ocupada.

| Liquidación | p99 interno | p99 desde instante programado |
|---|---:|---:|
| Sin liquidación | 0,628 ms | 2,295 ms |
| Regulada | 0,898 ms | 9,309 ms |
| Libre | 4,846 ms | 83,938 ms |

Sin límite, la liquidación terminó en 0,70 a 0,97 s y concentró la interferencia. Al regularla terminó en unos 2 s. Al cierre de todas las corridas, incluida la precarga, se verificaron 380.000 apuestas, 140.000 liquidaciones, 520.000 asientos, 1.040.000 eventos y 2.400 millones de centavos reservados.

La muestra usa procedimientos con commits internos, sesiones fijas y esperas programadas en el servidor. El generador puede acumular atraso. Mide la interferencia local de dos perfiles de envío. No reproduce la cola, el controlador, el proxy, réplicas, lecturas de respaldo, una base envejecida ni el p99 de la API. Para decidir capacidad, repetir en AWS con tasa abierta, tres corridas por escenario, generador independiente y tráfico ofrecido verificado.
