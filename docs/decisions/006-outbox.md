# 006 · Publicación de eventos del outbox

**Propuesta.** Usar CDC sobre el WAL de PostgreSQL para publicar en Kafka los INSERT del outbox de negocio. La aplicación conserva el contrato del evento y lo persiste junto con la operación monetaria. Un conector Debezium con pgoutput y [Outbox Event Router](https://debezium.io/documentation/reference/stable/transformations/outbox-event-router.html) se conecta al writer mediante una conexión de replicación dedicada.

| Criterio | Polling por lotes | CDC |
|---|---|---|
| Trabajo del writer | A 100 eventos por lote, 440 lotes/s en el ensayo de referencia y 44.000 filas/s marcadas como enviadas. | Inserción sin marca de envío. El servidor decodifica el WAL y retiene los segmentos pendientes. |
| Orden | Dos workers con SKIP LOCKED pueden adelantar la secuencia siguiente. Requiere dueño exclusivo por segmento de claves o control equivalente. | Mantener una clave Kafka estable y secuencia por entidad. Los reenvíos pueden repetir secuencias antiguas. |
| Recuperación | Reclamar de nuevo lotes vencidos. Un fallo tras publicar y antes de marcar duplica eventos. | Reanudar desde el offset confirmado. Vigilar que el slot siga utilizable y que el WAL necesario exista. |
| Operación | Un proceso propio, consultas, índices, leases y limpieza. | Conector persistente, offsets, compatibilidad con failover, retención y recuperación del slot. |

**Motivo.** Para el esquema ensayado, la [comparación local](../../specs/outbox.md) proyecta 63,1 MB/s de WAL con CDC frente a 84,8 MB/s con polling. Se evita competir por actualizaciones de envío durante la liquidación. Ambos métodos requieren consumidores idempotentes. El trabajo interno de liquidar mercados tiene rangos durables en SQL y puede avanzar si Kafka se retrasa.

**Condición de adopción.** El [conector PostgreSQL](https://debezium.io/documentation/reference/3.8/connectors/postgresql.html) usa una sola tarea. A 12.000 apuestas y 12.000 liquidaciones/s probar 48.000 eventos/s y capacidad de recuperación de al menos 62.400/s como objetivo interno. Verificar reinicio, pérdida de slot y cambio de writer en la topología real. Si el conector no sostiene el ritmo o el equipo no puede recuperar el flujo sin huecos, preferir polling por segmentos estables con exclusión de publicadores. No operar ambos publicadores en paralelo sobre las mismas claves.
