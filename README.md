# Draftea · Wallet y liquidación de apuestas

**Aceptar una apuesta compromete la cuota y reserva el dinero en una sola transacción.** Si se pierde la respuesta, el cliente puede recuperar la decisión sin duplicar la reserva. En la [prueba local con Go y PostgreSQL](src/README.md), dos apuestas simultáneas de 80 MXN sobre 100 dejaron una sola reserva y 20 MXN disponibles.

El [monolito modular en Go](docs/architecture.md) usa una imagen en ECS Fargate. Nueve servicios aíslan cargas y permisos. Dos tareas programadas exportan y verifican el archivo. Estimo [USD 24.691 mensuales](docs/operations.md) con dos horas diarias de alta demanda y liquidación disponible todo el mes.

## Cinco decisiones de diseño

1. **Un único escritor en PostgreSQL Multi-AZ.** Serializo los movimientos de cada wallet. El [diario de partida doble](docs/decisions/002-ledger.md) permite reconstruir saldos por país y moneda. Confirmo cada asiento junto con el saldo y archivo la evidencia por cinco años en S3 con Object Lock.
2. **Una intención, un efecto.** Los [reintentos tardíos](specs/seguridad-e-idempotencia.md) no reabren operaciones archivadas. Si el proveedor de pagos no responde, el retiro conserva su reserva hasta conciliar la referencia original.
3. **Saldo inmediato en la sesión.** PlaceBet devuelve el saldo confirmado al aceptar. GetBalance en Fargate consulta Redis y exige la [versión mínima de la sesión](docs/decisions/007-lecturas-de-saldo.md). Entre dispositivos acepto consistencia eventual.
4. **Liquidación recuperable.** Settlement [reclama rangos](docs/decisions/004-liquidacion.md) en PostgreSQL con vencimiento y cupo global. Markets recupera [transiciones C1](docs/decisions/003-concurrencia.md). Una revisión válida sustituye a la anterior. Priorizo abiertas y ajusto las pagadas por diferencia.
5. **Eventos desde el outbox transaccional.** Debezium publica en Kafka con [entrega al menos una vez](docs/data-and-events.md). Los consumidores deduplican por ID y detectan huecos por entidad. La liquidación puede avanzar si Kafka se atrasa.

## Tres riesgos y próximos pasos

1. **Contención y disponibilidad.** Una wallet concentró 80 % del tráfico de prueba y solo se confirmaron 251 de los 1.599 intentos de otras wallets. Aislar la espera antes del pool. Medir failover con RDS Proxy y proteger el 99,95 % mensual de PlaceBet.
2. **Carga simultánea.** En [dos ensayos locales](specs/fargate/README.md) con 30 conexiones de aceptación se liquidaron 500.000 apuestas en 43,27 y 44,45 s. La segunda corrida perdió 438 de 720.000 intentos. Regular las concesiones según la presión. Validar en AWS el p99 desde ALB inferior a 400 ms a 12.000 apuestas y 240.000 GET/s, el respaldo de Redis y 475.000 primeras liquidaciones en 60 s y todas en 300 s.
3. **Corrección de un premio ya retirado.** Registrar el faltante por apuesta sin generar saldo negativo. Validar con Draftea la [ventana propuesta de 24 h](docs/assumptions.md) para correcciones y acordar quién absorbe lo irrecuperable.

[Plan de implementación](specs/README.md) · [Decisiones y verificaciones con IA](ai/notes.md)
