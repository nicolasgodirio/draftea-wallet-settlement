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

Con el tráfico del [presupuesto](../specs/costos.md), 30 ventanas de dos horas con seis ráfagas de un minuto suman 950.400.000 intentos en vivo. El 0,05 % admite 475.200 fallos. Una interrupción total de 35 s a 12.000/s consume 420.000 (88,4 %) y deja 55.200. Dos agotarían el mes. Los 35 s son un escenario de sensibilidad. Medir desde la primera solicitud afectada hasta recuperar decisiones válidas, incluido el drenaje.

## Capacidad y aislamiento

**Estimaciones.** A 12.000 apuestas/s y 20 lecturas por apuesta se requieren 240.000 GET/s. Para perder una de tres zonas, preparar 36 tareas de PlaceBet a 500/s y 360 de GetBalance a 1.000/s. Validar [nueve shards](../specs/redis-capacidad.md) y 12 tareas de proyección. Con 400.000 usuarios simultáneos medir conexiones, concentración de claves y memoria.

Elegimos [RDS PostgreSQL Multi-AZ DB cluster con un writer](decisions/005-writer.md), dos réplicas y RDS Proxy. Para eventos especiales, congelar cambios de riesgo, ensayar la ráfaga con liquidación concurrente y revisar lag, margen de disco y cuotas de proveedores. Asignar guardia y verificar el [procedimiento de recuperación](../specs/resiliencia.md). Los fallos de estos eventos cuentan íntegramente en el mes.

Mantener [24 tareas de Settlement](../specs/operacion-equipo.md#despacho-de-liquidaciones) durante 720 h. Diez puestos por tarea dejan 160 tras perder una zona. Usar como perfil fijo 12 rangos de 100 apuestas por ventana de 100 ms y 150 en vuelo globales. Con 12.000/s útiles y 10 s de preparación se llega al 95 % en 49,58 s y al total en 51,67 s. Dos cierres de 500.000 a la vez requieren 19.000/s para el primer plazo. Con 35 s adicionales sin writer harían falta 31.667/s incluso para uno. [Ambos escenarios incumplen](../specs/control-writer.md).

**Medido localmente.** En [dos corridas](../specs/fargate/README.md) con 30 conexiones de aceptación, 720.000 intentos directos a SQL y un cierre, el último pago se confirmó a los 43,27 y 44,45 s. Hubo 0 y 438 errores de aceptación. Limitar la espera antes del pool aisló a otras wallets en una prueba independiente. Falta medir estos controles juntos desde ALB en AWS.

**Pendiente en AWS.** Validar el [perfil fijo](../specs/tasas.md) con 24.000 transacciones monetarias/s. A 5 y 8 ms de ocupación, las dos rutas suman 156 sesiones medias. Dos eventos por operación exigen 48.000 eventos/s y proponemos 62.400/s con margen de recuperación. Confirmar el p99 y los dos plazos con carga simultánea antes de habilitar el perfil.

### Qué se saturaría primero a 10×

Sin preparación, la flota HTTP y Redis no absorben el salto. Una vez ampliados, el riesgo principal es el writer. A 120.000 apuestas/s más 12.000 liquidaciones/s se proyectan 132.000 transacciones/s, 696 sesiones medias de escritura y 402 MB/s de WAL. Debezium debe publicar 264.000 eventos/s durante el solapamiento con una sola tarea de captura. Atrasarse hace caer la frescura de Redis. Acotar el respaldo y medir CPU, commit, slot y espacio libre antes de escalar o distribuir wallets. [Cálculos y mitigaciones](../specs/escala.md).

## Fallos y recuperación

| Falla | Comportamiento y condición para volver |
|---|---|
| Writer | Interrumpir escrituras sin confirmación. Devolver estado incierto si se perdió la respuesta al commit. Consultar la intención en el nuevo writer, repetir con la misma clave si corresponde y conciliar el outbox. |
| Redis | Aislar slots en promoción y actualizar el mapa con backoff. Exigir versión de sesión, limitar respaldo y devolver 503 al agotar capacidad. Conservar el saldo confirmado. Reparar por secuencia. |
| Kafka o CDC | Seguir confirmando outbox y liquidando vía rangos durables en PostgreSQL mientras haya espacio. Detener purga, controlar WAL y recuperar por ID y secuencia. Redis puede quedar atrasado. |
| Cuotas o mercado | Aceptar solo garantías vigentes verificables con mercado abierto y señal de suspensiones al día. Bloquear mercados inciertos hasta reconciliar el estado. |
| Resultados o rangos | Ante conflicto vigente pausar la revisión y exigir resolución oficial. Conservar el reloj, reasignar concesiones vencidas y revisar [excepciones](../specs/auditoria.md#4-excepciones-al-plazo-de-corrección). |
| Pagos | Mantener reserva ante retiro incierto. Consultar referencia antes de reenviar bajo garantía vigente. Acreditar depósitos únicamente con confirmación verificable. |
| Archivo de auditoría | Ante atraso, huecos o firma inválida, detener purga y vigilar espacio. Retener correcciones sin evidencia como pendientes. [Verificación y recuperación](../specs/auditoria.md). |

## Guardia y cambios

Los seis ingenieros comparten guardia con titular y respaldo de áreas distintas. Tres parejas rotan revisiones entre dinero y pagos, liquidación, y saldos y eventos. Un pipeline y una plantilla común parametrizada por perfil conservan permisos separados. Automatizar preparación, recuperación de rangos y conciliación. [Responsabilidades y simulacros](../specs/operacion-equipo.md).

Ante pérdida de claves de deduplicación o restauración incompleta, suspender débitos afectados. Conciliar decisiones, referencias externas y rangos cerrados antes de reabrir. Alertar por discrepancias, firmas inválidas y reintentos anómalos. [Controles de recuperación](../specs/seguridad-e-idempotencia.md).

Alertar a la guardia al perder el writer, detectar una inconsistencia contable o proyectar agotamiento del presupuesto o incumplimiento de liquidación. Correlacionar trazas, métricas y registros según la [guía de incidentes y ensayos](../specs/resiliencia.md). Priorizar integridad y aceptación. Registrar cada plazo incumplido y conciliar antes de cerrar el incidente.

Ensayar pérdida de zona y restauración con carga mixta. Desplegar fuera de partido con esquema compatible, canario de 1 %, luego 10 % y 100 % si conserva los objetivos y las conciliaciones. Revertir la revisión ECS del perfil ante regresión, mantener compatibilidad de eventos y retirar el esquema anterior tras drenar reintentos. Corregir efectos monetarios con asientos compensatorios auditados.

## Costo de producción

**USD 24.691 mensuales** en us-east-1 según el [modelo reproducible](../specs/costos.md) del mes 12. Mantener la liquidación preparada ante resultados inesperados cuesta unos USD 1.070 más que limitar el pico a 75 h. Se mantienen RDS Proxy, Kafka y Debezium.

| Componente | USD/mes aproximados |
|---|---:|
| Fargate para nueve servicios | 4.725 |
| PostgreSQL, almacenamiento, backup y proxy | 12.069 |
| Redis con 18 nodos | 2.838 |
| MSK y Connect | 1.822 |
| ALB, salida y red | 2.241 |
| Telemetría, archivo y verificación | 996 |

Recalcular con tamaños y costos observados, incluyendo tráfico entre zonas y recuperación. Validar las capacidades por tarea antes de reducir réplicas.
