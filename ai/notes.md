# Cómo trabajé con IA

Usé [Codex](transcripts/codex.json) para comparar alternativas, escribir pruebas y redactar el diseño. Empecé por dos preguntas del brief que condicionaban la arquitectura. ¿Cuándo queda comprometido el dinero? ¿Qué pasa si el cliente nunca recibe la respuesta?

## Qué cuestioné y por qué

**Ejecución.** Cuestioné el monolito modular que propuso la IA. Preferí Lambda para aislar la aceptación de apuestas de las liquidaciones. Después revisé mi propia elección al calcular cuánto costaban las consultas de saldo. Adelanté a la primera versión el servicio de lectura en Fargate previsto para 10×. El [presupuesto híbrido](../specs/costos-hibrida.md) de USD 24.557 mensuales supone 1.000 consultas/s por tarea, todavía por medir.

**Publicación de eventos.** A 44.000 eventos/s me preocupaba que el polling del outbox compitiera por el writer. Propuse comparar CDC. Con [dos ensayos locales](../specs/outbox.md) proyectamos 84,8 MB/s de WAL con polling y 63,1 con CDC. Elegí CDC y acepté la complejidad de recuperar el slot tras una promoción. Dos lecturas del mismo tramo de WAL devolvieron los mismos 200.000 IDs, sin huecos por entidad.

## Qué pasó por alto la IA

**Reintentos tardíos.** El primer cálculo reservaba siete días para las claves de idempotencia. Pregunté qué impediría volver a debitar al desaparecer la fila. Propusimos admitir una intención UUIDv7 nueva solo durante cinco minutos y recuperar la decisión durante siete días. En [PostgreSQL 16](../specs/reintento-tardio.sql) separamos la partición y simulamos 100 reintentos al día 40. Quedó una sola reserva de 10 MXN sobre 100.

**Redis.** El cálculo inicial dividía las lecturas entre seis primarios. Al pedir que revisáramos el pico incluimos 22.000 cambios de saldo/s y tráfico desigual. [Presupuesté nueve shards](../specs/redis-capacidad.md) hasta probar seis con la carga mixta.

**La propia prueba.** El generador de IDs se desbordó en la primera corrida. Corregimos el cálculo con `bigint` y repetimos el ensayo en un esquema nuevo. Con una fila de control por mercado, pasar de 32 a 64 sesiones [redujo el rendimiento un 10,6 %](../specs/escala.md).

**Revisiones.** La revisión crítica detectó que exigir cobertura completa de una versión abandonada era imposible. [Simulamos una corrección](../specs/revisiones.md) tras 250.000 apuestas. Cambiar la prioridad duplicó las primeras liquidaciones al minuto. Verificamos en PostgreSQL que una disputa puede frenar un worker en vuelo.

**Cierre.** Cuestioné si FOR SHARE permitía avanzar al escritor con carga continua. Los lectores adelantaron al cierre y a la disputa. Elegí [C1](../specs/c1/README.md) para recuperar la pausa tras una caída y acepté la exposición inicial.

## Alcance de la verificación

La [prueba de Go](../src/README.md) confirmó que solo una de dos apuestas simultáneas de 80 MXN pudo reservar fondos sobre 100. Queda medir en AWS el p99 de aceptación, los plazos de liquidación y la recuperación de CDC durante un failover con carga.
