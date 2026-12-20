# Operación durante eventos en vivo

## Qué medimos

Asumimos **99,95 % mensual de disponibilidad de PlaceBet durante eventos en vivo**. Dividimos las decisiones válidas en plazo por los intentos elegibles del mes calendario UTC. Cada intento se asigna al mes de ingreso y al partido de su mercado. Contar una vez incluso si coinciden eventos. Publicar también el desglose por partido para detectar degradaciones locales.

| Indicador | Medición y criterio |
|---|---|
| Disponibilidad | Decisiones válidas en plazo / intentos elegibles al ingreso. Una aceptación requiere commit. Cuentan los rechazos legítimos, como fondos insuficientes. Son fallos los timeouts, límites de capacidad, errores internos o externos y cuotas vencidas por espera interna. Proponemos 1 s de plazo máximo de respuesta. |
| Latencia | p99 < 400 ms del ingreso al ALB al inicio de la respuesta. Histograma por evento y fase de carga, desglosado por resultado. Publicar también p99 de aceptadas y número de timeouts. |
| Liquidación inicial | Fijar el conjunto al cierre. Desde el primer resultado válido, contar una vez cada apuesta con primera liquidación confirmada. Exigir 475.000 de 500.000 en 60 s y todas en 300 s. Caídas, disputas y revisiones no reinician el reloj. |
| [Corte C1](../specs/c1/README.md) | Medir aviso a intención, drenaje y finalización. Alertar por pausa envejecida o efecto obsoleto. Recuperar por mercado y generación. |
| Correcciones | Informar [cobertura vigente](../specs/revisiones.md) en ambos cortes. Medir convergencia de cada corrección desde su propio resultado. Probar 95 % en 60 s y 100 % en 300 s como meta interna. Registrar revisiones superadas y su cobertura. |

Usar la publicación si es fiable y reconstruible. En su defecto medir desde la primera llegada válida y declarar sin verificar el tramo externo. Separar demora de admisión y ejecución. Validar esta interpretación con Draftea.

En un mes ilustrativo de 30 partidos de dos horas a 4.000/s, reemplazando un minuto por 12.000/s en cada uno, hay 878.400.000 intentos y **439.200 fallos admisibles**. Una interrupción total de 35 s en un pico consume 420.000 y deja 19.200 para el resto del mes. El partido queda en 98,57 %. Calcular el cierre con el volumen real y alertar durante el mes con el tráfico observado y la proyección restante. [Modelo reproducible](../specs/disponibilidad.cjs).

## Capacidad y aislamiento

Para 240.000 GET/s preparar 360 tareas de Fargate en tres zonas, suponiendo 1.000/s por tarea aun al perder una zona. Ensayar [nueve shards de Redis con una réplica cada uno](../specs/redis-capacidad.md). Para 12.000 apuestas/s a 100 ms medios preparar 1.500 unidades de concurrencia de PlaceBet, con 25 % de margen. Ensayar [presupuestos de sesiones y despacho](../specs/control-writer.md). En el perfil base, a 5 ms de aceptación y 8 ms de liquidación estimamos 140 sesiones medias para las escrituras principales. Medir lecturas y pagos aparte. Con 10.000 liquidaciones/s adicionales proyectamos 22.000 transacciones/s, 44.000 eventos/s y 63 MB/s de WAL. El [modelo de almacenamiento](../specs/dimensionamiento.md) estima 2,79 TB activos más WAL.

Elegimos [RDS PostgreSQL Multi-AZ DB cluster con un writer](decisions/005-writer.md), dos réplicas y RDS Proxy. Para eventos especiales, congelar cambios de riesgo, ensayar la ráfaga con liquidación concurrente y revisar lag, margen de disco y cuotas de proveedores. Asignar guardia y verificar el [procedimiento de recuperación](../specs/resiliencia.md). Los fallos de estos eventos cuentan íntegramente en el mes.

Con 5.000 rangos de 100 apuestas y 1 s por rango, preparar 150 entornos y [12 a 15 lectores](../specs/operacion-equipo.md#despacho-de-liquidaciones). Limitar entre ambos coordinadores a diez rangos por 100 ms y 150 en vuelo. Tras 10 s previos, el 95 % llega en 57,5 s en régimen inmediato y en 66,5 s con una rampa estándar ilustrativa.

[Ensayar 12.000/s](../specs/tasas.md) con 15 lectores desde el arranque y doce rangos por ventana. El 95 % se adelanta a 49,6 s a cambio de subir a 156 sesiones medias, 24.000 transacciones/s y 48.000 eventos/s. Habilitar solo si se validan en AWS el p99, la disponibilidad y ambos plazos con carga simultánea. Usar 13.000/s para estrés. Reducir ante presión y alertar si la tasa segura queda por debajo de la necesaria.

### Qué se saturaría primero a 10×

Con 120.000 apuestas y 2,4 millones de consultas/s, sin preparación se agotan las tareas de lectura y la capacidad de Redis. Con el mismo rendimiento harían falta 3.600 tareas. Validar cuotas y dividir el tráfico entre balanceadores si hace falta. Con un mercado en liquidación proyectamos 130.000 transacciones/s, 397 MB/s de WAL y 260.000 eventos/s. Medir espera del proxy, bloqueos, commit y atraso de CDC. Acotar conexiones antes de ampliar el writer. Distribuir wallets si persiste la saturación de escrituras independientes. [Ensayo local y plan de validación](../specs/escala.md).

## Fallos y recuperación

| Falla | Comportamiento y condición para volver |
|---|---|
| Writer | Interrumpir escrituras sin confirmación. Devolver estado incierto si se perdió la respuesta al commit. Consultar la intención en el nuevo writer, repetir con la misma clave si corresponde y conciliar el outbox. |
| Redis | Aislar slots en promoción y actualizar el mapa con backoff. Exigir versión de sesión, limitar respaldo y devolver 503 al agotar capacidad. Conservar el saldo confirmado. Reparar por secuencia. |
| Kafka o CDC | Seguir confirmando outbox y liquidando vía trabajos duraderos y SQS mientras haya espacio. Detener purga, controlar WAL y recuperar por ID y secuencia. Redis puede quedar atrasado. |
| Cuotas o mercado | Aceptar solo garantías vigentes verificables con mercado abierto y señal de suspensiones al día. Bloquear mercados inciertos hasta reconciliar el estado. |
| Resultados o SQS | Ante conflicto vigente pausar la revisión y exigir resolución oficial. Conservar el reloj, reenviar rangos autorizados y revisar [excepciones](../specs/auditoria.md#4-excepciones-al-plazo-de-corrección). |
| Pagos | Mantener reserva ante retiro incierto. Consultar referencia antes de reenviar bajo garantía vigente. Acreditar depósitos únicamente con confirmación verificable. |
| Archivo de auditoría | Ante atraso, huecos o firma inválida, detener purga y vigilar espacio. Retener correcciones sin evidencia como pendientes. [Verificación y recuperación](../specs/auditoria.md). |

## Guardia y cambios

Los seis ingenieros comparten guardia con titular y respaldo de áreas distintas. Tres parejas rotan revisiones entre dinero y pagos, liquidación, y saldos y eventos. Un pipeline y dos plantillas de despliegue conservan permisos separados. Automatizar preparación, recuperación de rangos y conciliación. [Responsabilidades y simulacros](../specs/operacion-equipo.md).

Ante pérdida de claves de deduplicación o restauración incompleta, suspender débitos afectados. Conciliar decisiones, referencias externas y rangos cerrados antes de reabrir. Alertar por discrepancias, firmas inválidas y reintentos anómalos. [Controles de recuperación](../specs/seguridad-e-idempotencia.md).

Alertar a la guardia al perder el writer, detectar una inconsistencia contable o proyectar agotamiento del presupuesto o incumplimiento de liquidación. Correlacionar trazas, métricas y registros según la [guía de incidentes y ensayos](../specs/resiliencia.md). Priorizar integridad y aceptación. Registrar cada plazo incumplido y conciliar antes de cerrar el incidente.

Ensayar pérdida de zona y restauración con carga mixta. Desplegar fuera de partido con esquema compatible, canario de 1 %, luego 10 % y 100 % si conserva los objetivos y las conciliaciones. Revertir el alias Lambda o la revisión ECS ante regresión, mantener compatibilidad de eventos y retirar el esquema anterior tras drenar reintentos. Corregir efectos monetarios con asientos compensatorios auditados.

## Costo de producción

**USD 24.557 por mes** en us-east-1 a precios públicos del 20/12/2026, sin descuentos ni impuestos. Mes 12, 720 h. Suponemos 22 h diarias a 200 apuestas/s, 114 min a 4.000/s y 6 min a 12.000/s. Son 1.425,6 millones de apuestas y 28.512 millones de lecturas.

| Componente | USD/mes |
|---|---:|
| GetBalance en Fargate ARM, 6 tareas de base y 360 durante 75 h | 2.439 |
| DispatchRanges en Fargate ARM, dos tareas de 0,5 vCPU y 1 GiB permanentes | 28 |
| Lambda ARM, incluidas 75 h de capacidad provisionada | 1.955 |
| RDS Multi-AZ db.r6gd.8xlarge, 4 TiB gp3, 32.000 IOPS, backup y proxy | 12.069 |
| Redis, 18 nodos cache.r7g.large | 2.838 |
| MSK, Debezium y solicitudes de SQS | 1.839 |
| Lectores provisionados de Lambda para SQS, 15 durante 720 h | 100 |
| ALB, salida a Internet y red interna | 2.292 |
| Observabilidad, archivo y verificación | 996 |

El presupuesto usa el máximo de lectores. Con 12 constantes serían USD 24.537. Con seis shards y 15 lectores serían USD 23.611. Medir lecturas vacías, reentregas y correcciones adicionales. [Modelo híbrido](../specs/costos-hibrida.md) y [variantes de Redis](../specs/redis-capacidad.md).
