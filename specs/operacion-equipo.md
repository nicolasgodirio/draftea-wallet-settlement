# Qué puede operar un equipo de seis

**Recomendación.** Mantener la arquitectura híbrida en una región. Es viable si la preparación del partido, la recuperación ordinaria y la conciliación funcionan sin intervención. El mayor riesgo es depender de la misma persona para recuperar PostgreSQL, la publicación de eventos y los saldos cuando coinciden varias fallas. La prueba decisiva es que otra pareja pueda recuperar el servicio con las guías y demostrar qué operaciones se confirmaron.

## Responsabilidades y carga

El [árbol propuesto](../docs/architecture.md) tiene 12 ejecutables Go. El número de procesos en producción puede ser mayor. Por ejemplo, la exportación y la verificación se ejecutan con identidades distintas. Usar un repositorio, un módulo, una secuencia de migraciones, un pipeline parametrizado y dos plantillas de despliegue, Lambda y ECS. Versionar infraestructura, roles, alarmas, límites y reversión junto al código. El conector tiene configuración y versión propias.

| Pareja de referencia | Ejecutables | Responsabilidad compartida |
|---|---|---|
| A · Dinero y pagos | placebet, withdraw, paymenthook, sendwithdrawal, reconcile | Diario, funciones SQL, migraciones, idempotencia y proveedor |
| B · Mercados y liquidación | marketupdate, ingestresult, dispatchranges, settlerange | Cierre, SQS, revisiones, faltantes y plazos |
| C · Saldos y distribución | balanceapi, projectbalance, archive | Redis, CDC, contratos Kafka y archivo. A revisa la conciliación contable |

Rotar revisiones y simulacros entre áreas. A y C ensayan juntas el cambio de writer y la recuperación del slot. B y A verifican correcciones y retiros. La persona que implementa una excepción no debe poder aprobarla y ejecutarla por sí sola. La aprobación de negocio sigue en manos de responsables autorizados.

Probar una guardia común con titular y respaldo de otra pareja. En seis semanas, con la dotación completa, cada integrante cubre una semana de titular y otra de respaldo. Con una ausencia se cubren dos de cada cinco. Planificar reemplazos y descanso tras incidentes. El calendario por sí solo no demuestra sostenibilidad. Medir llamadas fuera de horario, intervenciones manuales por evento, horas de recuperación y tareas de operación pendientes. Si hay que tocar capacidad en cada partido o un incidente solo lo resuelve su autor, priorizar la automatización y el entrenamiento cruzado antes de sumar componentes.

## Qué simplificar

| Acción | Qué se gana | Costo o condición para revisarla |
|---|---|---|
| Mantener una transacción por operación en un writer y dos plantillas de despliegue | Idempotencia y saldo se recuperan juntos. Los cambios de un handler se revierten por separado. | Una migración o una saturación del writer afectan a varias rutas. Probar compatibilidad y cupos por carga. |
| Probar primero solo la híbrida a la carga requerida | Evita construir y operar tres entornos equivalentes de forma permanente. | Se pierde la comparación completa. Preparar una variante puntual solo ante un cuello de botella identificado. |
| Conservar funciones separadas para autorizar, enviar y conciliar pagos | Roles mínimos y menor alcance de una falla del proveedor. | Más artefactos. Compartir la transición de estado y el pipeline. Fusionar solo si permisos, cuotas y patrón de fallos coinciden. |
| Usar SQS para trabajo recuperable y MSK para distribución con replay | Una pausa de Kafka no frena la liquidación. La cola lleva referencias pequeñas. | Se vigilan dos transportes. Unificar en Kafka exigiría probar cómo liquidar durante su indisponibilidad. |
| Mantener un solo publicador CDC, con captura y recuperación ensayadas | Se evita otra vía simultánea de publicación y las marcas por evento en el writer. | MSK Connect deja al equipo responsable de la compatibilidad, offsets y continuidad. Si falla el ensayo, comparar polling por segmentos como sustituto. |
| Programar capacidad a partir del calendario y revisar un único informe de preparación | La guardia ve excepciones y el efecto sobre usuarios. | Datos incompletos del calendario requieren conservar margen y avisar al responsable. Probar aplazamientos y prórrogas. |

La operación administrada reduce mantenimiento de nodos. Las garantías de integridad siguen requiriendo ensayos. El [slot lógico de RDS Multi-AZ](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_MultiAZDBCluster_LogicalRepl.html) se copia de forma asíncrona. Una promoción exitosa puede dejar la publicación atrasada. Si el conector para, 10 min al pico proyectado retienen unos 38 GB de WAL. La guardia necesita conocer el tiempo hasta el agotamiento al ritmo observado.

## Despacho de liquidaciones

El coordinador tiene que descubrir trabajos aunque la función de ingreso muera inmediatamente después del commit. A 10.000 apuestas/s, 475.000 consumen 47,5 s. Quedan **12,5 s** para todo el tiempo sin avance equivalente, incluido el arranque gradual de los consumidores. Con 10 s sin avance quedan 2,5 s de holgura. Con 15 s solo se alcanzan 450.000 en el minuto. Medir primeras liquidaciones desde el [primer resultado válido](revisiones.md), incluso durante fallos.

**Decisión adoptada.** Ejecutar DispatchRanges como dos tareas permanentes de Fargate en zonas distintas. Consultar cada segundo un índice pequeño de trabajos pendientes. Reclamar porciones con vencimiento corto, persistir límites y liberar la conexión antes de enviar a SQS. Permitir despacho progresivo, recuperar concesiones vencidas y repetir envíos ambiguos con la misma identidad de rango. Evitar elegir un líder permanente. Un barrido frecuente de trabajos por mercado tiene un volumen muy inferior al polling de 44.000 eventos/s del outbox. Un [temporizador con precisión de un minuto](https://docs.aws.amazon.com/scheduler/latest/UserGuide/schedule-types.html) como único mecanismo de descubrimiento perdería el margen.

### Lectores de Lambda para SQS Standard

**Perfil base de 10.000/s.** Para [ensayar 12.000 o 13.000/s](tasas.md) elevar el mínimo a 15 antes del evento y verificar que esté activo. Para la base usar la siguiente configuración. Mantener un solo mapeo de la cola con `MinimumPollers=12`, `MaximumPollers=15`, `BatchSize=1` y ventana de agrupación cero. La cola sigue siendo Standard en ambos ensayos. Cambia la forma en que Lambda la lee. El [modo provisionado](https://docs.aws.amazon.com/lambda/latest/dg/with-sqs.html) excluye `MaximumConcurrency` del mapeo. Limitar la función a 150 invocaciones y preparar 150 entornos antes del partido. Los lectores reciben mensajes y los entornos ejecutan el código. Verificar ambos por separado.

Un mercado produce 5.000 referencias de hasta 1 KB, cada una con 100 apuestas. Un mensaje por invocación reduce el trabajo a repetir y permite reasignar rangos rápido. Agrupar diez referencias elevaría a unas 1.000 apuestas por invocación y a 10 s su duración si se procesan en serie. A 1 s por rango necesitamos 100 mensajes/s y 100 invocaciones simultáneas. Por la [fórmula de AWS](https://docs.aws.amazon.com/lambda/latest/dg/with-sqs.html), con este tamaño y lote, cada lector admite hasta diez mensajes/s y diez invocaciones en vuelo. El mínimo teórico es diez lectores. Doce dejan 20 % de margen de lectura y quince cubren hasta 150 invocaciones. El margen de PostgreSQL se valida aparte.

### Cuánto cuesta el arranque

Según el [escalado de Lambda](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-scaling.html), el modo estándar comienza con cinco lotes y suma hasta 300 invocaciones concurrentes por minuto. Para estimar el riesgo suponemos una rampa lineal de cinco adicionales por segundo. Llegar de 5 a 100 toma 19 s. El área perdida frente al régimen equivale a (100 − 5) × 19 / 2 × 100 = 90.250 primeras liquidaciones, o 9,025 s. De los 12,5 s solo quedarían 3,475 s para otras demoras.

Ejecutar `node specs/lectores-sqs.cjs` desde la raíz. El [modelo](lectores-sqs.cjs) compara igual cupo de 10.000 escrituras/s y 100 rangos/s para un mercado. Los segundos previos cubren ingreso y preparación antes de empezar a procesar. Modelamos los commits distribuidos dentro de cada rango. Para los lectores listos suponemos que alcanzan la tasa calculada inmediatamente. Ambas curvas son hipótesis y omiten reintentos y cola residual.

| Lectura | Segundos previos | Duración por rango | Primeras a 60 s | Tiempo al 95 % |
|---|---:|---:|---:|---:|
| Estándar | 4 | 1 s | 469.750 | 60,53 s |
| 12 listos | 4 | 1 s | 500.000 | 51,50 s |
| Estándar | 10 | 1 s | 409.750 | 66,53 s |
| 12 listos | 10 | 1 s | 500.000 | 57,50 s |
| 12 sin escalar | 10 | 1,3 s | 461.538 | 61,46 s |
| 15 listos | 10 | 1,3 s | 500.000 | 57,50 s |
| 15 listos | 10 | 1,6 s | 468.750 | 60,67 s |

Con 1,3 s por rango hacen falta 130 invocaciones para 10.000/s. Si el escalado de 12 a 15 llega tarde, elevar el mínimo antes de los partidos. Si un rango tarda 1,6 s, 150 entornos solo permiten 9.375/s. Con 10 s previos, un writer limitado a 9.000/s o un despacho de 90 rangos/s dejaría 450.000 primeras liquidaciones al minuto incluso con lectores listos.

### Protección y criterio de cambio

Los coordinadores comparten el [cupo de despacho y las señales de presión](control-writer.md) mediante concesiones en PostgreSQL. Probar 10, 12 o 13 rangos por cada 100 ms según el perfil y 150 en vuelo en total. Medir capacidad adicional para reenvíos y rangos parciales. Cada worker mantiene a lo sumo una operación SQL en vuelo. Acotar conexiones de liquidación de forma independiente, reducir despacho ante esperas y respetar el presupuesto de aceptación. La tasa de commits útiles es el mínimo efectivo entre despacho, lectura, ejecución y writer. Si queda por debajo del ritmo necesario, alertar y registrar el desvío. Ensayar el margen del 30 % en una corrida separada elevando también los cupos de despacho y SQL.

Comparar ambos modos con [cola inactiva y carga mixta](latencia.md). Registrar `ProvisionedPollers`, concurrencia y throttling, duración por rango, mensajes por segundo, antigüedad de pendientes, commits útiles y p99 de PlaceBet. Mantener lectores dedicados hasta que el estándar cumpla repetidamente ambos plazos con holgura bajo el mismo perfil. Si el límite es SQL, corregir la contención antes de aumentar paralelismo.

### Presupuesto

Dos tareas de [Fargate ARM](https://aws.amazon.com/fargate/pricing/) de 0,5 vCPU y 1 GiB cuestan USD 28,44 por 720 h. En us-east-1 una [unidad de lectura SQS](https://aws.amazon.com/lambda/pricing/) equivale a un lector y cuesta USD 0,00925/h. Mantener el mínimo todo el mes suma USD 79,92. Con 15 se llega a USD 99,90. Presupuestar el techo evita depender del horario del partido. Medir las horas efectivas y las solicitudes SQS, incluidas las vacías, que se facturan aparte. Ejecutar `node specs/operacion-equipo.cjs` desde la raíz para verificar [tarifas](tarifas-aws.csv), plazos y rotación.

## Respuesta de guardia

| Momento o señal | Acción automatizada | Intervención humana |
|---|---|---|
| Antes del evento | Preparar capacidad, verificar tareas sanas por zona, cuotas, slots, espacio, proyección y cola. Validar rangos de idempotencia disponibles. | Escalar faltantes y detener despliegues de riesgo. No depender de ajustes durante un gol. |
| Pérdida del writer o posible doble efecto | Suspender el flujo incierto, acotar respaldo y conservar referencias. | Titular coordina. Respaldo coteja decisiones y diario. Reabrir con evidencia. |
| Proyección de incumplimiento de liquidación | Medir primeras pendientes a 60 y 300 s y convergencia aparte, reanudar rangos vencidos y limitar conexiones. | Distinguir falta de despacho, lectura, contención y commits. Mantener el presupuesto de PlaceBet. |
| Redis o Kafka degradado | Aislar slots, conservar mínimo de sesión, acotar respaldo, suspender purgas pendientes de cobertura. | Intervenir si crecen errores de usuario, hay huecos o queda menos tiempo de disco que de recuperación. |
| Después del evento | Conciliar apuestas, reservas, asientos, pagos, outbox y archivos. Reducir capacidad tras el drenaje. | Investigar diferencias y registrar duración, alcance y medidas correctivas. |

Agrupar síntomas de la misma causa en un incidente. Enviar a la guardia riesgos monetarios, indisponibilidad, plazos o agotamiento de capacidad que requieran acción inmediata. Tendencias de gasto, un reintento recuperado o una alarma de CPU aislada pasan a revisión ordinaria si los indicadores de servicio y el margen siguen sanos.

## Pruebas de salida

1. Ejecutar la [carga mixta](latencia.md) con el despachador detenido justo después del cierre y al menos una entrega duplicada. Verificar 475.000 y 500.000 primeras liquidaciones distintas en plazo y cero pagos duplicados. Medir el p99 de aceptación en paralelo.
2. Ensayar [promoción del writer y recuperación del CDC](outbox.md), pérdida de zona de Redis y recuperación de un retiro incierto. Repetir sin el autor del componente. Medir errores reales contra el presupuesto y conciliar los efectos antes de cerrar.
3. Restaurar una muestra del [archivo](auditoria.md) y procesar una excepción aprobada en un entorno aislado. Inyectar un hueco y confirmar que se detiene la purga. Si el equipo necesita editar saldos o adivinar offsets, corregir el procedimiento antes de operar.
