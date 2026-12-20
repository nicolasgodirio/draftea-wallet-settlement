# Presupuesto mensual de Fargate

**USD 24.690,91 al mes** o USD 17,32 por millón de apuestas con sus consultas y liquidaciones. Precios regionales guardados para us-east-1, tres zonas, 720 h y mes 12. Sin impuestos, descuentos ni cotización en vivo. Verificar latencia, disponibilidad y residencia de datos antes de elegir región. Ejecutar `node specs/costos.cjs` desde la raíz. Los parámetros opcionales son horas en vivo al día, GET por apuesta y mes de operación.

## Volumen que se factura

El brief da tasas y duración de la ráfaga. La cantidad de horas al pico y la cantidad de goles al día son hipótesis del [dimensionamiento](dimensionamiento.md). Modelamos una ventana diaria de dos horas que agrega todos los partidos, incluso si se superponen. Las ráfagas reemplazan a la tasa sostenida durante esos minutos.

| Fase diaria | Apuestas/s | Apuestas por día |
|---|---:|---:|
| 22 h de tráfico bajo | 200 | 15.840.000 |
| 114 min de carga sostenida | 4.000 | 27.360.000 |
| Seis ráfagas de 60 s | 12.000 | 4.320.000 |
| **Promedio de 550/s** | | **47.520.000** |

En 30 días proyectamos 1.425,6 millones de apuestas aceptadas, 28.512 millones de GET y una liquidación por apuesta. Los dos eventos por aceptación y otros dos por liquidación suman 5.702,4 millones de eventos. Al solapar 12.000 apuestas/s con 10.000 liquidaciones/s se generan 44.000 eventos/s. A 12.000 liquidaciones/s son 48.000. Los 400.000 usuarios concurrentes sirven para ensayar conexiones y distribución de claves. No se vuelven a multiplicar por las tasas de la tabla.

## Desglose del mes 12

Importes en USD redondeados por línea. La [calculadora](costos.cjs) suma sin redondeo intermedio y usa los [SKU regionales guardados](tarifas-aws.csv). Los tamaños en bytes se convierten con 2³⁰ bytes por GB facturable como aproximación, salvo el ejemplo de ALB en GB decimales.

| Componente | Supuesto | USD/mes |
|---|---|---:|
| PlaceBet | 3 tareas base, 36 en pico | 366,17 |
| GetBalance | 6 base, 360 en pico | 2.438,73 |
| Settlement | 24 todo el mes | 1.365,12 |
| ProjectBalance | 12 todo el mes | 341,28 |
| Markets y cuatro servicios de pagos | 3 por perfil todo el mes | 213,30 |
| RDS PostgreSQL Multi-AZ | db.r6gd.8xlarge | 8.321,76 |
| Datos y backup adicional | gp3 4 TiB, 32.000 IOPS y 1 TiB de backup | 2.710,40 |
| RDS Proxy | 96 vCPU × 720 h | 1.036,80 |
| ElastiCache | 9 primarios y 9 réplicas | 2.838,24 |
| MSK | 3 brokers y 3 TiB | 1.188,48 |
| MSK Connect | 2 workers de 4 MCU | 633,60 |
| ALB | 47.044,8 LCU-h más cargo horario | 392,56 |
| Internet | 600 B por GET y 900 B por apuesta | 1.507,02 |
| NAT, IPv4 y entre zonas | Provisión de tráfico | 341,30 |
| Observabilidad | Logs, métricas, alarmas y trazas | 757,01 |
| S3 y CloudTrail | Auditoría y logs de ALB | 168,06 |
| Dos tareas programadas | Reserva equivalente a 2 tareas x86 de 1 vCPU y 2 GiB todo el mes | 71,09 |

## Capacidad y costo por tarea

[Tarifas de Fargate](https://aws.amazon.com/fargate/pricing/) en el modelo ARM por hora de USD 0,03238/vCPU y 0,00356/GiB. Para cada servicio de tasa conocida usar tres veces el techo de demanda dividido por el doble de la capacidad por tarea. Se reserva pérdida de una zona, con reparto uniforme. Las API de apuesta y saldo preparan el pico 75 h, media hora adicional cada día. Ambas y Settlement usan 2 vCPU y 4 GiB a USD 0,079/h. GetBalance requiere 6 × 645 + 360 × 75 = 30.870 horas de tarea.

- [Ensayo local](fargate/README.md) de 500 apuestas y 1.000 GET/s por tarea. Falta probar la flota completa. Para 150 rangos en vuelo y diez slots por tarea resultan 24 tareas. Mantenerlas listas ante cualquier resultado, independientemente del calendario.
- Proyectar 24.000 saldos/s más 30 % de margen a 4.000/s por tarea de 1 vCPU y 2 GiB. La prueba sintética excluye el consumo Kafka. Los cinco perfiles auxiliares de 0,5 vCPU y 1 GiB son supuestos sin medir. Verificar duración real y arquitectura de las tareas de archivo.
- Presupuestar 32 bytes de log amortizados por petición, rango, lote de proyección de 100 o evento auxiliar estimado al 1 % de apuestas. Añadir 500 métricas, 50 alarmas y muestreo de trazas del 0,1 %. Ajustar con datos observados.
- Archivo de 1 KiB por apuesta, mes inicial en Standard y después Glacier Instant Retrieval, retención de cinco años. Aproximar el volumen medio del mes con el acumulado al inicio más medio mes. Modelar accesos ALB a 120 B por solicitud.

### Persistencia, mensajería y red

- El precio de [RDS PostgreSQL](https://aws.amazon.com/rds/postgresql/pricing/) corresponde al SKU Multi-AZCluster con tres nodos incluidos. La configuración gp3 deja espacio sobre los 2,79 TB activos modelados. Con este tamaño [la base incluye 12.000 IOPS y 500 MiB/s](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_Storage.html). Presupuestamos 32.000 IOPS totales sin throughput adicional. Verificar el throughput derivado por RDS y los backups efectivamente facturados. Para [RDS Proxy](https://aws.amazon.com/rds/proxy/pricing/) presupuestamos los tres nodos asociados. Si la base facturable se limita a 32 vCPU, el total baja USD 691.
- [ElastiCache](https://aws.amazon.com/elasticache/pricing/) se dimensiona inicialmente para ensayar 40.000 GET/s por primario más escrituras y sesgo. [MSK](https://aws.amazon.com/msk/pricing/) retiene siete días con 500 bytes almacenados por evento, tres copias y 30 % de margen. Se redondea por broker. Dos workers de Connect dan margen de recuperación, aunque la extracción de PostgreSQL usa una tarea.
- [ALB](https://aws.amazon.com/elasticloadbalancing/pricing/) cobra la dimensión más alta por hora. Suponemos conexiones reutilizadas, hasta diez reglas evaluadas y predominio de bytes a 1 GB/LCU-h para contenedores. GET de 900 B de entrada y 600 B de salida. PlaceBet de 2.100 B y 900 B. Verificar bytes y conexiones por hora. [Internet](https://aws.amazon.com/ec2/pricing/on-demand/) usa solo respuestas, a 0,09 USD/GB los primeros 10.240 GB y 0,085 el tramo siguiente. Los GB regionales son una provisión de tráfico facturable entre zonas, sin replicación interna de MSK. [NAT](https://aws.amazon.com/vpc/pricing/) a 0,045 USD/h y 0,045 USD/GB para tráfico privado saliente. El tráfico público entra por ALB y el archivo usa un endpoint gateway de S3.

## Sensibilidad

| Cambio aislado | USD/mes |
|---|---:|
| Una hora diaria en vivo | 22.843,99 |
| Cuatro horas diarias | 28.891,64 |
| Mes 60 | 24.951,95 |
| GetBalance a 500/s por tarea | 27.129,64 |
| GetBalance a 2.000/s por tarea | 23.471,55 |
| Settlement en pico solo 75 h | 23.620,86 |
| Retirar proxy si pasa el failover | 23.654,11 |
| RDS 12xl y proxy | 29.370,91 |

Ajustar recargas permitidas por tarea al variar la flota. No presupuestar el retiro del proxy sin una comparación con failover real. Confirmar los tamaños de carga, replicación, transferencia entre zonas, capacidad de red y crecimiento por correcciones en AWS.
