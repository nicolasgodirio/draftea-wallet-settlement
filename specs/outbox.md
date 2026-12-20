# Verificación de CDC y recuperación de eventos

## Qué se midió

[Ejecutar el ensayo](outbox-cdc.cjs) con Node, pg 8, WALLET_TEST_DSN apuntando a una base desechable exclusiva con wal_level=logical y permisos de replicación y publicación. Desde specs ejecutar `node outbox-cdc.cjs`. El script reutiliza [capacidad.sql](capacidad.sql), crea sizing_cdc sin sent_at ni índice parcial, publica solo INSERT del outbox y usa un slot temporal pgoutput. Deja esquema y publicación en la base de laboratorio. El slot de producción debe ser persistente.

PostgreSQL 16.16 procesó 50.000 aceptaciones y 50.000 liquidaciones secuenciales. Se añadió un INSERT revertido. Una lectura sin confirmar avance y otra que consume el slot devolvieron cada una 200.000 IDs distintos coincidentes con el outbox confirmado, sin saltos en la secuencia de ninguna entidad. Esto demuestra repetición de un tramo cuando no avanza la posición. No se simuló una caída del conector ni se midió el rendimiento de Kafka.

| Medida | Polling de referencia | CDC local |
|---|---:|---:|
| WAL por aceptación | 3.030 B | 3.088,1 B |
| WAL por liquidación | 2.603,3 B | 2.600,9 B |
| WAL por marca de envío | 510,3 B | Sin marca |
| Outbox de 200.000 eventos con índices | 82,9 MB antes y 151,4 MB tras marcar | 71,5 MB |
| WAL proyectado a 12.000 y 10.000 operaciones/s | 84,85 MB/s | 63,07 MB/s |

La diferencia de 21,78 MB/s equivale al 25,7 % en este modelo. Son corridas independientes con distintos niveles de WAL e índices. El polling de referencia midió una actualización masiva y omite reclamar lotes. El ensayo CDC decodificó después de las escrituras. No se puede inferir una mejora igual en CPU, latencia o costo. [Recalcular](dimensionar.cjs) con las tasas deseadas.

## Implementación y criterio de aceptación

1. Crear una publicación restringida al outbox. Para particiones temporales probar enrutamiento por la raíz y creación de nuevas particiones. Configurar Event Router según nuestras columnas, topic por familia y clave por entidad. Verificar que el sobre completo llegue al consumidor. Una operación usa el mismo operation_id en sus dos eventos y event_id distintos. Una publicación abortada jamás debe llegar.
2. Kafka con productor idempotente, acks=all, réplica en tres zonas, factor 3 y min.insync.replicas=2. Evitar elección de réplica desactualizada. Replicar también los offsets de Kafka Connect. Si Kafka no acepta escrituras, retrasar la publicación sin bloquear el commit monetario. Con polling alternativo asignar a cada segmento un propietario con exclusión efectiva y publicar la siguiente secuencia de cada clave solo al confirmar la anterior. Un cursor por ID o fecha asignados antes del commit puede perder transacciones tardías.
3. Probar mezcla real de tamaños, claves calientes y consumidores lentos. Medir p99 commit a Kafka, eventos/s, bytes/s, CPU, desfase de offsets y p99 de apuestas con y sin CDC. El [perfil elegido](tasas.md) requiere probar 48.000 eventos/s y 62.400/s para recuperación. Si se interrumpe la publicación durante un minuto completo con 720.000 apuestas y 500.000 liquidaciones, se acumulan 2,44 millones de eventos. Con 8.000/s entrantes y 62.400/s de salida se drenarían en unos 45 s. Estas tasas son supuestos.
4. Forzar reinicio tras el ack del broker y antes del guardado de offset. Inyectar el orden 41, 42, 41, 42, 43. El consumidor debe aplicar una vez cada transición. Inyectar 41, 43 y comprobar recuperación de 42. Detener un consumidor y comprobar que los demás continúan. Validar que una corrección conserva bet_id y recibe su propia secuencia, ID y versión de resultado.

## Conector detenido o cambio de writer

Vigilar slot activo, confirmed_flush_lsn, restart_lsn, bytes retenidos, espacio libre y tiempo restante al ritmo observado. Aunque solo se publiquen INSERT del outbox, un slot detenido puede retener WAL de toda la instancia. Diez minutos al [pico elegido](tasas.md) de 68,27 MB/s representarían unos 41 GB. Alertar antes de agotar la reserva. Un límite que invalide el slot exige reconstrucción. El retraso de un grupo consumidor por sí solo afecta retención en Kafka, no al slot si el conector sigue publicando.

En failover, detener publicadores competidores y validar slot, posición y offsets antes de reanudar. Probar la topología exacta de RDS. Si se perdió el tramo de WAL, bloquear purga, establecer una nueva posición de captura con snapshot consistente, reproducir el intervalo incierto desde el outbox conservando IDs y secuencias por clave y luego liberar cambios posteriores. Conciliar por ID y secuencia antes de volver al régimen normal. Si falta también el outbox se requiere restauración desde copia archivada.

Conservar por lo menos 24 h de outbox como hipótesis de tamaño. Rotar solo particiones cerradas a nuevas escrituras y conciliar sus IDs con una copia durable de lo recibido en Kafka antes de purgar. Una marca temporal o el máximo ID observado por sí solos no prueban cobertura. Si falla la conciliación, detener purga y ampliar la reserva. El replay Kafka de siete días es una propuesta distinta de la retención contable.

Documentación de [PostgreSQL sobre slots](https://www.postgresql.org/docs/16/logicaldecoding-explanation.html), [RDS y sincronización de slots](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Appendix.PostgreSQL.CommonDBATasks.pglogical.slot.synchronization.html), [reenvíos de Debezium](https://debezium.io/documentation/faq/) y [productores de Kafka](https://kafka.apache.org/41/configuration/producer-configs/).
