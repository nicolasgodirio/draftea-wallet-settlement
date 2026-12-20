# Draftea · Wallet y liquidación de apuestas

**Aceptar una apuesta compromete la cuota y reserva el dinero en una sola transacción.** Si se pierde la respuesta, el cliente puede recuperar la decisión sin duplicar la reserva. En la [prueba local con Go y PostgreSQL](src/README.md), dos apuestas simultáneas de 80 MXN sobre 100 dejaron una sola reserva y 20 MXN disponibles.

La [arquitectura híbrida](docs/architecture.md) separa las consultas de saldo, la aceptación y la liquidación para escalar cada carga de forma independiente. Estimo [USD 24.557 al mes](docs/operations.md) en una región con dos horas diarias de alta demanda.

## Cinco decisiones de diseño

1. **Un único escritor en PostgreSQL Multi-AZ.** Serializo los movimientos de cada wallet. El [diario de partida doble](docs/decisions/002-ledger.md) permite reconstruir saldos por país y moneda. Confirmo cada asiento junto con el saldo y archivo la evidencia por cinco años en S3 con Object Lock.
2. **Una intención, un efecto.** Los [reintentos tardíos](specs/seguridad-e-idempotencia.md) no reabren operaciones archivadas. Si el proveedor de pagos no responde, el retiro conserva su reserva hasta conciliar la referencia original.
3. **Saldo inmediato en la sesión.** Lambda devuelve el saldo confirmado al aceptar. GetBalance en Fargate consulta Redis y exige la [versión mínima de la sesión](docs/decisions/007-lecturas-de-saldo.md). Entre dispositivos acepto consistencia eventual.
4. **Liquidación recuperable.** Dos coordinadores en Fargate despachan [rangos por SQS](docs/decisions/004-liquidacion.md) con lectores provisionados en Lambda. Una revisión válida sustituye a la anterior. Priorizo apuestas abiertas y ajusto las pagadas por diferencia. El [corte C1](docs/decisions/003-concurrencia.md) preserva la pausa ante una caída del escritor de control.
5. **Eventos desde el outbox transaccional.** Debezium publica en Kafka con [entrega al menos una vez](docs/data-and-events.md). Los consumidores deduplican por ID y detectan huecos por entidad. La liquidación puede avanzar si Kafka se atrasa.

## Tres riesgos y próximos pasos

1. **Saturación o caída del escritor.** Con el objetivo mensual de 99,95 % en vivo, una caída de 35 s al pico consumiría el [95,6 % del margen del mes de ejemplo](specs/resiliencia.md). Ensayar el failover en AWS y verificar un p99 de aceptación menor a 400 ms con 12.000 apuestas y 240.000 consultas por segundo durante un cierre.
2. **Arranque lento de la liquidación.** Tras 10 s de preparación, subir de 10.000 a [12.000/s](specs/tasas.md) ampliaría el margen de 2,5 a 10,4 s. Habilitarlo solo si se valida el p99. Reservar 13.000/s para estrés. Exigir 475.000 primeras liquidaciones en 60 s y 500.000 en 300 s.
3. **Corrección de un premio ya retirado.** Registrar el faltante por apuesta sin generar saldo negativo. Validar con Draftea la [ventana propuesta de 24 h](docs/assumptions.md) para correcciones y acordar quién absorbe lo irrecuperable.

[Plan de implementación](specs/README.md) · [Decisiones y verificaciones con IA](ai/notes.md)
