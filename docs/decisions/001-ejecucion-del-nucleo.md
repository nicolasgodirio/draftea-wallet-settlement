# 001 · Ejecución del núcleo de apuestas y wallet

**Decisión adoptada.** GetBalance y DispatchRanges usan servicios Go independientes en Fargate. Los movimientos de dinero y el consumo de eventos se ejecutan en Lambda. Un [monorepo con un módulo Go](../architecture.md) permite revisar juntos cambios contables y desplegar por operación. El equipo mantiene dos formas de despliegue.

## Qué exige el problema

La aceptación confirma intención, cuota, apuesta, reserva y eventos en una transacción. Diferir la reserva permitiría gastar dos veces.

## Opciones

| Criterio | Lambda por operación con módulos comunes | API persistente en Fargate |
|---|---|---|
| Despliegue | Aísla cambios por operación. Actualizar reglas compartidas requiere coordinar versiones. | Una versión por despliegue de escritura. Un error puede afectar varias operaciones. |
| Ráfaga de 60 s | Escala por función. Hay que verificar cuotas y capacidad inicializada para el p99. | Preparar réplicas antes del partido y mantener margen durante el evento. |
| PostgreSQL | Limitar concurrencia y evaluar RDS Proxy. | Limitar conexiones por réplica y presupuestar el máximo total, incluso durante despliegues. |
| Liquidación | SQS con lotes idempotentes. Dimensionar consumidores preparados y limitar su presión sobre la base. | Workers listos antes del resultado. Control directo del paralelismo y del pool. |

## Condiciones de la elección

Reservar concurrencia para aceptación y preinicializar capacidad antes del evento. Limitar conexiones y workers. Las funciones comparten PostgreSQL y cuotas regionales. Un cambio en un paquete común requiere probar y recompilar los ejecutables afectados. Las migraciones y los contratos deben tolerar versiones simultáneas.

Las 240.000 lecturas/s en Lambda exigirían al menos 24.000 unidades de concurrencia. En Fargate, con 1.000 GET/s por tarea por validar, preparamos 360 en tres zonas. Limitamos el respaldo al writer. El [presupuesto híbrido](../../specs/costos-hibrida.md) de USD 24.557 incluye nueve shards y [lectores provisionados](004-liquidacion.md).

## Cuándo cambiar

[Validar](../../specs/latencia.md) p99 de aceptación inferior a 400 ms, 475.000 primeras liquidaciones en 60 s y 500.000 en 300 s. Medir 99,95 % mensual en vivo. Si falla Lambda por inicialización o cuotas y Fargate cumple, trasladar la carga afectada. Si domina PostgreSQL, resolver la contención.

Referencias de AWS sobre [concurrencia en Lambda](https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html), [RDS Proxy](https://docs.aws.amazon.com/lambda/latest/dg/services-rds.html) y [escalado de ECS](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-auto-scaling.html).
