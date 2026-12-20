# Costo de servir el saldo con ECS Fargate

**Con 1.000 GET/s seguros por tarea y capacidad de pico programada, la estimación baja de USD 35.718 a USD 23.511 por mes.** La diferencia es de USD 12.207 mensuales (34,2 %). El costo por millón de apuestas con sus lecturas y liquidaciones pasa de USD 25,05 a USD 16,49. El rendimiento por tarea es una hipótesis para ensayar en AWS.

**Presupuesto de producción de USD 24.557 al mes.** Las tablas comparativas aíslan el cambio de ejecución con seis shards y lectura estándar de SQS en ambas variantes. Al subtotal híbrido de USD 23.510,97 agregar USD 946,08 por [nueve shards](redis-capacidad.md) y hasta USD 99,90 por los [lectores provisionados](operacion-equipo.md#despacho-de-liquidaciones). Con 12 lectores todo el mes son USD 24.536,97 y con 15 son USD 24.556,95. Las solicitudes de SQS ya incluyen un envío, una recepción y un borrado por rango. Medir aparte lecturas vacías, correcciones y reentregas. Las 75 h de capacidad preinicializada de Lambda son independientes de los lectores asignados las 720 h.

## Qué cambia

DispatchRanges ejecuta dos tareas ARM de 0,5 vCPU y 1 GiB las 720 horas, por USD 28,44. El 1 % de invocaciones auxiliares se conserva como provisión para pagos, ingreso y conciliación. El ALB envía GetBalance a un servicio Go en ECS Fargate. Las reservas, las liquidaciones y la proyección de saldos siguen en Lambda. Conservamos el contrato de sesión, los límites globales de acceso al writer y el mismo clúster de Redis. Las tareas de archivo ya estaban incluidas en el [presupuesto original](costos.md).

Usamos el mismo mes 12 en us-east-1, con 30 días, 1.425,6 millones de apuestas y 28.512 millones de lecturas. Tomamos los mismos importes de transferencia, logs, trazas y servicios compartidos para aislar el efecto del cambio. Las tareas usan IP privada. Medir después el tráfico entre zonas, los arranques y despliegues, el almacenamiento de imágenes y la telemetría de ECS. La comparación excluye el costo de ingeniería y las exclusiones de la base siguen vigentes.

| Componente, USD/mes | Original | Híbrida |
|---|---:|---:|
| Lambda GetBalance | 14.161,04 | 0 |
| ECS Fargate GetBalance | 0 | 2.438,73 |
| ECS Fargate DispatchRanges | 0 | 28,44 |
| Otras Lambda | 1.955,14 | 1.955,14 |
| ALB compartido | 957,10 | 443,88 |
| PostgreSQL, almacenamiento, backups y proxy | 12.068,96 | 12.068,96 |
| Redis | 1.892,16 | 1.892,16 |
| MSK, conector CDC y SQS | 1.839,19 | 1.839,19 |
| Internet y red interna | 1.848,32 | 1.848,32 |
| Observabilidad y auditoría, incluido Fargate de archivo | 996,16 | 996,16 |
| **Total antes de redondear las líneas** | **35.718,06** | **23.510,97** |

Se eliminan 28.512 millones de invocaciones de lectura y las 30.000 unidades de concurrencia provisionada de esa función durante 75 h. El resto de Lambda conserva 1.650 unidades provisionadas en esa ventana. El [ALB mixto, ejemplo 4 de AWS](https://aws.amazon.com/elasticloadbalancing/pricing/) suma los bytes de cada tipo de destino con su propio divisor. Los 42.768 GB de GET pasan de 0,4 a 1 GB por LCU-h. Los 4.276,8 GB de PlaceBet siguen a 0,4. Pasamos de 117.612 a 53.460 LCU-h. Si en alguna hora dominan conexiones o reglas, recalcular el máximo por hora. Aun eliminando todo el ahorro de ALB, el ahorro de cómputo sería USD 11.694.

## Cuántas tareas preparamos

Una tarea Linux ARM64 de [Fargate bajo demanda](https://aws.amazon.com/fargate/pricing/) con 2 vCPU y 4 GiB cuesta 2 × 0,03238 + 4 × 0,00356 = **USD 0,079 por hora** según los [SKU regionales](tarifas-aws.csv). Incluimos el tiempo de preparación en la ventana diaria. Sin Spot ni compromisos de consumo.

Definimos `q` como GET/s que una tarea sostiene con autenticación, lectura de Redis, control de versión, serialización y telemetría, incluido el margen operativo. Distribuimos las tareas por igual entre tres zonas y dimensionamos para que dos alcancen la tasa objetivo. La cantidad total es `3 × ceil(GET/s / (2 × q))`. Este cálculo cubre la capacidad del servicio de lectura tras perder una zona. Redis, ALB y la distribución real de carga requieren sus propias pruebas.

| Ventana | Demanda | Tareas con q = 1.000 | Horas al mes | Horas-tarea |
|---|---:|---:|---:|---:|
| Fuera del evento y sus márgenes | 4.000/s | 6 | 645 | 3.870 |
| Evento y 15 min a cada lado | 80.000/s con saltos a 240.000/s | 360 | 75 | 27.000 |
| **Total** | | | **720** | **30.870** |

Con 120 tareas por zona quedan 240 ante una pérdida. Usar [escalado programado de ECS](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-auto-scaling.html) y verificar la capacidad saludable antes del comienzo. La métrica estándar de un minuto llega tarde para absorber un salto de 60 s desde el primer segundo. Si la preparación requiere más tiempo o el partido se extiende, cada hora extra de pico suma USD 27,97 sobre las seis tareas de base.

## Qué puede cambiar la decisión

| GET/s seguros por tarea | Tareas base / pico | Fargate saldo USD | Total programado USD | Total con pico de saldo 24 h USD |
|---:|---:|---:|---:|---:|
| 250 | 24 / 1.440 | 9.755 | 30.827 | 102.979 |
| 500 | 12 / 720 | 4.877 | 25.950 | 62.026 |
| 1.000 | 6 / 360 | 2.439 | 23.511 | 41.549 |
| 2.000 | 3 / 180 | 1.219 | 22.292 | 31.311 |
| 4.000 | 3 / 90 | 686 | 21.758 | 26.191 |

La última columna mantiene el mismo tráfico y solo prolonga la capacidad máxima de lectura. Si cambia el volumen real a una o cuatro horas de eventos por día, la híbrida programada a 1.000 GET/s cuesta USD 21.089 o 28.863, respectivamente.

- **Umbral económico.** El primer entero más barato que la base es 167 GET/s por tarea con programación, o 1.412 con pico permanente. El primero exigiría 2.157 tareas y ahorraría apenas USD 31. Supera la [cuota inicial de 1.000 destinos por ALB y por grupo IP](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-limits.html). Como criterio práctico ensayaría desde 500 GET/s y revisaría el margen para despliegues.
- **Control con Lambda bajo demanda.** Manteniendo PlaceBet y liquidación provisionadas, eliminar solo la capacidad provisionada de GET y recalcular su duración a tarifa bajo demanda da USD 29.635. La híbrida programada la mejora desde 286 GET/s por tarea. Este control presupone que se atienden todas las solicitudes. El [ritmo de escalado de Lambda](https://docs.aws.amazon.com/lambda/latest/dg/scaling-behavior.html) dificulta absorber el salto instantáneo de 80.000 a 240.000/s.
- **Prueba decisiva.** Verificar [cuotas de Fargate](https://docs.aws.amazon.com/general/latest/gr/ecs-service.html) para 720 vCPU de lectura más coordinación, archivo, despliegues y otras cargas, IP privadas disponibles y registros del ALB. Medir arranque, p99 de GET, errores, CPU y conexiones por tarea. Con 25 ms medios, 1.000 GET/s son 25 solicitudes en curso por tarea. El tiempo esperando Redis no mide CPU. Repetir la [prueba mixta](latencia.md) con pérdida de zona, lecturas con versión insuficiente y liquidación concurrente. Confirmar que la sesión nunca retrocede, el respaldo respeta el límite global y se preservan los objetivos de aceptación y liquidación.

## Reproducción

Ejecutar `node costos-hibrida.cjs 1000 2 20 12` desde esta carpeta. Los parámetros son GET/s seguros por tarea, horas de evento por día, lecturas por apuesta y mes. La [calculadora](costos-hibrida.cjs) reutiliza el [modelo original](costos.cjs), calcula los umbrales con redondeo por zona y muestra cada componente. Tarifas públicas del mismo catálogo que la base. La hipótesis de rendimiento se reemplaza por la medición obtenida.
