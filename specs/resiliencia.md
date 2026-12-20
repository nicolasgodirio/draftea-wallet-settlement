# Disponibilidad de PlaceBet durante un partido

## Decisión y alcance

Elegimos un único writer RDS PostgreSQL Multi-AZ DB cluster. El [objetivo mensual](../docs/operations.md) incluye solo intentos elegibles en vivo. En cada mes calendario UTC el límite de errores es la parte entera de los intentos divididos por 2.000. Los contadores por partido y minuto ayudan a detectar incidentes. La frecuencia y el impacto reales de fallos determinan el cumplimiento.

Con las 30 ventanas de seis picos del presupuesto, una única caída de 35 s durante un pico deja el mes en 99,95581 %. Dos caídas iguales lo dejan en 99,91162 %. Antes de eventos especiales, comparar el margen proyectado con la pérdida simulada, revisar el estado de las réplicas y del slot y confirmar capacidad y guardia. Si el margen es insuficiente, escalar el riesgo y aplazar cambios no esenciales.

| Variante | Evidencia sobre recuperación | Complejidad adicional |
|---|---|---|
| RDS PostgreSQL Multi-AZ DB cluster | AWS indica [menos de 35 s típicos](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/multi-az-db-clusters-concepts-failover.html). Medir el retraso de las réplicas bajo la carga de escritura. | Baja respecto del diseño actual. Un proxy, una ruta de escritura y un conector. Comprobar la posición del [slot copiado asincrónicamente](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_MultiAZDBCluster_LogicalRepl.html) tras cada promoción. |
| Aurora PostgreSQL con réplicas en otras zonas | AWS indica [recuperación habitualmente en menos de 60 s y a menudo en menos de 30 s](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Concepts.AuroraHighAvailability.html). El almacenamiento distribuido sigue detrás de un writer. | Baja a media. Definir prioridades y dimensionar las réplicas candidatas para el pico. Revalidar rendimiento, compatibilidad de CDC y comportamiento tras promoción. El modelo contable se conserva. |
| Varios clústeres independientes por grupos de wallets | Cada grupo utiliza uno de los motores anteriores. Una promoción aislada afecta al tráfico de ese grupo si todos los recursos compartidos siguen sanos. | Alta. Enrutamiento, cierres y revisiones distribuidos, migraciones, conexiones, publicación y recuperación por grupo. Una partición SQL dentro de un solo clúster comparte el writer. |

Los tiempos publicados son referencias operativas distintas. La comparación que decide es cuántos intentos pierden los usuarios **con el mismo fallo inyectado**. [RDS Proxy](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy.howitworks.html) conserva conexiones inactivas y encola solicitudes, pero puede cancelar transacciones en curso. El tiempo de espera consume latencia y vigencia de la cuota.

## Sensibilidad si se exigiera 99,95 % en cada partido

Ejecutar `node specs/disponibilidad.cjs` desde la raíz. El [modelo](disponibilidad.cjs) evalúa un evento ilustrativo de 2 h a 4.000/s con un minuto a 12.000/s en reemplazo de la tasa normal. Asignamos ese tráfico al partido bajo estudio. En producción calcularlo para cada partido, incluso cuando coincidan varios.

De 29.280.000 intentos elegibles se pueden perder 14.640. Durante el pico, si falla el 100 % de las solicitudes de los grupos afectados, el límite es **12.000 × segundos × fracción afectada + otros errores ≤ 14.640**. Para tasas variables sumar pérdidas por intervalo. Contar también solicitudes en vuelo perdidas y fallos al drenar la cola. La fracción se mide sobre las apuestas del evento en ese intervalo, aunque la distribución de wallets sea uniforme.

| Interrupción visible en pico | Máximo tráfico afectado sin otros errores | Mínimo de bases uniformes | Mínimo con concentración y otros fallos |
|---:|---:|---:|---:|
| 5 s | 24,40 % | 5 | 7 |
| 10 s | 12,20 % | 9 | 13 |
| 30 s | 4,07 % | 25 | 39 |
| 35 s | 3,49 % | 29 | 45 |
| 60 s | 2,03 % | 50 | 77 |

Los mínimos suponen una sola base caída. La última columna prueba una base con 1,25 veces el tráfico medio y 2.928 errores ajenos al incidente, equivalentes al 20 % del presupuesto. Son hipótesis de sensibilidad. Los porcentajes se redondean solo para mostrar.

- **Una base de 32 durante 35 s.** Con tráfico uniforme se pierden 13.125 intentos y quedan 1.515 de margen. Con 25 % más tráfico se pierden hasta 16.407. La disponibilidad baja del 99,95517 % al 99,94397 %.
- **Una zona durante 35 s.** Si 16 de 48 writers se interrumpen simultáneamente con un tercio del tráfico, se pierden 140.000 intentos. El partido queda en 99,52186 %. Con esa distribución, la zona tiene solo 3,66 s de margen en el pico. Agregar bases manteniendo la misma proporción no cambia el cálculo.
- **Otras ventanas.** Una interrupción total de 35 s en el pico consume 420.000 de los 475.200 fallos del mes presupuestado. Incumple el partido individual. El control de 360 errores por minuto de ráfaga es un diagnóstico separado. Elevarlo a requisito sería más estricto y cambiaría los mínimos.

## Qué cambia al distribuir wallets

1. Asignar cada wallet a un único grupo con una versión de enrutamiento. Mantener juntos saldo, diario, apuesta, intención y outbox. Aislar conexiones y limitar reintentos por grupo. Ante pérdida de un grupo, impedir que una ruta alternativa debite una copia desactualizada. Para moverlo, detener escrituras en el origen, conciliar el último cambio y habilitar un solo dueño.
2. Hoy el [bloqueo de mercado](../docs/decisions/003-concurrencia.md) ordena cierre y apuestas en el mismo writer. Distribuirlo exige definir un corte común. Una opción para cierres programados es propagar un vencimiento verificable y cerrar anticipadamente ante incertidumbre de reloj. Para suspensiones inmediatas, una réplica atrasada puede aceptar de más. Si se exige el mismo corte global, hace falta coordinarlo y medir esa dependencia. Hasta resolverlo, el aislamiento calculado es condicional.
3. Distribuir cada revisión entre todos los grupos. Conciliar apuestas y rangos por grupo antes de declarar el mercado completo. Medir 95 % de primeras liquidaciones en 60 s y 100 % en 300 s desde el primer resultado válido. Medir convergencia aparte. Mantener deduplicación de pagos entre rutas, un flujo CDC por origen, orden por entidad y continuidad durante migraciones.
4. Medir errores por grupo además del total. El usuario del grupo caído puede perder toda la oportunidad de apostar aun con el indicador global en verde. Si cada writer tiene la misma probabilidad de caída, repartir tráfico reduce el impacto de un fallo individual, pero también multiplica los posibles orígenes de fallos. Por sí solo no mejora la disponibilidad esperada por solicitud.

## Ensayo y respuesta de la guardia

Ejecutar la [prueba mixta](latencia.md) primero sin fallos y luego con promoción del writer al inicio del pico y durante el commit. Repetir por separado con pérdida de zona, datos envejecidos, tráfico concentrado y liquidación concurrente. Para validar el indicador por partido ejecutar la ventana completa de dos horas. Registrar versión, configuración y capacidad lista en cada ensayo. Los cálculos anteriores son escenarios, todavía sin mediciones en AWS.

1. **Detectar.** Conciliar el tráfico ofrecido, ALB y Fargate. Medir por segundo los fallos, margen restante, p99, espera de proxy, bloqueos, lag de réplicas y progreso del mercado. Avisar de inmediato al perder el writer, ante descuadre contable o si al ritmo actual se agota el margen antes de recuperar. Correlacionar intención, apuesta y secuencia con la traza en registros, fuera de las etiquetas de métricas.
2. **Contener.** Limitar espera y reintentos con dispersión aleatoria. Interrumpir consultas de respaldo y reducir workers antes de saturar aceptación. Probar también [pérdida de Redis](redis-capacidad.md), pausa de Kafka y caídas de proveedores según la [matriz operativa](../docs/operations.md). Registrar cuánto tráfico queda realmente aislado y si crecen los errores de grupos sanos.
3. **Recuperar.** Medir por separado promoción, primer commit exitoso y vuelta a la tasa ofrecida dentro del objetivo de latencia. Si se pierde la respuesta de un commit, resolver la intención en el writer vigente. Si falta, reintentar bajo la misma clave y verificar cuota y estado tras los bloqueos. Un reintento exitoso conserva en el informe el timeout original. Reanudar trabajos duraderos y [verificar slot, offsets y cobertura del outbox](outbox.md).
4. **Verificar.** Exigir cero commits confirmados perdidos, cero dobles efectos y conciliación de reservas, diario y eventos. Registrar las apuestas 475.000 y 500.000. Con 10 s de arranque y 35 s adicionales sin progreso quedan 15 s para 475.000, unas 31.667/s. Con el límite de 12.000/s solo se confirman 180.000 en ese intervalo. Registrar el incumplimiento y continuar con los pendientes.

Proyectar el impacto mensual según el tráfico y la frecuencia de incidentes, y contrastarlo con los registros reales del mes. Si las promociones comprometen el objetivo, ensayar Aurora con los mismos fallos y evaluar aislamiento con el tráfico observado. Si falla una dependencia común, resolverla antes de aumentar el número de bases.
