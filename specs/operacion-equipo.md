# Qué puede operar un equipo de seis

**Recomendación.** Mantener el monolito modular en Fargate en una región. Es viable si la preparación del partido, la recuperación ordinaria y la conciliación funcionan sin intervención. El mayor riesgo es depender de la misma persona para recuperar PostgreSQL, la publicación de eventos y los saldos cuando coinciden varias fallas. La prueba decisiva es que otra pareja pueda recuperar el servicio con las guías y demostrar qué operaciones se confirmaron.

## Responsabilidades y carga

El [árbol propuesto](../docs/architecture.md) produce una imagen. Nueve servicios y dos tareas programadas se generan con una plantilla y parámetros por perfil. Un solo pipeline promueve el digest por etapas. Roles, límites, alarmas y rollback siguen siendo independientes. El conector mantiene su propia configuración.

| Pareja de referencia | Perfiles | Responsabilidad compartida |
|---|---|---|
| A · Dinero y pagos | placebet, withdraw, paymenthook, sendwithdrawal, reconcile | Diario, funciones SQL, migraciones, idempotencia y proveedor |
| B · Mercados y liquidación | Markets, Settlement | C1, concesiones, revisiones, faltantes y plazos |
| C · Saldos y distribución | GetBalance, ProjectBalance, exportar y verificar | Redis, CDC, contratos y archivo. A revisa la conciliación contable |

Rotar revisiones y simulacros entre áreas. A y C ensayan juntas el cambio de writer y la recuperación del slot. B y A verifican correcciones y retiros. La persona que implementa una excepción no debe poder aprobarla y ejecutarla por sí sola. La aprobación de negocio sigue en manos de responsables autorizados.

Probar una guardia común con titular y respaldo de otra pareja. En seis semanas, con la dotación completa, cada integrante cubre una semana de titular y otra de respaldo. Con una ausencia se cubren dos de cada cinco. Planificar reemplazos y descanso tras incidentes. El calendario por sí solo no demuestra sostenibilidad. Medir llamadas fuera de horario, intervenciones manuales por evento, horas de recuperación y tareas de operación pendientes. Si hay que tocar capacidad en cada partido o un incidente solo lo resuelve su autor, priorizar la automatización y el entrenamiento cruzado antes de sumar componentes.

La guardia revisa un único informe de preparación por evento. Una promoción exitosa puede dejar atrasada la publicación por la copia asíncrona del [slot lógico de RDS Multi-AZ](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_MultiAZDBCluster_LogicalRepl.html). Aplicar el [procedimiento de recuperación de CDC](outbox.md) y vigilar el tiempo hasta agotar el espacio libre.

## Despacho de liquidaciones

Markets reserva capacidad para recuperar transiciones al perder el ingreso tras T1. Settlement sondea trabajos activos, persiste límites y toma solo rangos para slots libres. Separar consulta de descubrimiento y transacción monetaria. En reposo espaciar consultas con dispersión aleatoria, con un segundo como punto inicial. En actividad probar cada 50 ms y medir la fila de presupuesto. Con 24 tareas y capacidad libre serían hasta 480 intentos de reclamo/s. Evitar escritura cuando no hay trabajo.

[Cupo fijo](control-writer.md) compartido por todas las réplicas. A 1 s por rango de 100 apuestas se necesitan 100 slots para 10.000/s y 120 para 12.000/s. El límite de 150 solo permite 9.375/s si se tarda 1,6 s. A 12.000/s hay 20,42 s de demora inicial máxima para llegar al 95 %. Medir desde el resultado, incluidos sondeo, enumeración, C1 y recuperación. Ejecutar `node specs/operacion-equipo.cjs`.

Los [USD 1.365,12 mensuales](costos.md) mantienen 24 tareas de liquidación preparadas. Si no se cumplen los plazos, separar demora de descubrimiento, falta de slots, esperas en el writer y pendientes por wallet. Ensayar la [carga mixta](latencia.md) sin agrandar automáticamente los pools.

## Respuesta de guardia

| Momento o señal | Acción automatizada | Intervención humana |
|---|---|---|
| Antes del evento | Preparar capacidad, verificar tareas sanas por zona, cuotas, slots, espacio, proyección y antigüedad de trabajos. Validar rangos de idempotencia disponibles. | Escalar faltantes y detener despliegues de riesgo. No depender de ajustes durante un gol. |
| Pérdida del writer o posible doble efecto | Suspender el flujo incierto, acotar respaldo y conservar referencias. | Titular coordina. Respaldo coteja decisiones y diario. Reabrir con evidencia. |
| Proyección de incumplimiento de liquidación | Medir primeras pendientes a 60 y 300 s y convergencia aparte, reanudar rangos vencidos y limitar conexiones. | Distinguir falta de concesiones, contención y demora de commits. Mantener el presupuesto de PlaceBet. |
| Redis o Kafka degradado | Aislar slots, conservar mínimo de sesión, acotar respaldo, suspender purgas pendientes de cobertura. | Intervenir si crecen errores de usuario, hay huecos o queda menos tiempo de disco que de recuperación. |
| Después del evento | Conciliar apuestas, reservas, asientos, pagos, outbox y archivos. Reducir las API tras el drenaje. Mantener Settlement preparado. | Investigar diferencias y registrar duración, alcance y medidas correctivas. |

Agrupar síntomas de la misma causa en un incidente. Enviar a la guardia riesgos monetarios, indisponibilidad, plazos o agotamiento de capacidad que requieran acción inmediata. Tendencias de gasto, un reintento recuperado o una alarma de CPU aislada pasan a revisión ordinaria si los indicadores de servicio y el margen siguen sanos.

## Pruebas de salida

1. Ejecutar la [carga mixta](latencia.md) con una réplica de Markets caída tras T1 y una concesión reasignada. Verificar 475.000 y 500.000 primeras liquidaciones distintas en plazo y cero pagos duplicados. Medir el p99 de aceptación en paralelo.
2. Ensayar [promoción del writer y recuperación del CDC](outbox.md), pérdida de zona de Redis y recuperación de un retiro incierto. Repetir sin el autor del componente. Medir errores reales contra el presupuesto y conciliar los efectos antes de cerrar.
3. Restaurar una muestra del [archivo](auditoria.md) y procesar una excepción aprobada en un entorno aislado. Inyectar un hueco y confirmar que se detiene la purga. Si el equipo necesita editar saldos o adivinar offsets, corregir el procedimiento antes de operar.
