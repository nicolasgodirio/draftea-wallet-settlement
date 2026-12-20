# Capacidad del writer de PostgreSQL

Para diez veces la carga, ver [escenarios, resultados del ensayo de concurrencia y criterios para escalar](escala.md).

**Referencia histórica con 10.000 liquidaciones/s.** Para el [perfil elegido](tasas.md) con 12.000/s usamos 24.000 escrituras monetarias/s y 68,27 MB/s de WAL estimado. Las tablas siguientes describen la variante con polling y confirmación por evento. Con [CDC sobre el outbox](outbox.md), el pico estimado baja a 170.000 modificaciones de fila/s, 160.000 entradas de índice/s si se mantiene HOT y 63,1 MB/s de WAL. Para el perfil medio, el espacio activo con margen pasa de 2,885 a 2,786 TB, sin contar WAL retenido. La prueba mixta original no mide la capacidad del conector.

La ráfaga y el histórico responden a preguntas distintas. El pico dimensiona capacidad de escritura y conexiones. La media diaria y la política de retención dimensionan los discos. Usamos GB y TB decimales.

## Hipótesis comprobables

El caso de estrés superpone 12.000 aceptaciones/s con 10.000 liquidaciones/s de otro mercado. A los 10 s de preparación le siguen 47,5 s para contabilizar el 95 % a esa tasa. Durante los 60 s de ráfaga llegan 720.000 apuestas nuevas. Un único mercado aporta 500.000 liquidaciones en total. La superposición máxima dura 50 s.

Para almacenamiento suponemos **550 apuestas/s de media**. Es un escenario ilustrativo de 22 h a 200/s, 114 minutos a 4.000/s y seis ráfagas de un minuto a 12.000/s. La muestra liquida cada apuesta una vez. Un 40 % gana, 55 % pierde y 5 % se anula. Cada ganadora añade una segunda transferencia. Los dos eventos de cada operación representan cambios de apuesta y saldo.

## Escrituras e índices en la superposición máxima

| Acción | Filas insertadas | Filas actualizadas | Entradas nuevas de índice por acción |
|---|---:|---:|---:|
| Aceptar | 6 | 2 | 10 |
| Liquidar | 5,4 | 2 | 8,4 |
| Confirmar publicación de un evento | 0 | 1 | 1 |

Una aceptación inserta intención, apuesta, asiento, línea y dos eventos. Actualiza wallet y respuesta de la intención. Una liquidación inserta revisión, asiento, 1,4 líneas y dos eventos. Actualiza apuesta y wallet. Los 44.000 eventos/s pueden confirmarse por lotes. A 100 por commit suman 440 transacciones/s adicionales. La cuenta presupone que el publicador sostiene el ritmo. Si queda atrasado, desplaza escrituras y acumula pendientes.

**Resultado estimado.** 126.000 inserciones y 88.000 actualizaciones/s, incluidas confirmaciones. Son 214.000 modificaciones de fila y unas 248.000 entradas nuevas de índice por segundo. Estas cifras no equivalen a operaciones físicas de disco. Quedan fuera actualizaciones de progreso, pagos, revisiones posteriores, vaciado de particiones, rechazos, reintentos y mantenimiento.

En la muestra, las actualizaciones de wallet, bet y command fueron [HOT](https://www.postgresql.org/docs/16/storage-hot.html), lo que evitó nuevas entradas en sus B-tree. Si ninguna fuera HOT habría hasta 76.000 entradas adicionales/s con estos índices. La marca de publicación saca la fila del índice parcial, genera otra entrada de PK y deja versiones para limpiar. Medir n_tup_hot_upd, n_dead_tup, autovacuum y latencia de commit con datos envejecidos.

| Relación | Índices de la muestra | Tabla B/apuesta | Índices B/apuesta |
|---|---|---:|---:|
| bet | PK id, mercado e ID | 200,4 | 111,1 |
| journal | PK id y moneda, único wallet y secuencia | 234,8 | 203,2 |
| transfer | PK asiento, moneda y línea | 224,0 | 123,4 |
| settlement | PK apuesta y revisión | 117,6 | 50,5 |
| **Histórico** | **6 índices** | **776,8** | **488,1** |
| command | PK usuario, operación e intención | 630,9 | 79,5 |
| outbox pendiente | PK id, parcial por fecha e ID para pendientes | 1.311,5 | 347,0 |
| outbox tras confirmar | Mismos índices, antes de reutilizar el espacio | 2.622,6 | 404,5 |

La muestra original usa unicidad por usuario y moneda y cuentas por ID y moneda. Para tres millones de usuarios con una wallet y tres cuentas cada uno estimamos 1,90 GB en total. El [modelo por país](segundo-pais.md) reemplaza moneda por libro en esas claves. Volver a medir con las claves compuestas y el número real de wallets activas. Evitar índices en saldo, secuencia mutable de wallet y estado mutable de apuesta. El recorrido por mercado debe incluir apuestas cerradas para las correcciones. Las líneas se recuperan por asiento.

## WAL y capacidad en disco

Medimos 3.030 B de WAL por aceptación, 2.603,3 por liquidación y 510,3 por evento marcado. Su producto por las tasas anteriores suma **84,85 MB/s**. La confirmación se midió en una actualización masiva. Los lotes reales, checkpoints, imágenes de página, replicación y limpieza cambian el resultado. Con ese flujo, 10 minutos de retraso sostenido de un consumidor que retenga WAL supondrían unos 51 GB adicionales. Este cálculo corresponde a PostgreSQL local y no predice IOPS ni la escritura interna de Aurora.

| Media/s | Apuestas/día | GB históricos/día, índices incluidos | TB activos con margen | TB en 5 años sin índices | TB en 5 años con índices |
|---:|---:|---:|---:|---:|---:|
| 200 | 17,28 M | 21,86 | 1,051 | 24,5 | 39,9 |
| 550 | 47,52 M | 60,11 | 2,885 | 67,4 | 109,7 |
| 1.000 | 86,40 M | 109,28 | 5,243 | 122,5 | 199,4 |
| 4.000 sostenidas todo el día | 345,60 M | 437,13 | 20,964 | 489,9 | 797,8 |

El caso medio incluye 1,803 TB de historia activa por 30 días, 270 GB de comandos por hasta ocho días de particiones para siete días de respuesta, 144 GB de outbox por un día con la huella posterior a publicación, y 1,90 GB de cuentas y wallets. Agregamos 30 % de margen. Es un punto de partida para datos activos. Dimensionar aparte WAL retenido, réplicas, backups, reconstrucción de índices y publicaciones atrasadas.

Los cinco años equivalen a 1.825 días sin crecimiento. Las proyecciones sin índices representan el tamaño de tablas PostgreSQL, no un tamaño medido de archivo comprimido. Las dos últimas columnas son alternativas. No se suman al histórico activo como si fueran datos distintos.

### Retención y unicidad

El [procedimiento de auditoría](auditoria.md) distingue los cinco años calendario de la estimación de espacio. Medir aparte manifiestos, índices por mercado, cortes de wallet, pruebas de pago, ajustes y copias protegidas. El tamaño de Parquet dependerá de los datos y de la compresión real.

Los plazos de 30, 7 y 1 días son hipótesis para dimensionar. Mantener abiertas las apuestas pendientes o corregibles. Si una corrección tardía obliga a leer un archivo, rehidratar referencias antes de ajustar. Nunca purgar eventos sin confirmación. Mantener la deduplicación de depósitos según el contrato del proveedor. Aplicar el [cierre de comandos UUIDv7](seguridad-e-idempotencia.md). Retirar cada día UTC solo cuando haya vencido la última clave posible y el archivo esté verificado. Prever espacio para retrasos en la purga y rechazos.

Crear particiones por fecha en histórico y outbox. Antes de retirar una partición cerrada, guardar copia inmutable, referencias y versiones por cinco años, verificar conteos y sumas por moneda y probar reconstrucción de saldos. La unicidad impone una restricción de diseño. [PostgreSQL requiere incluir la clave de partición](https://www.postgresql.org/docs/16/ddl-partitioning.html) en las claves únicas de la tabla particionada. Para diario y líneas, propagar el día del asiento en las referencias. La asignación de secuencia sigue protegida por la wallet y la rutina contable. Particionar comandos por el UUID de la intención, nunca por el día del reintento. Mantener aparte las claves económicas externas y de revisión. Recalibrar tamaños con esas claves finales.

## Sesiones de base de datos

La ocupación media de sesiones del writer es la suma de tasa por tiempo medio de posesión de conexión, incluido el commit. Excluir el tiempo previo a obtenerla. Las solicitudes en curso y las conexiones abiertas al proxy son métricas distintas.

| Media para aceptar / liquidar | Aceptación | Liquidación | Sesiones ocupadas | Con 30 % adicional |
|---|---:|---:|---:|---:|
| 3 / 5 ms | 36 | 50 | 86 | 112 |
| 5 / 8 ms | 60 | 80 | 140 | 182 |
| 10 / 16 ms | 120 | 160 | 280 | 364 |
| 20 / 32 ms | 240 | 320 | 560 | 728 |

**Escenario elegido con CDC.** A 5 y 8 ms de ocupación, más 2.400 lecturas de respaldo/s de 2 ms como techo, se esperan 144,8 sesiones medias. Con 30 % de margen y redondeo por carga son 78 + 104 + 7 = 189. Agregar pagos, coordinación y otras cargas medidas. El ejemplo anterior de unas 192 incluía confirmaciones por polling. La [prueba de interferencia y política de despacho](control-writer.md) separa estas estimaciones de los límites de concurrencia reales.

Los tiempos son supuestos que se validan con la aplicación desplegada. El margen de la tabla es una hipótesis de ensayo. AWS recomienda [margen sobre el máximo observado](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy-connections.html). Ajustar con DatabaseConnectionsBorrowLatency, MaxDatabaseConnectionsAllowed y [sesiones fijadas](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy-pinning.html). Limitar el paralelismo de workers y las consultas de respaldo. Probar distintos límites de sesiones para encontrar la saturación antes de subir max_connections.

## Evidencia y reproducción

1. En una base de ensayo vacía con PostgreSQL 16, ejecutar [capacidad.sql](capacidad.sql) con autocommit. Crea el esquema sizing y mide 50.000 apuestas sobre 25.000 wallets con un commit por operación. Consulta pg_table_size, pg_indexes_size y diferencias de LSN. El outbox se mide antes y después de marcar 200.000 eventos. El ensayo debe ser exclusivo, ya que el LSN incluye toda la instancia.
2. En otra base de ensayo o con el esquema sizing_mix libre, ejecutar `node carga-local.cjs` con pg 8 disponible y WALLET_TEST_DSN apuntando a la base de ensayo. El [generador](carga-local.cjs) adapta el procedimiento anterior a rangos disjuntos. Precarga 60.000 apuestas y ejecuta seis sesiones de aceptación y cinco de liquidación, cada una con 12.000 transacciones. Los esquemas de laboratorio se conservan para inspección hasta retirar la base de ensayo.
3. Desde specs, ejecutar `node dimensionar.cjs` para recalcular con los tamaños de la muestra. Por ejemplo, `node dimensionar.cjs 550 12000 10000 10 16` duplica los tiempos de ocupación del caso central. Actualizar las constantes de [la calculadora](dimensionar.cjs) si se modifica el esquema.

**Resultado local.** PostgreSQL 16.16, una instancia, socket Unix y una corrida de 2,831 segundos. Se confirmaron 72.000 aceptaciones y 60.000 liquidaciones, unas 25.433 y 21.194 por segundo. Se verificaron 132.000 apuestas, 60.000 liquidadas, 384.000 eventos y 720.000.000 centavos reservados. La medición comienza al enviar las once llamadas y termina al completar la última. Cada procedimiento realiza commits internos, sin viaje de red por transacción.

El ensayo mide escritura de un camino exitoso simplificado. Usa datos pequeños, usuarios uniformes, pocas claves de mercado y un ID sintético para intención y apuesta. Omite búsqueda real de rangos, confirmación del outbox durante la carga mixta, reintentos, réplicas, proxy, tráfico de saldos y expiraciones. No determina la capacidad sostenida ni el p99.

**Prueba de decisión.** Repetir la [prueba mixta](latencia.md) con base envejecida, publicación por CDC, múltiples ciclos de checkpoint y autovacuum y conmutación de primario. Medir tiempos de conexión, locks, CPU, I/O, WAL, lag y recuperación. Comparar [tres tasas de liquidación](tasas.md) con 12.000 aceptaciones/s. Probar aparte 15.600 y 13.000/s como margen de ingeniería sobre la referencia. Si un mercado requiere más volumen para sostener la fase de esfuerzo, agregar otro mercado precargado. Para 10× la ráfaga, solo aceptación ya demanda 120.000/s. Repetir con liquidación fija y con mercados concurrentes antes de elegir el número de escritores.
