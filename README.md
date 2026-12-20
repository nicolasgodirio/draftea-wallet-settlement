# Wallet y liquidación de apuestas

**Una apuesta aceptada ya tiene el dinero reservado.** PostgreSQL confirma cuota, reserva, decisión y eventos juntos. Si dos apuestas de 80 MXN compiten por 100, se acepta una y quedan 20 disponibles. Si se pierde la respuesta, repetir la misma intención recupera la decisión. [Prueba en Go](src/README.md).

## Cinco decisiones

1. **Un writer Multi-AZ.** Serializar por wallet y registrar cada movimiento en un [diario de partida doble](docs/data-and-events.md). El archivo inmutable se conserva cinco años.
2. **Un binario Go en Fargate.** [Nueve servicios y dos tareas programadas](docs/architecture.md) aíslan cargas y permisos. Estimamos [USD 24.691 al mes](docs/operations.md), con liquidación preparada las 24 horas.
3. **Cierre recuperable.** [C1](docs/decisions/003-concurrencia.md) persiste la intención, bloquea nuevas autorizaciones del estado anterior y drena las que ya estaban en curso. Una disputa sigue pausada hasta su resolución.
4. **Liquidación por rangos.** [Settlement](docs/decisions/004-liquidacion.md) reclama trabajo en SQL con un cupo fijo compartido. Cada apuesta se confirma por separado. Las correcciones aplican la diferencia y registran cualquier faltante.
5. **Saldo inmediato en la sesión.** La respuesta incluye saldo y versión. Debezium publica el outbox en Kafka. Redis sirve lecturas que alcanzan esa versión. Los consumidores deduplican eventos.

## Tres riesgos y próximos pasos

- **Saturación.** Limitar la concurrencia por wallet protegió al resto en [pruebas locales](specs/fargate/README.md). Validar el p99 inferior a 400 ms en AWS con 12.000 apuestas y 240.000 consultas por segundo.
- **Cierres simultáneos.** El cupo previsto cubre un mercado de 500.000 en el modelo. Dos cierres máximos simultáneos exceden el [primer plazo](specs/control-writer.md). Acordar la concurrencia exigible.
- **Failover.** Ensayar promoción del writer y recuperación de Debezium. Medir intentos perdidos contra el objetivo mensual en vivo del 99,95 %.

[Supuestos](docs/assumptions.md) · [Implementación y pruebas](specs/README.md) · [Colaboración con IA](ai/notes.md)
