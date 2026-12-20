# Prueba comparativa de aceptación y liquidación

Repetir la variante C con [cero, 10.000, 12.000 y 13.000 liquidaciones/s](tasas.md), manteniendo 12.000 aceptaciones/s y 240.000 GET/s en pico. Las cifras siguientes de 10.000/s son la referencia.

**Estado** · Diseño de prueba. Los cálculos son cotas de capacidad. Faltan mediciones en AWS. Comenzar con la híbrida, datos sintéticos y un generador capaz de mantener la tasa solicitada. Mantener A y B como alternativas de diagnóstico.

## Variantes

- A · Funciones Lambda de Go independientes para aceptar apuestas, consultar saldo, operar la wallet y liquidar lotes. Usar concurrencia reservada para proteger aceptación, capacidad provisionada antes del partido y límites de acceso a PostgreSQL. RDS Proxy gestiona conexiones. Medir espera del proxy.
- B · Tres servicios ECS Fargate con API de escritura modular, API de consultas y workers de liquidación. Preparar suficientes tareas antes del evento. Acotar la suma de conexiones de todas las réplicas, incluidas las de un despliegue.
- C · [Híbrida elegida](costos-hibrida.md) con GetBalance y DispatchRanges en ECS Fargate, movimientos monetarios y consumidores en Lambda. Medir el despacho de rangos por separado. Ensayar 500, 1.000 y 2.000 GET/s por tarea de 2 vCPU y 4 GiB. Medir capacidad segura por tarea y repetir con una zona fuera de servicio.

Comparar detrás de un [ALB compatible con Lambda](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/lambda-functions.html) con capacidad validada para cada variante. Mantener la misma región, esquema, base restaurada desde la misma instantánea, caché, presupuesto de conexiones, cola SQS estándar, reglas de negocio y mezcla de usuarios. Ejecutar por separado. Registrar tamaños, cuotas vigentes y capacidad lista al empezar. Usar un único punto de entrada ALB.

## Capacidad que hay que preparar

Una intención de apuesta se resuelve en una ejecución. Validar la garantía de precio localmente y confirmar reserva, apuesta, idempotencia y outbox en una transacción. La publicación ocurre después. Para todas las variantes, solicitudes en curso en promedio ≈ tasa × duración media en segundos. La espera por conexiones forma parte del tiempo de respuesta.

| Duración media hipotética de la función | En curso a 4.000/s | En curso a 12.000/s | Cuota mínima Lambda solo para aceptación |
|---|---:|---:|---:|
| 50 ms | 200 | 600 | 1.200 |
| 100 ms | 400 | 1.200 | 1.200 |
| 150 ms | 600 | 1.800 | 1.800 |
| 200 ms | 800 | 2.400 | 2.400 |

En Lambda síncrona dimensionar por el mayor entre concurrencia media y solicitudes/s divididas por diez, más margen medido. Probar también la cuota agregada de la cuenta. Una consulta por invocación añade un mínimo de 24.000 unidades por tasa si las lecturas escalan 20 a 1. La caché detrás de la función reduce accesos a la base, pero cada consulta sigue contando. El salto de 80.000 a 240.000 lecturas/s excede la [velocidad de escalado bajo demanda](https://docs.aws.amazon.com/lambda/latest/dg/scaling-behavior.html) de una función en los primeros segundos. Preparar cada variante antes del salto. En ECS el [intervalo estándar de métricas](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-auto-scaling.html) dura tanto como la ráfaga. Registrar las [cuotas de Lambda](https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html) y verificar que la capacidad provisionada esté lista.

## Ejecución

1. Precargar 500.000 apuestas abiertas en un mercado. Generar apuestas nuevas en otros mercados con cotizaciones válidas, fondos suficientes y usuarios que también reciban liquidaciones. Usar una semilla fija. Incluir una corrida con concentración de escrituras en pocas wallets.
2. Mantener 4.000 apuestas/s y 80.000 consultas/s por cinco minutos. Elevar de golpe a 12.000 y 240.000 durante 60 s. Volver al nivel anterior durante otros cinco minutos. Generar a tasa fija sin esperar la respuesta anterior. Invalidar la corrida si el generador no sostiene la tasa. Reportar intentos, aceptaciones y reintentos por separado.
3. Al inicio de la ráfaga publicar el primer resultado completo del mercado precargado y marcar ese instante en el generador. Incluir demora de ingreso, persistencia, despacho, cola, arranque, transacciones y reintentos. Comparar con una corrida sin liquidación.
4. Repetir en corridas separadas con pérdida de un consumidor a mitad de trabajo, duplicados, caída de la tasa de acierto de caché y fallos de retiros. Verificar la recuperación, el aislamiento de aceptación y que ninguna apuesta se contabilice dos veces. Repetir tres veces por variante ensayada y publicar cada corrida.
5. Comparar secuencialmente el modo estándar y [12 a 15 lectores provisionados](operacion-equipo.md#despacho-de-liquidaciones) con la misma cola Standard inicialmente inactiva, 150 entornos listos y los mismos límites de escritura y despacho. Verificar el estado del mapeo antes de cada ensayo. Medir desde publicación hasta primera recepción, admisión, primer rango, envío, primera lectura y primer commit. Repetir al perder el ingreso tras el commit y al caer un coordinador.
6. Inyectar v2 después de 250.000 primeras liquidaciones, reentregar v1 y medir la demora de relevo. Repetir con dos contenidos de la misma versión durante una operación en vuelo. Exigir cero nuevos efectos de la versión en disputa tras su bloqueo y reanudar con resolución oficial. Probar pausas de 3 y 40 s. Contabilizar todo incumplimiento. Separar la [simulación con v2 al segundo 35](revisiones.md) del momento que resulte en AWS.
7. [Medir interferencia](control-writer.md) a 12.000 apuestas/s sin liquidación, con despacho regulado y con trabajo disponible sin cadencia bajo el mismo límite de concurrencia. Comparar la diferencia del p99 de PlaceBet, timeouts, sesiones ocupadas y primeras liquidaciones útiles. Barrer los cupos de conexión y la tasa de 80, 95, 100, 120 y 130 rangos/s en corridas independientes. Probar aparte el margen del 30 % sobre la referencia elevando ambas cargas a 15.600 aceptaciones y 13.000 liquidaciones/s con capacidad adicional. Inyectar señales vencidas y presión de 3 y 12 s. Registrar el retraso hasta frenar los workers y hasta recuperar el ritmo.

## Criterios

- **Aceptación.** Medir desde el ingreso al balanceador hasta que comienza a enviar la respuesta, con la transacción confirmada. Calcular p99 sobre las duraciones completas por solicitud en cada fase y desglosar los primeros diez segundos de la ráfaga. Exigir menos de 400 ms. Separar aceptaciones y rechazos de negocio. Desglosar inicio de función, espera de pool, bloqueos, ejecución SQL y commit para explicar el resultado. Evitar sumar percentiles parciales.
- **Disponibilidad.** Como supuesto, contar decisiones válidas sobre solicitudes elegibles durante eventos en vivo. Las limitaciones de tasa, los errores técnicos, los timeouts y las cuotas vencidas por espera interna cuentan como fallos. En 720.000 solicitudes válidas, 360 fallos equivalen al 0,05 %. Usar ese límite como control de la ráfaga. Medir el 99,95 % real durante toda la ventana de eventos acordada. Conciliar contadores del generador, balanceador y aplicación porque los [logs del ALB](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-access-logs.html) pueden omitir solicitudes.
- **Liquidación.** Contar la primera liquidación de cada ID al cierre. Exigir 475.000 en 60 s y 500.000 en 300 s. Con 10 s sin progreso se necesitan 9.500/s. A 10.000/s constantes el 95 % llega en 57,5 s y el total en 60 s. Informar cobertura vigente en ambos cortes, convergencia desde cada corrección, cobertura al relevo, tiempo en disputa y exposición. Conciliar contra el conjunto de cierre, los asientos y los eventos. Los ajustes nunca incrementan la cobertura inicial.

Aplicar la [definición de disponibilidad mensual en vivo](../docs/operations.md) y repetir el perfil con los [fallos controlados](resiliencia.md). Registrar por separado la vuelta del writer, la recuperación de la API y el drenaje de pendientes. Una prueba corta solo estima el impacto sobre el presupuesto mensual.

## Decisión

Validar C con [nueve shards de Redis](redis-capacidad.md) y probar seis como optimización posterior. Si cumple, mantener un solo entorno de referencia. Si falla, aislar primero el recurso saturado. Cuando la causa sea el transporte o el entorno de ejecución, comparar solo la operación afectada con su equivalente de A o B. Conservar como evidencia la configuración, las tasas reales, histogramas, conteos de errores, trazas de espera y tiempos hasta las apuestas 475.000 y 500.000.
