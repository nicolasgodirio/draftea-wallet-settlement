# Qué tasa de liquidación habilitar

**Probaría 12.000/s como objetivo operativo.** Mantendría 10.000/s como referencia para los cálculos de la entrega y 13.000/s como prueba de estrés. Ninguna tasa está certificada en AWS. El límite global se elige antes del partido según la última prueba representativa y se reduce si peligra la aceptación.

El ensayo local de tasas corresponde al diseño previo. Para aislar el costo del cambio de estado, ver [C1](c1/README.md). Repetir la mezcla completa con C1 en AWS.

## Tiempo disponible

Un mercado con 500.000 apuestas, 10 s iniciales sin avance y tasa útil constante. El reloj arranca con el [primer resultado válido](revisiones.md). El tiempo al 95 % es 10 + 475.000 / tasa útil. Solo cuentan primeras liquidaciones confirmadas. El 100 % debe llegar en 300 s.

| Objetivo/s | 95 % | Margen hasta 60 s | 100 % ideal | Fracción mínima útil del objetivo en los 50 s |
|---:|---:|---:|---:|---:|
| 10.000 | 57,50 s | 2,50 s | 60,00 s | 95,00 % |
| 12.000 | 49,58 s | 10,42 s | 51,67 s | 79,17 % |
| 13.000 | 46,54 s | 13,46 s | 48,46 s | 73,08 % |

El primer incremento compra **7,92 s** y el segundo **3,04 s**. A 12.000/s se toleran hasta 20,42 s equivalentes de falta de avance en el primer minuto, incluidos los 10 s iniciales. Los reintentos, los rangos incompletos y la rampa consumen ese margen. Una sola apuesta trabada puede romper el segundo plazo.

Con el [control de despacho](control-writer.md) simulado desde el segundo 10, una alerta de 12 s a partir del segundo 20 baja el techo a 8.000/s. Tras dos ventanas sanas se recuperan 500/s por segundo. El 95 % llega a los **60,40 / 55,08 / 53,27 s** respectivamente. Con una pausa de 1 s en su lugar y reinicio a 5.000/s llega a los **62,25 / 55,96 / 53,77 s**. La simulación supone reacción inmediata y capacidad SQL suficiente. Medir el trabajo que sigue en curso tras recortar.

## Costo de capacidad sobre un solo writer

En las tres variantes se ofrecen 12.000 aceptaciones/s y 240.000 lecturas/s. La [proyección](dimensionamiento.md) usa 5 y 8 ms de ocupación de conexión por aceptación y liquidación. Los valores corresponden a la superposición de ambos flujos principales.

| Liquidaciones/s | Transacciones/s | Filas/s | WAL MB/s | Sesiones medias de escritura | Subtotal de sesiones para ensayo | Eventos/s | CDC con 30 % extra |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 10.000 | 22.000 | 170.000 | 63,07 | 140 | 189 | 44.000 | 57.200 |
| 12.000 | 24.000 | 184.800 | 68,27 | 156 | 210 | 48.000 | 62.400 |
| 13.000 | 25.000 | 192.200 | 70,87 | 164 | 221 | 50.000 | 65.000 |

A 12.000/s el writer procesa 9,1 % más transacciones que en la referencia y ocupa 16 sesiones medias adicionales. A 13.000/s se agregan otras ocho. El subtotal suma 78 para aceptación, 104/125/136 para liquidación y siete para respaldo de saldo, con 30 % sobre medias redondeando por flujo. Añadir pagos, administración, CDC y coordinación y medir máximos reales antes de configurar el proxy. Repetir la prueba de Redis con 22.000/24.000/25.000 actualizaciones/s y la misma distribución desigual de lecturas.

## Qué ocurrió con el p99 de aceptación

[Resultados sin filtrar](tasas.csv) en PostgreSQL 16.16 local. Tras un calentamiento, cuatro rondas intercaladas por perfil, cada una con 24.000 aceptaciones programadas en dos segundos, 12 sesiones de aceptación, 32 de liquidación y 25.000 wallets compartidas. Los p99 se calculan por corrida. La mediana resume las cuatro corridas. La última columna muestra el peor p99 desde el instante programado.

| Liquidaciones programadas/s | Mediana p99 desde inicio SQL hasta commit | Mediana p99 con atraso | Peor p99 con atraso |
|---:|---:|---:|---:|
| 0 | 1,03 ms | 4,10 ms | 657,98 ms |
| 10.000 | 1,35 ms | 44,03 ms | 216,41 ms |
| 12.000 | 1,50 ms | 19,07 ms | 91,52 ms |
| 13.000 | 2,50 ms | 175,51 ms | 761,49 ms |

La mediana interna subió con la carga. La demora acumulada fue muy variable incluso en el control. En la peor corrida a 13.000/s solo 15.445 de las 24.000 aceptaciones terminaron dentro de los dos segundos. La muestra es insuficiente para concluir que 12.000/s mejora la latencia frente a 10.000/s. Faltan red, Lambda, RDS Proxy, replicación Multi-AZ y el resto del tráfico. **El p99 de servidor de PlaceBet sigue pendiente de medición.**

## Cómo fijar y validar el techo

- Repartir 10/12/13 concesiones por ventana de 100 ms entre los dos coordinadores. Cada rango completo contiene 100 apuestas. Mantener 150 en vuelo como límite global. Por la relación entre concurrencia y tasa, el tiempo medio máximo desde la concesión hasta liberar el cupo es 1,500/1,250/1,154 s. A 1,3 s se necesitarían 130/156/169 cupos. En ese caso optimizar el recorrido o bajar la tasa y volver a medir antes de ampliar la concurrencia.
- A 1 s de ejecución y un mensaje por invocación se requieren 100/120/130 entornos concurrentes y al menos 10/12/13 [lectores de SQS](https://docs.aws.amazon.com/lambda/latest/dg/with-sqs.html). Para 12.000 y 13.000/s preparar 15 lectores desde el inicio y 150 entornos. Dejan 25 % y 15,4 % sobre la demanda ideal, respectivamente. Comprobar duración y tasa real desde cola inactiva.
- Ejecutar la [prueba mixta](latencia.md) en AWS con control sin liquidación y tres repeticiones por perfil. Comparar p99 servidor, errores técnicos, retraso de conexión, locks, CPU, escritura de WAL, atraso de CDC y cobertura por segundo. Registrar el efecto de limitar al alcanzar 300 ms y pausar a 350 ms. Calibrar ambos umbrales con la demora de reacción.
- Exigir en cada corrida carga ofrecida completa, p99 servidor < 400 ms, 475.000 primeras liquidaciones en 60 s y 500.000 en 300 s. Seguir la disponibilidad mensual por separado. Si 12.000 falla, usar 10.000 solo si pasó los mismos criterios. Si ningún perfil pasa, declarar el riesgo de incumplimiento, investigar el recurso saturado y repetir. No compensar el atraso forzando el writer.

## Incremento mensual en USD

El [presupuesto híbrido](costos-hibrida.md) ya cubre 15 lectores durante 720 h y 150 entornos preparados durante 75 h. Con 1.425,6 millones de apuestas al mes y el mismo tiempo de ejecución por rango, los tres perfiles procesan los mismos mensajes en menos o más segundos de pico. **El incremento sobre USD 24.556,95 es cero si la infraestructura actual soporta la carga** y no aumentan reintentos, duración, transferencia ni capacidad contratada.

- Frente a mantener 12 lectores todo el mes, activar tres adicionales durante 75 h suma USD 2,08 y durante 720 h suma USD 19,98. Ambos escenarios están dentro del techo presupuestado.
- Para conservar al menos 20 % de holgura a 13.000/s se podrían preparar 16 lectores y 160 entornos. Un lector extra todo el mes cuesta USD 6,66 y diez entornos ARM de 1 GiB durante 75 h suman USD 9,00. Total extra de USD 15,66. Revalidar el límite en vuelo antes de aprovecharlos.
- Si el cuello está en CPU del writer, ensayar el cambio de db.r6gd.8xlarge a db.r6gd.12xlarge. El escenario del modelo con proxy para tres nodos suma USD 4.680 al mes. No aplicar ese incremento por defecto. Una wallet muy disputada puede seguir serializando los commits.

Reproducir las tablas con `node specs/tasas.cjs` y las alertas con `node specs/control-writer.cjs`. Para obtener nuevas muestras usar `node specs/mezcla-writer.cjs --tasas` con pg 8 y `WALLET_TEST_DSN` de una base PostgreSQL 16 exclusiva y desechable con WAL lógico. Conservar los resultados nuevos aparte. Las [tarifas](tarifas-aws.csv) son las del mismo modelo de costos.
