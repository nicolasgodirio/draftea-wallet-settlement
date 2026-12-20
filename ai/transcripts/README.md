# Conversación de diseño

[Exportación de Codex en JSON](codex.json). La lista `messages` conserva en orden el texto de las consultas, los avances visibles y las respuestas, desde la primera consulta hasta el momento de preparar la entrega. Incluye propuestas descartadas. Las rutas locales pertenecen a la conversación original.

El corte incluye la revisión de concurrencia y las pruebas de C1 hasta la preparación del commit. Quedan fuera los mensajes posteriores al corte, los archivos adjuntos y las llamadas internas a herramientas. Los resultados que sustentan las decisiones se pueden consultar en [los ensayos](../../specs/README.md) y [la prueba de concurrencia](../../src/README.md).

La revisión posterior que unifica el despliegue en Fargate está resumida en [las notas](../notes.md). Sus [mediciones y scripts](../../specs/fargate/README.md) se conservan por separado.
