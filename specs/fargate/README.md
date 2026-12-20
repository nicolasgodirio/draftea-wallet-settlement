# Capacidad del monolito Go en contenedores locales

**Evidencia local.** El laboratorio aislado usa las [funciones C1](../../src/README.md) de la entrega. Ver [protocolo para AWS](../latencia.md) y [dimensionamiento estimado](../costos.md). Los resultados guardados corresponden a la corrida de decisión, anterior a integrar los scripts. Los tiempos pueden variar entre máquinas.

## Protecciones adoptadas

[Mediciones originales](protecciones/) y [repetición](protecciones/repeticion/) en contenedores locales. Desde este directorio, ejecutar `python3 protecciones.py` y `python3 protecciones.py protecciones/repeticion` para cotejar las dos muestras. Para generar otra, ejecutar `bash reproducir.sh protecciones` con los requisitos de abajo.

**Apuestas.** Cuatro series de 8 s a 1.000/s, tres pools de cinco conexiones y commit_delay de 5 ms. El 80 % apunta a la misma wallet. En p2 y p3 cada proceso admite una operación y una en espera por wallet antes del pool. El resto recibe un error reintentable. La espera comparte 350 ms con la adquisición. p1 y p4 son controles sin protección.

| Confirmaciones en las dos series originales por variante | Otras wallets | Wallet caliente | p99 de éxitos de otras wallets por serie |
|---|---:|---:|---:|
| Sin límite | 451 / 3.200 | 2.333 / 12.800 | 359,68 y 359,16 ms |
| Con límite | 3.200 / 3.200 | 2.255 / 12.800 | 14,62 y 10,60 ms |

La protección redistribuye capacidad y sigue dejando fallos en la wallet caliente. Los errores cuentan para disponibilidad. La repetición volvió a confirmar 3.200 de 3.200 en las demás wallets. En ambas muestras se cotejaron decisiones, saldos, secuencias y deadlocks. Se ejercitó SQL directo. Falta medir el efecto con las 36 réplicas de PlaceBet.

**Lecturas.** Errores en 10.000 GET por variante a 1.000/s. Las tres variantes se ejecutaron en paralelo. El control espacia seis consultas SQL por segundo. La segunda comparte recargas en curso por wallet con ventanas móviles de seis inicios por segundo y dos por 100 ms por proceso. La elegida espera además 6 ms antes de consumir un permiso. Cada solicitante verifica su propia versión mínima.

| Ausencias simuladas | Espaciado | Compartir | Compartir y esperar 6 ms |
|---|---:|---:|---:|
| 46 pseudoaleatorias | 22 | 8 | 8 |
| 10 grupos de cinco sobre la misma wallet | 40 | 21 | 0 |
| Todas, wallets distintas | 9.940 | 9.940 | 9.940 |

La espera beneficia lecturas repetidas y añade demora en un fallo de caché. El ensayo de ausencias totales mide el límite de respaldo con Redis accesible. Un failover real también puede consumir tiempo de red.

## Línea de base anterior a las protecciones

| Carga concurrente con liquidación | Primeras 475.000 | Total 500.000 | Fallos de aceptación | p99 de éxito |
|---|---:|---:|---:|---:|
| HTTP 500 POST/s y 1.000 GET/s, 70 s | 39,66 s | 41,77 s | 0 de 35.000 | 7,53 ms |
| Directo SQL 12.000/s, 15 conexiones, 60 s | 39,96 s | 42,06 s | 13.347 de 720.000 | 352,21 y 351,37 ms |
| Directo SQL 12.000/s, 30 conexiones, 60 s | 41,14 s | 43,27 s | 0 de 720.000 | 301,35 y 69,18 ms |

Los dos p99 SQL son por mitad de 30 s. No incluyen errores ni transporte HTTP. En la segunda fila falla 1,85 % por adquisición. En la tercera el p99 de espera alcanza 298,65 ms. Medir desde el ALB antes de afirmar que se cumple el p99 de 400 ms. No hubo 240.000 GET/s concurrentes.

**[Repetición completa](repeticion/).** Al integrar los scripts se volvió a ejecutar el laboratorio. Con 15 conexiones se perdieron 12.056 de 720.000 intentos. Con 30 hubo **438 fallos** (0,061 %) y p99 SQL de 137,53 y 350,25 ms por mitad. El 95 % se alcanzó en 42,12 s y el total en 44,45 s. El límite ilustrativo de 360 fallos por ráfaga se superó, aunque las verificaciones contables pasaron. La capacidad de aceptación sigue abierta. El SLO mensual no se deduce de esta muestra. La consulta adicional de desglose por wallet solo está en la primera carpeta. Ejecutar `python3 comprobar.py repeticion` para la segunda muestra.

**Rangos.** Tres contenedores con diez slots, 5.000 rangos y un máximo de doce por ventana de 100 ms. En cada corrida grande con 500.000 ganadoras, un worker cayó tras 37 commits. La reasignación reconoció 37 duplicados, sin doble pago ni divergencia de diario. Se verificó rechazo de un token viejo después de terminar. Se midió desde la recepción SQL hasta los commits de efectos. En heavy hubo 2.173 reclamos y 5.000 finalizaciones de rango en unos 44 s. La validación de token por apuesta también consume recursos. No se aisló ese costo ni se comparó contra una cola real. Una tarea de diez slots procesó 25.000 apuestas en 20,62 s con commit_delay de 5 ms, p99 de 847 ms por rango. No reproduce una réplica síncrona.

**HTTP.** Una tarea de 2 vCPU y 4 GiB por API. En 70 s el p99 de GET fue 2,75 ms sobre 70.000 lecturas. CPU media aproximada de aceptación y lectura 5,7 % y 7,3 % de su cuota. RSS máximo 18,3 y 18,1 MiB. Hubo 350 ausencias periódicas sin limitador. Las cinco pruebas de diez segundos llegaron a 2.000 POST/s y 4.000 GET/s sin errores. Usamos firmas de prueba, JSON, respuesta reducida de aceptación y snapshots de otras wallets con secuencia artificial. El proyector de 1 vCPU y 2 GiB envió 304.000 escrituras en 75,98 s a un Redis local. Faltan TLS, Kafka, offsets, Redis Cluster, tráfico interzona y las rutas completas de sesión y pagos.

**Puntos de saturación.** A 1.000/s con 5 ms de commit_delay, 20 % sobre cuatro wallets dio 8.000 éxitos. Con 80 % en una wallet quedaron 1.382 éxitos y 6.618 errores. Solo se confirmaron 251 de los 1.599 intentos de otras wallets (uno de los 1.600 del grupo uniforme también cayó en la wallet caliente). Con seis recargas SQL/s por proceso, 50 ausencias espaciadas pasaron. De 46 pseudoaleatorias fallaron 22. Con todos los GET ausentes se rechazaron 9.940 de 10.000. Son ensayos de aceptación y lectura separados. Redis respondió con claves ausentes, sin promoción real. Las secuencias sintéticas caben en 53 bits. El script de proyección del ensayo no valida bigint arbitrario. La [prueba del contrato](../lecturas-saldo.md) trata ese requisito por separado.

**Resiliencia.** Al redistribuir 1.000/s de tres pools de cinco conexiones a dos, hubo cero errores. Al terminar 14 sesiones SQL hubo 12 errores de 8.000 intentos. Se verificaron 7.988 aceptaciones. La reconexión fue al mismo servidor. No se perdió una zona ni se promovió RDS. Mantener RDS Proxy hasta comparar ambos accesos con failover.

**Límites.** Un solo mercado a liquidar, IDs consecutivos, una revisión y un usuario SQL de prueba. Sin control adaptativo en este escenario. Las [carreras de C1](../c1/README.md) son independientes. Quedan pendientes múltiples mercados y revisiones, IDs dispersos, colisiones de wallets con liquidación, roles restringidos y la carga completa en AWS.

## Repetición

Se usaron Docker Desktop Linux ARM64 con 10 CPU y 8 GiB para todo el laboratorio, Go 1.26.3 y Node. Hacen falta Docker en ejecución, Bash, Go ≥ 1.25 y Python 3, y acceso a las imágenes postgres:16-alpine y redis:7.2-alpine y dependencias de Go. Desde este directorio, verificar primero la evidencia. La repetición copia el SQL de src y los ejecutables de prueba a un directorio temporal nuevo e imprime su ubicación.

```sh
python3 comprobar.py
bash reproducir.sh
node ../costos.cjs
```

En x86-64 se puede ejecutar ARCH=amd64 bash reproducir.sh. Los resultados dependen del host y las versiones. El script emplea una red interna c1lab762 sin puertos publicados, PostgreSQL temporal con trust y Redis sin persistencia. Reserva los nombres c1db762, c1redis762, c1bets762, c1read762 y c1pay762. Elimina los contenedores de la prueba y su red al terminar. No usa la base del proyecto. Si se interrumpe la inicialización, revisar los nombres antes de ejecutar bash run.sh down. La prueba corta las conexiones de la aplicación sintética probep5b y mata un worker de prueba en cada escenario de rangos. El SQL requiere privilegios del usuario de laboratorio para inyectar fallos. Los permisos de producción son una propuesta de diseño.

## Salidas

- web.csv, mixed-*.csv y fallback.csv incluyen etiqueta, operación, tasa, segundos, uno de cada N ausentes (negativo para distribución pseudoaleatoria), solicitudes, errores, éxitos ≥400 ms, éxitos por segundo dentro de ventana, duración, p95 y p99 de éxito en ms, retraso p99 del generador en ms y contadores inicial y final. El tiempo va desde el instante programado hasta leer y verificar la respuesta. RSS es el máximo histórico del proceso. Los campos de CPU y espera del pool son acumulados.
- pressure.log y *-bets.log usan dos mitades por corrida. Las columnas son etiqueta, patrón, mitad, conexiones por pool, tasa total, commit_delay en µs, éxitos, errores, éxitos ≥400 ms, éxitos/s dentro de ventana, p95, p99, p99 de adquisición, p99 del generador en ms y segundo del último error según el instante programado. audit compara confirmaciones en SQL con los éxitos reportados. La espera de adquisición vence a los 350 ms desde la emisión prevista. Una vez asignada la conexión se espera la decisión. No se reintenta automáticamente.
- mix.log, heavy.log, wide.log y slots.log resumen la ejecución. verify.sql indica rangos, generaciones y terminados, tiempos por rangos, intento con token viejo, efectos, decisiones incorrectas, outbox por revisión, wallets divergentes y deadlocks. evidencia-*.log mide tiempos con el timestamp del commit del efecto y controles de diario y outbox. Los minutos se miden desde la recepción SQL, con procesos calientes. Los segundos de elapsed de los workers abarcan además espera de inicio y salida.
- La variante de 25.000 usa un rango por cada 100 y una apuesta por wallet. Las tres de 500.000 usan 20 por wallet. El fixture simplifica el contrato de eventos y las claves de negocio. El generador HTTP y los generadores SQL son distintos.
- La corrida original se hizo por etapas. Se consolidaron los programas en un solo binario y los comandos en reproducir.sh. Una primera inyección de desconexión canceló también al observador y se descartó. Se corrigió aislando antes los PID de la prueba y se repitió con el prefijo p5b. El total de outbox del primer entorno incluye actividad parcial de ese ensayo. En heavy la verificación SQL se ejecutó aparte luego de un error en el envoltorio de Bash. Los dos escenarios de carga grande usan bases independientes. Conservar los registros por separado.

Para contrastar las cifras guardadas se puede ejecutar `python3 comprobar.py`. Desde el directorio temporal, `python3 comprobar.py .` verifica la cobertura y muestra las nuevas cifras.
