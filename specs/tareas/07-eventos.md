# 07 · Eventos y recuperación del outbox

Depende de 01

## Objetivo

Implementá los contratos de [datos y eventos](../../docs/data-and-events.md) y la publicación elegida en el [ADR de CDC](../../docs/decisions/006-outbox.md). Trabajá sobre los snapshots del outbox y fixtures válidos de cada tipo. La integración con productores completos se verifica al final.

## Entrega

- Agregá esquemas versionados y ejemplos bajo `src/contracts/events/`, validación en CI, y configuración declarativa del conector en `infra/cdc/`. Usá pgoutput y Debezium para INSERT del outbox, con una tarea activa y dos topics estables. Evitá capturar tablas monetarias completas.
- Implementá una prueba de consumidor que deduplica por ID, aplica por secuencia y reconoce huecos. Particioná por wallet o apuesta según el topic. Diferenciá revisión del proveedor y secuencia local. Conservá IDs durante replay y migración.
- Documentá recuperación tras pérdida de slot, corte de purga, conciliación de IDs y reanudación desde posición consistente. Incluí métricas de WAL retenido, tiempo hasta agotar espacio y atraso. No actives polling concurrente sobre las mismas claves.

## Aceptación

- [ ] Una transacción revertida no publica. Con reinicio entre confirmación del broker y offset se observa reentrega sin segundo efecto. La secuencia 41, 42, 41, 42, 43 converge una vez por número. Ante 41, 43 se recupera 42 antes de aplicar 43 en el consumidor de transiciones.
- [ ] Un campo opcional compatible conserva lectores anteriores. Cambiar unidad o quitar un campo obligatorio falla en CI. Se cubren los cuatro tipos de evento y la correlación por operación.
- [ ] Si falta un ID, la purga se bloquea. Al pausar y recuperar el conector se concilian eventos pendientes sin saltos. Ninguna aceptación requiere un broker conectado.

## Prueba

Seguí el [ensayo de WAL](../outbox.md) en una base exclusiva con replicación lógica. Ejecutá además una integración con conector y Kafka de ensayo. Separá los resultados de pgoutput local de los obtenidos con el broker. Los objetivos de 48.000 y 62.400 eventos/s se miden en la tarea 11.
