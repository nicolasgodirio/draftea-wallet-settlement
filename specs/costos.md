# Referencia de costos con GetBalance en Lambda

**Estimación central de USD 35.718 al mes**, aproximadamente USD 25,05 por millón de apuestas con sus lecturas y liquidaciones. Usamos us-east-1 como referencia de precios, 30 días, tres zonas y el mes 12 de operación. La región de despliegue queda sujeta a latencia, residencia de datos y disponibilidad de los servicios. Las clases de instancia son candidatas para ensayar. Ninguna medición local acredita por sí sola el p99 ni los plazos en AWS.

La [arquitectura híbrida adoptada](costos-hibrida.md) estima USD 23.611 con seis shards o [USD 24.557 con nueve](redis-capacidad.md), incluidos hasta 15 lectores provisionados de SQS todo el mes. Suponemos que cada tarea de Fargate sostiene 1.000 lecturas/s y preparamos el pico durante 75 h. Falta validar esa capacidad. La referencia histórica de esta página usa lectura estándar de SQS.

## Volumen que se factura

El brief da tasas y duración de la ráfaga. La cantidad de horas al pico y la cantidad de goles al día son hipótesis del [dimensionamiento](dimensionamiento.md). Modelamos una ventana diaria de dos horas que agrega todos los partidos, incluso si se superponen. Las ráfagas reemplazan a la tasa sostenida durante esos minutos.

| Fase diaria | Apuestas/s | Apuestas por día |
|---|---:|---:|
| 22 h de tráfico bajo | 200 | 15.840.000 |
| 114 min de carga sostenida | 4.000 | 27.360.000 |
| Seis ráfagas de 60 s | 12.000 | 4.320.000 |
| **Promedio de 550/s** | | **47.520.000** |

En 30 días proyectamos 1.425,6 millones de apuestas aceptadas, 28.512 millones de GET y una liquidación por apuesta. Los dos eventos por aceptación y otros dos por liquidación suman 5.702,4 millones de eventos. Los 44.000 eventos/s representan la superposición máxima de 50 s con una liquidación masiva. Los 400.000 usuarios concurrentes sirven para ensayar conexiones y distribución de claves. No se vuelven a multiplicar por las tasas de la tabla.

## Desglose del mes 12

Importes en USD redondeados por línea. La [calculadora](costos.cjs) suma sin redondeo intermedio y usa los [SKU regionales guardados](tarifas-aws.csv). Los tamaños en bytes se convierten con 2³⁰ bytes por GB facturable como aproximación, salvo el ejemplo de ALB en GB decimales.

| Componente | Base de cálculo | USD/mes |
|---|---|---:|
| Lambda, solicitudes | 29.994,6 millones × 0,20 por millón | 5.999 |
| Lambda, ejecución | 177,822 millones de GB-s provisionados en uso y 88,0524 millones bajo demanda | 2.557 |
| Lambda, capacidad provisionada | 8.400 GB × 75 h × 3.600 × 0,0000033334 | 7.560 |
| RDS PostgreSQL | Clúster db.r6gd.8xlarge con dos réplicas legibles × 720 h × 11,558 | 8.322 |
| RDS gp3 | 4.096 GiB × 0,345 más 20.000 IOPS adicionales × 0,06 | 2.613 |
| Backups RDS | 1.024 GB-mes adicionales facturables × 0,095 | 97 |
| RDS Proxy | Presupuesto conservador de 96 vCPU × 720 h × 0,015 | 1.037 |
| ElastiCache Redis | Seis shards con una réplica cada uno, 12 cache.r7g.large × 720 h × 0,219 | 1.892 |
| MSK provisionado | Tres kafka.m7g.xlarge × 720 h × 0,408 y 3.072 GB × 0,10 | 1.188 |
| MSK Connect | Dos workers de cuatro MCU × 720 h × 0,11 | 634 |
| SQS Standard | Rangos de 100 apuestas, tres solicitudes por rango × 0,40 por millón | 17 |
| ALB | 720 h × 0,0225 más 117.612 LCU-h × 0,008 | 957 |
| Internet | 17.127 GB de respuestas con precios escalonados | 1.507 |
| Red interna y salida privada | Tres NAT, seis IPv4, 500 GB procesados por NAT y 20.000 GB regionales facturables | 341 |
| CloudWatch y X-Ray | Logs filtrados, almacenamiento, 500 métricas, 50 alarmas y trazas al 0,1 % | 757 |
| S3 y CloudTrail | Evidencia inmutable, transiciones y registro del acceso al archivo | 91 |
| S3 logs de ALB | 120 bytes comprimidos por petición, 30 días | 77 |
| Fargate de auditoría | Exportación y verificación, dos tareas equivalentes de 1 vCPU y 2 GiB continuas | 71 |
| **Total** | **Producción en una región** | **35.718** |

## Hipótesis que más afectan el resultado

### Funciones de Go sobre ARM64

Separamos el cargo por invocaciones del de duración y del de mantener capacidad preparada. Según [Lambda](https://aws.amazon.com/lambda/pricing/), el tiempo de ejecución servido con capacidad provisionada tiene su propia tarifa. Aplicamos 0,0000077778 USD por GB-s en esa ventana y 0,0000133334 fuera. La concurrencia reservada para aislamiento no se factura como un segundo bloque de capacidad provisionada.

| Función | Memoria | Duración media asumida | Capacidad provisionada |
|---|---:|---:|---:|
| GetBalance | 256 MiB | 25 ms | 30.000 |
| PlaceBet | 512 MiB | 100 ms | 1.500 |
| SettleRange | 1 GiB | 1 s cada 100 apuestas, con commits individuales | 150 |
| ProjectBalance | 512 MiB | 100 ms por 100 cambios de saldo | Bajo demanda |
| Otras operaciones | 512 MiB | 100 ms por invocación | Bajo demanda |

Las dos funciones síncronas incluyen 25 % sobre el mínimo por tasa y duración. Verificar las [cuotas de Lambda](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html) y el escalado del consumo de SQS y Kafka. Presupuestamos 15 minutos de preparación a cada lado del bloque diario, 2,5 h × 30. Varios partidos separados en el día pueden ampliar esa ventana. Aproximamos la distribución temporal de liquidaciones con la de apuestas. Estimamos pagos, conciliación y coordinación en conjunto como un 1 % de invocaciones adicionales sobre apuestas. Reemplazar con datos del proveedor.

**GetBalance representa USD 14.161 de los USD 16.116 de Lambda.** Se descompone en 5.702 de solicitudes, 1.709 de duración y 6.750 de capacidad provisionada. Es un subtotal ya incluido. Conviene medir primero la memoria mínima que sostiene la latencia de esta función y el tiempo que realmente necesita capacidad de pico. Cada hora extra para mantener los 8.400 GB de todas las funciones preparadas agrega USD 100,80 de capacidad antes del cambio de tarifa de ejecución.

### Persistencia, mensajería y red

- El precio de [RDS PostgreSQL](https://aws.amazon.com/rds/postgresql/pricing/) corresponde al SKU Multi-AZCluster con tres nodos incluidos. La configuración gp3 deja espacio sobre los 2,79 TB activos modelados. Con este tamaño [la base incluye 12.000 IOPS y 500 MiB/s](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_Storage.html). Presupuestamos 32.000 IOPS totales sin throughput adicional. Verificar el throughput derivado por RDS y los backups efectivamente facturados. Para [RDS Proxy](https://aws.amazon.com/rds/proxy/pricing/) presupuestamos los tres nodos asociados. Si la base facturable se limita a 32 vCPU, el total baja USD 691.
- [ElastiCache](https://aws.amazon.com/elasticache/pricing/) se dimensiona inicialmente para ensayar 40.000 GET/s por primario más escrituras y sesgo. [MSK](https://aws.amazon.com/msk/pricing/) retiene siete días con 500 bytes almacenados por evento, tres copias y 30 % de margen. Se redondea por broker. Dos workers de Connect dan margen de recuperación, aunque la extracción de PostgreSQL usa una tarea. [SQS](https://aws.amazon.com/sqs/pricing/) transporta referencias pequeñas. Contamos envío, recepción y borrado. Faltan reentregas y lecturas vacías.
- [ALB](https://aws.amazon.com/elasticloadbalancing/pricing/) cobra la dimensión más alta por hora. Suponemos conexiones reutilizadas, hasta diez reglas evaluadas y predominio de bytes a 0,4 GB/LCU-h para Lambda. GET de 900 B de entrada y 600 B de salida. PlaceBet de 2.100 B y 900 B. Verificar bytes y conexiones por hora. [Internet](https://aws.amazon.com/ec2/pricing/on-demand/) usa solo respuestas, a 0,09 USD/GB los primeros 10.240 GB y 0,085 el tramo siguiente. Los GB regionales son una provisión de tráfico facturable entre zonas, sin replicación interna de MSK. [NAT](https://aws.amazon.com/vpc/pricing/) a 0,045 USD/h y 0,045 USD/GB para tráfico privado saliente. El tráfico público entra por ALB y el archivo usa un endpoint gateway de S3.

### Auditoría y observabilidad

Presupuestamos 1 KiB por apuesta para el archivo de cinco años, incluidos sus movimientos y evidencia. Es una hipótesis por validar con Parquet y pagos reales. [S3](https://aws.amazon.com/s3/pricing/) Standard durante 30 días y luego Glacier Instant Retrieval manteniendo Object Lock. En el mes 12 se factura en promedio una ventana reciente y 10,5 meses anteriores. Modelamos 100.000 escrituras, lecturas y transiciones de objetos por mes de régimen, más 200.000 [eventos de datos](https://aws.amazon.com/cloudtrail/pricing/). El archivo con CloudTrail crece de USD 91 al mes 12 a USD 352 al mes 60. [Fargate](https://aws.amazon.com/fargate/pricing/) ejecuta tareas auxiliares de archivo. GetBalance sigue en Lambda.

Estimamos 32 B de logs por invocación en promedio después de [filtrar logs de sistema y aplicación](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-cloudwatchlogs-log-level.html), unos 894 GB ingresados a [CloudWatch](https://aws.amazon.com/cloudwatch/pricing/), 30 días de retención al 20 % del tamaño y trazas de 1 en 1.000 solicitudes HTTP. El muestreo solo afecta a telemetría. Conservar la totalidad de los movimientos de dinero.

## Sensibilidad y reproducción

| Cambio aislado respecto de la base | USD/mes | Variación |
|---|---:|---:|
| Una hora diaria de alta demanda, 375 apuestas/s de media | 29.031 | −6.687 |
| Cuatro horas diarias, 900 apuestas/s de media | 49.599 | +13.881 |
| GetBalance pasa a 50 ms | 37.427 | +1.709 |
| GetBalance requiere 512 MiB a igual duración | 44.177 | +8.459 |
| Logs de 400 B por invocación | 40.686 | +4.968 |
| Doble tamaño de respuestas HTTP | 37.542 | +1.824 |
| RDS db.r6gd.12xlarge y proxy de 144 vCPU | 40.398 | +4.680 |
| Capacidad pico de Lambda provisionada las 24 h | 100.258 | +64.540 |

Ejecutar `node costos.cjs` desde esta carpeta. Por ejemplo, `node costos.cjs 4 20 12` usa cuatro horas diarias, 20 consultas por apuesta y el mes 12. Cada hora en vivo incluye tres ráfagas. Se mantiene el máximo instantáneo y se ajustan disco, tráfico y capacidad de lectura. La tabla de sensibilidad siempre compara con el escenario original. Los extremos son escenarios de uso, no un intervalo estadístico.

Precios públicos en USD consultados el 20/12/2026. El CSV conserva los SKU y versiones de AWS Price List. Para refrescar usar el catálogo regional, por ejemplo [RDS en us-east-1](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/us-east-1/index.csv), sustituyendo AmazonRDS por la columna service. La tarifa de NAT se toma directamente de VPC. Se excluyen impuestos, descuentos, capa gratuita, soporte, desarrollo y staging, DR multirregión, proveedores externos y sistemas de los consumidores. No se desglosan cargos menores como secretos, claves, consultas de logs y restauraciones ocasionales. Antes de comprometer gasto medir tráfico, ventanas, cuotas, GB registrados, IOPS y tiempos facturados en una prueba mixta.
