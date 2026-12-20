# Capacidad del writer y despacho fijo

**Decisión.** Preparar 24 tareas de Settlement con diez puestos de ejecución cada una. Doce rangos de hasta 100 apuestas por ventana de 100 ms entre toda la flota, con 150 concesiones vigentes como máximo. El techo nominal es 12.000/s para el conjunto de mercados. El ritmo real depende de la duración de cada rango y de cuántos intentos terminen en primeras liquidaciones. Dos ventanas contiguas admiten ráfagas. Medir esa concentración.

El [protocolo de concesión](tareas/05-despacho.md) evita un coordinador permanente. Cada réplica pide solo lo que puede ejecutar. Soltar el lock de presupuesto antes de tomar una wallet. Revalidar el token del rango y el estado del mercado según [C1](../docs/decisions/003-concurrencia.md) en cada operación. El fin de una concesión no deshace pagos confirmados.

## Un cupo para todos los mercados

Ejecutar `node specs/control-writer.cjs`. Estimaciones optimistas con mercados de 500.000 apuestas, 10 s de preparación, distribución equitativa entre cierres simultáneos y ningún ajuste o reintento. La pausa adicional se supone íntegra antes de empezar. Los tiempos son desde el resultado. La cobertura real se mide por ID y por mercado.

| Cierres | Pausa adicional | Ritmo necesario para 95 % | Primeras al minuto, total | Tiempo al 95 % | Tiempo al 100 % |
|---:|---:|---:|---:|---:|---:|
| 1 | 0 s | 9.500/s | 500.000 | 49,58 s | 51,67 s |
| 2 | 0 s | 19.000/s | 600.000 | 89,17 s | 93,33 s |
| 10 | 0 s | 95.000/s | 600.000 | 405,83 s | 426,67 s |
| 1 | 35 s | 31.667/s | 180.000 | 84,58 s | 86,67 s |

**Dos cierres máximos ya incumplen el primer plazo.** Con reparto parejo cada uno recibiría 300.000 al minuto. Con diez quedan 1.520.000 sin pagar a los cinco minutos. Ni priorizar un mercado ni agregar workers resuelve el déficit agregado si el writer sigue limitado. Acordar el máximo concurrente con Draftea. Si debe cubrir dos, validar al menos 19.000 primeras/s más margen, revisar el writer y redimensionar también CDC y proyección antes de comprometer ese plazo.

Distribuir rangos de primeras liquidaciones según plazo y demanda restante, con turnos por mercado a igual vencimiento. Reservar turnos para pendientes antiguos y usar sobrantes para ajustes. Cada segundo calcular por mercado el máximo de cero, primeras faltantes hasta el 95 % divididas por segundos hasta 60 y faltantes totales divididas por segundos hasta 300. Retirar cada plazo vencido después de registrar el resultado. Alertar si la suma supera el ritmo útil o si un mercado deja de avanzar. El cálculo informa riesgo, no cambia la tasa.

## Presupuesto de conexiones

Para estimar ocupación multiplicar intentos/s por tiempo medio con conexión, incluyendo locks y commit. Probar margen del 30 % por carga, redondeado hacia arriba.

| Carga | Tiempo supuesto | Media | Con margen |
|---|---:|---:|---:|
| 12.000 aceptaciones/s | 5 ms | 60 | 78 |
| 12.000 liquidaciones/s | 8 ms | 96 | 125 |
| 2.400 respaldos/s de ensayo | 2 ms | 4,8 | 7 |

Son 210 sesiones de ensayo antes de pagos, control, mantenimiento y administración. No fijar max_connections con esta suma. Si ambas escrituras duplican su tiempo, la demanda sube a 413 y 150 puestos a 16 ms solo sostendrían 9.375 efectos/s. Medir conexiones físicas y fijadas, préstamos de RDS Proxy, reintentos, CPU, disco, locks y WAL.

Los límites cliente ilustrativos de 36 × 5 para PlaceBet, 24 × 10 para Settlement y 360 × 1 para respaldo sumarían 780 conexiones antes de despliegues. Abrir respaldo bajo demanda. Preservar un pool para Markets y límites independientes por perfil. Durante una promoción detener operaciones inciertas, recuperar por intención y conciliar antes de habilitar nuevos efectos. Conservar el reloj original.

## Por qué dejamos fuera la regulación automática

En el [control fijo](fargate/README.md) hubo 0 y 438 fallos de 720.000 intentos con 30 conexiones de aceptación. El ensayo exploratorio con regulación por espera de pool a intervalos de 100 ms dio 3.698 y 0 fallos con esas mismas conexiones. El 95 % se alcanzó en 60,30 y 50,54 s. Hubo compilaciones simultáneas en la primera corrida. Los datos no aíslan el efecto del regulador. Con 15 conexiones el regulador tardó 70,42 s al 95 %. Conservamos un [resumen de las tres corridas](fargate/protecciones/regulador-descartado.csv) como antecedente. El regulador quedó fuera de los scripts de reproducción.

Mantener fijo el perfil elegido antes del evento. Alertar por espera, fallos, p99 o plazos en riesgo. Una pausa de seguridad por disputa o writer incierto sigue siendo obligatoria. Reconsiderar automatización si el techo fijo ya validado degrada repetidamente la aceptación y pruebas alternadas reproducibles demuestran una mejora en errores y latencia sin incumplir **ninguno** de los plazos. Exigir recuperación ante señales perdidas. Comparar los [otros perfiles fijos](tasas.md) con el mismo presupuesto SQL.

El [ensayo histórico de interferencia](mezcla-writer.csv) anterior a C1 compara aceptación sola, cadencia fija (etiqueta regulado) y trabajo libre. El script de cálculo verifica sus medianas. La prueba actual de referencia es la de Fargate local.
