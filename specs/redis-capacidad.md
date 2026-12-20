# Redis durante un evento en vivo

**Presupuestar nueve shards y probar seis antes de contratar capacidad.** Usar ElastiCache Redis OSS con cluster mode, Multi-AZ y una réplica por shard en otra zona. Repartir tres primarios por zona y distribuir sus réplicas entre las otras dos. Leer de primarios. Comprobar la distribución real antes de cada evento y después de una promoción. Una réplica protege los mismos slots y puede estar atrasada. Su capacidad de lectura queda fuera del cálculo.

## Carga por primario

Una consulta de saldo usa un GET sobre `balance:{wallet_id}:<currency>`. La wallet tiene ID global. Un cambio usa un script atómico que compara secuencias, escribe el snapshot y fija su vencimiento. En el solapamiento de la ráfaga con un cierre, 12.000 aceptaciones y 10.000 liquidaciones/s generan 22.000 cambios de saldo/s de los 44.000 eventos/s. Agregar a la prueba hasta 2.400 recargas/s desde PostgreSQL, sujetas al límite real. Pagos, duplicados, correcciones y drenaje de pendientes se ensayan además de esta mezcla.

| Shards | GET/s promedio en pico | Cambios CDC/s promedio | GET/s de prueba en el más cargado | Scripts/s de prueba, con recargas | Redis USD/mes | Total híbrido USD/mes |
|---:|---:|---:|---:|---:|---:|---:|
| 6 | 40.000 | 3.667 | 60.000 | 6.100 | 1.892 | 23.611 |
| 9 | 26.667 | 2.445 | 40.000 | 4.067 | 2.838 | 24.557 |
| 12 | 20.000 | 1.834 | 30.000 | 3.050 | 3.784 | 25.503 |

Para el ensayo por nodo multiplicamos cada tasa media por 1,25 de concentración y 1,20 de carga adicional. Son hipótesis del diseño. Hay que sostener **ambas columnas de prueba simultáneamente**. Por ejemplo, con seis, el pico uniforme ya consume la referencia previa de 40.000 GET/s sin medir los scripts. Con nueve probamos el mismo volumen de GET por nodo con sesgo y margen. Si una única wallet concentra el tráfico, más shards no dividen su clave. Agrupar llamadas simultáneas por wallet en cada tarea y limitar por usuario.

Los totales incluyen USD 99,90 por 15 lectores de SQS todo el mes. El costo de Redis usa 720 h a USD 0,219 por nodo según el [catálogo regional guardado](tarifas-aws.csv) y el [presupuesto híbrido](costos-hibrida.md). Con 18 nodos también se podrían mantener seis primarios y dos réplicas por shard. Eso permite conservar una réplica tras la pérdida de una zona si cada copia está en una zona distinta. Con lecturas solo al primario persiste la demanda de seis shards. Elegiría esa opción si seis demuestran margen y se prioriza mantener redundancia durante la recuperación.

### Límites físicos

- **Memoria.** A 1 KiB por clave residente, 400.000 wallets ocupan unos 391 MiB totales y tres millones unos 2,86 GiB, antes de fragmentación, buffers y reservas. Verificar con claves reales, uso de memoria por nodo y expulsiones. Usuarios concurrentes y claves residentes pueden diferir.
- **Red.** Suponiendo 512 B de respuesta y otros 512 B enviados a una réplica por cambio, la salida del nodo más cargado en la prueba da 271 Mbps con seis o 181 Mbps con nueve. El [cache.r7g.large](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/CacheNodes.SupportedTypes.html) tiene 13,07 GiB y 0,937 Gbps de base. Medir ambos sentidos, paquetes/s, TLS y sincronización completa. La tasa de ráfaga de red no se usa como garantía.
- **CPU y latencia.** En estos nodos de dos vCPU, usar como referencia inicial de alerta [45 % de CPUUtilization del host](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/CacheMetrics.WhichShouldIMonitor.html). Correlacionar con CPU del motor, espera de pool, duración de scripts, latencia desde Go y tráfico limitado por nodo. Probar como objetivo interno p99 de GET a Redis ≤5 ms, incluida la espera por conexión en régimen sano. El brief fija el p99 de PlaceBet por separado.
- **Conexiones.** Con 360 tareas Go, empezar con hasta cuatro conexiones persistentes por primario y tarea, abiertas a demanda. Son hasta 1.440 por primario y 12.960 en nueve primarios, más proyectores, despliegues y descubrimiento. A 1.000 GET/s por tarea y 2 ms medios de ida y vuelta hay dos solicitudes Redis en vuelo por tarea en promedio. Medir la cola, limitar nuevas conexiones por segundo y evitar que cada petición cree un cliente.

## El costo de expirar las claves

Con 400.000 wallets distintas leídas continuamente, sin cambios que renueven el valor y expiraciones repartidas, un TTL medio de 60 s provoca unas 6.667 recargas/s. Un TTL de 300 s da unas 1.334/s. La fórmula es un escenario de presión con una recarga por vencimiento. La localidad, la actividad de CDC, los arranques en frío y los pedidos duplicados cambian el resultado.

Ensayar 300 s con dispersión de ±10 % y comparar contra 60 s. Acordar la antigüedad tolerable entre dispositivos antes de fijarla en producción. Una política de frescura menor que el TTL adelanta la recarga. Con un requisito más corto, probar refresco anticipado por lotes desde una réplica PostgreSQL con lag acotado para la caché, siempre con comparación de versión y conservando el mínimo en la sesión. Evitar que un replay renueve eventos antiguos. Medir aciertos útiles, incluidas versión y frescura. Con cupo ilustrativo de 2.400/s hay que resolver al menos 99 % de los GET en caché para atender el pico sin agrupación ni rechazos.

## Procedimiento de failover

1. **Aislar.** Ante errores repetidos abrir el circuito solo para el grupo de slots afectado. Verificar [cluster-require-full-coverage=no](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/ParameterGroups.Engine.html) y que el cliente Go tolere cobertura parcial. Conservar el mapa válido para los demás slots. Una pérdida de quórum o un cliente que invalida todo el mapa puede afectar al clúster completo. No incluir la salud de todos los shards como condición para que el ALB envíe tráfico a una tarea.
2. **Proteger las apuestas.** PlaceBet y la liquidación confirman contra PostgreSQL sin esperar Redis. El POST incluye el saldo confirmado y su versión. Agrupar GET por wallet dentro de la tarea. Consultar al writer únicamente con presupuesto disponible y comprobar el mínimo de cada solicitante. Si se agota, responder 503 con Retry-After y reintento con jitter. Conservar el último saldo confirmado marcado como pendiente de actualización. Nunca autorizar un gasto con ese saldo.
3. **Acotar el respaldo sin depender de Redis.** Medir el máximo de consultas de respaldo con 22.000 escrituras/s y p99 de aceptación sano. Como ejemplo, repartir un techo global de 2.400/s entre un máximo de 400 tareas habilitadas, incluidos despliegues. Cada proceso puede iniciar hasta seis por segundo, espaciadas, sin acumular crédito ni hacer cola. Con 360 tareas son hasta 2.160/s y con 240 hasta 1.440/s. Ajustar las cuotas por fase y por máximo de réplicas antes de escalar. Si se excede el máximo, iniciar excedentes sin permiso de respaldo. Limitar además conexiones y plazos SQL, cortar antes si sube la espera del proxy o hay transición del writer. La cifra global es una cota de ensayo.
4. **Reconectar.** [ElastiCache promueve una réplica y repone la copia perdida](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/AutoFailover.html). El [cliente de clúster](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/BestPractices.Clients.Redis.Discovery.html) refresca el mapa ante MOVED o desconexión, con una sola actualización simultánea por proceso, backoff y jitter. Ante ASK redirigir solo la operación. Admitir como máximo un reintento dentro del plazo total. Hacer sondas limitadas antes de reabrir. Recargar el script ante NOSCRIPT.
5. **Reparar.** La [replicación asíncrona](https://redis.io/docs/latest/reference/cluster-spec/) permite que el nuevo primario tenga versión 41 cuando la sesión exige 42. Rechazar la 41 para esa sesión. Si el consumidor ya confirmó el offset de 42, Kafka no la reenviará automáticamente. Reprocesar con un consumidor de recuperación desde antes del incidente, filtrando los slots afectados y conservando el vencimiento original. Complementar con recarga desde el writer cuando falte la clave o se requiera una versión superior. Reintentar los lotes fallidos sin avanzar offsets sobre huecos. Pueden demorarse otras wallets de la misma partición. Vigilar el atraso y limitar el drenaje para proteger el tráfico normal.
6. **Cerrar.** Exigir réplicas sanas, topología estable, recuperación del p99 y de los aciertos útiles, atraso drenado y conciliación de secuencias con PostgreSQL. Medir la duración hasta el restablecimiento del servicio además de la promoción del nodo.

### Magnitud de la degradación

Ejemplo con cinco segundos sin servicio en los slots afectados, carga uniforme y sin reintentos. Es una ventana de simulación, sin garantía de AWS. Los GET expuestos pueden resolverse por agrupación o respaldo, o terminar en error.

| Fallo | GET/s expuestos | GET expuestos en 5 s | Cambios afectados en 5 s |
|---|---:|---:|---:|
| Un primario de seis | 40.000 | 200.000 | 18.334 |
| Un primario de nueve | 26.667 | 133.333 | 12.223 |
| Una zona con tres de nueve primarios | 80.000 | 400.000 | 36.667 |
| Pérdida total de Redis | 240.000 | 1.200.000 | 110.000 |

Una zona perdida también puede afectar a Fargate, RDS y Kafka. Quedan 240 tareas, suficientes solo si se comprueba el supuesto de 1.000 GET/s por tarea. Ante promoción simultánea del writer suspender el respaldo. Reportar errores y frescura de GET aparte del 99,95 % mensual de aceptación. Si la experiencia exige continuidad de lecturas durante la promoción, evaluar una segunda réplica con lectura condicionada a versión y frescura. Ensayar su propia degradación.

## Prueba y decisión

Ejecutar `node redis-capacidad.cjs 1.25 1.2 2400` desde esta carpeta para reproducir el [modelo](redis-capacidad.cjs). Los parámetros son concentración, factor de prueba y cupo global hipotético. Repetir la [carga mixta](latencia.md) en AWS con TLS, el script de producción, caché fría y caliente, usuarios sesgados y pérdida de un primario mediante TestFailover en un entorno de ensayo. Simular aparte la caída de zona y la pérdida total de caché. Registrar por segundo las tasas ofrecidas y satisfechas por shard, errores, reconexiones, versiones rechazadas y presión sobre el writer.

Aceptar seis si se sostienen las dos tasas de prueba sin colas crecientes ni expulsiones, se cumple el objetivo de latencia sano, ninguna sesión retrocede y se respetan los límites SQL y los plazos de aceptación y liquidación durante la recuperación ensayada. Si fallan por saturación distribuida del motor repetir con nueve y luego doce. Si domina una clave, la expiración o el atraso de CDC, corregir esa causa antes de ampliar. Realizar cualquier redistribución fuera del evento.
