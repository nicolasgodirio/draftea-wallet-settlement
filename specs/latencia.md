# Validación de carga en AWS

**Estado.** El [ensayo local](fargate/README.md) mide procesos aislados y carga directa de SQL. La prueba de extremo a extremo en AWS está pendiente. Usar el monolito Go en Fargate detrás del ALB con los nueve perfiles, base envejecida, telemetría, TLS, Redis, CDC y tamaños reales. Guardar versiones, esquema, réplicas, distribución por zona, cuotas, IP, pools, límites y expiraciones.

Comparar en ejecuciones separadas acceso por RDS Proxy y directo a la misma clase de writer, con idéntico estado inicial y presupuesto de sesiones. Forzar promoción real, renovación de conexiones y despliegue solapado. Medir error, espera, sesiones fijadas, tiempo hasta decisión recuperable y continuidad del slot. Mantener el proxy hasta validar ambas rutas.

Preparar las tareas y verificar cuotas y salud por zona antes de la ráfaga. Incluir una corrida con pérdida de un tercio de capacidad y una con redistribución desigual.

## Ejecución

1. Precargar 500.000 apuestas abiertas en un mercado. Generar apuestas nuevas en otros mercados con cotizaciones válidas, fondos suficientes y usuarios que también reciban liquidaciones. Usar una semilla fija. Incluir una corrida con concentración de escrituras en pocas wallets.
2. Mantener 4.000 apuestas/s y 80.000 consultas/s por cinco minutos. Elevar de golpe a 12.000 y 240.000 durante 60 s. Volver al nivel anterior durante otros cinco minutos. Generar a tasa fija sin esperar la respuesta anterior. Invalidar la corrida si el generador no sostiene la tasa. Reportar intentos, aceptaciones y reintentos por separado.
3. Al inicio de la ráfaga publicar el primer resultado completo del mercado precargado y marcar ese instante en el generador. Incluir demora de ingreso, persistencia, enumeración, concesiones, arranque, transacciones y reintentos. Comparar con una corrida sin liquidación.
4. Repetir en corridas separadas con pérdida de un consumidor a mitad de trabajo, duplicados, caída de la tasa de acierto de caché y fallos de retiros. Verificar la recuperación, el aislamiento de aceptación y que ninguna apuesta se contabilice dos veces. Repetir tres veces por variante ensayada y publicar cada corrida.
5. Partir de un período sin trabajo con 24 tareas de liquidación. Medir recepción, T1, drenaje, publicación, descubrimiento, primer rango y primer efecto. Matar el ingreso tras T1 y un worker tras 37 commits. Verificar que el vencido no avance la nueva generación. Incluir IDs dispersos, varios mercados y pérdida de zona.
6. Inyectar v2 después de 250.000 primeras liquidaciones, reentregar v1 y medir la demora de relevo. Repetir con dos contenidos de la misma versión durante una operación en vuelo. Exigir cero nuevos efectos de la versión en disputa tras su bloqueo y reanudar con resolución oficial. Probar pausas de 3 y 40 s. Contabilizar todo incumplimiento. Separar la [simulación con v2 al segundo 35](revisiones.md) del momento que resulte en AWS.
7. [Medir interferencia](control-writer.md) a 12.000 apuestas/s sin liquidación, con despacho regulado y con trabajo disponible sin cadencia bajo el mismo límite de concurrencia. Comparar la diferencia del p99 de PlaceBet, timeouts, sesiones ocupadas y primeras liquidaciones útiles. Barrer los cupos de conexión y la tasa de 80, 95, 100, 120 y 130 rangos/s en corridas independientes. Probar aparte el margen del 30 % sobre la referencia elevando ambas cargas a 15.600 aceptaciones y 13.000 liquidaciones/s con capacidad adicional. Inyectar señales vencidas y presión de 3 y 12 s. Registrar el retraso hasta frenar los workers y hasta recuperar el ritmo.

8. Concentrar 20 % del flujo en cuatro wallets y 80 % en una sola. Separar los errores del resto. Comparar ausencias periódicas, aleatorias y por shard, lecturas con secuencia insuficiente y ráfagas de una misma clave. Contar respuestas degradadas, recargas SQL y regresiones de sesión.

## Criterios

- **Aceptación.** Medir desde el ingreso al balanceador hasta que comienza a enviar la respuesta, con la transacción confirmada. Calcular p99 sobre las duraciones completas por solicitud en cada fase y desglosar los primeros diez segundos de la ráfaga. Exigir menos de 400 ms. Separar aceptaciones y rechazos de negocio. Desglosar ingreso HTTP, espera de pool, bloqueos, ejecución SQL y commit para explicar el resultado. Evitar sumar percentiles parciales.
- **Disponibilidad.** Como supuesto, contar decisiones válidas sobre solicitudes elegibles durante eventos en vivo. Las limitaciones de tasa, los errores técnicos, los timeouts y las cuotas vencidas por espera interna cuentan como fallos. En 720.000 solicitudes válidas, 360 fallos equivalen al 0,05 %. Usar ese límite como control de la ráfaga. Medir el 99,95 % real durante toda la ventana de eventos acordada. Conciliar contadores del generador, balanceador y aplicación porque los [logs del ALB](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-access-logs.html) pueden omitir solicitudes.
- **Liquidación.** Contar la primera liquidación de cada ID al cierre. Exigir 475.000 en 60 s y 500.000 en 300 s. Con 10 s sin progreso se necesitan 9.500/s. A 10.000/s constantes el 95 % llega en 57,5 s y el total en 60 s. Informar cobertura vigente en ambos cortes, convergencia desde cada corrección, cobertura al relevo, tiempo en disputa y exposición. Conciliar contra el conjunto de cierre, los asientos y los eventos. Los ajustes nunca incrementan la cobertura inicial.

Aplicar la [definición de disponibilidad mensual en vivo](../docs/operations.md) y repetir el perfil con los [fallos controlados](resiliencia.md). Registrar por separado la vuelta del writer, la recuperación de la API y el drenaje de pendientes. Una prueba corta solo estima el impacto sobre el presupuesto mensual.

## Decisión

Validar con [nueve shards](redis-capacidad.md) y probar seis como optimización posterior. Conservar tasas reales, histogramas, errores, trazas, esperas y tiempos de las apuestas 475.000 y 500.000. Investigar el primer recurso saturado antes de elevar cupos.
