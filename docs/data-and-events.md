# Datos y eventos monetarios

Un libro contable identifica una operación por país y moneda dentro del mismo PostgreSQL. Una wallet pertenece permanentemente a un usuario y libro. Los saldos, reservas, contrapartidas y faltantes de distintos libros permanecen separados, incluso si usan la misma moneda. [Segundo país y prueba de aislamiento](../specs/segundo-pais.md).

## Qué se guarda

| Relación | Clave y función |
|---|---|
| currency, book | Código de moneda y decimales de la unidad menor. Libro único por país y moneda, con ID estable. |
| payout_rule | Libro y versión. Regla de redondeo inmutable para calcular el retorno bruto una sola vez con precisión decimal. |
| wallet | ID global, unicidad por usuario y libro. Disponible, reservas de apuestas y retiros no negativas. Secuencia propia. |
| account | ID, libro, clase y propietario. Las cuentas de fondos del usuario son pasivos de la plataforma. |
| journal | ID, wallet, libro, secuencia, motivo, referencia, versión y fecha de registro. Unicidad por wallet y secuencia. Una corrección identifica el asiento que ajusta. |
| transfer | Asiento, línea, débito, crédito e importe positivo en unidades menores. Las claves foráneas al asiento y a ambas cuentas comparten book_id. Las cuentas deben ser distintas. |
| command | Clave única por usuario, operación e intención UUIDv7, particionada por rango del propio UUID. Términos, ID y decisión original. |
| deposit | Único por proveedor, cuenta de comercio e ID de pago. Wallet, moneda, importe, estado definitivo y referencia al asiento. |
| withdrawal | ID interno, intención única, referencia externa estable, destino tokenizado, importe, moneda, estado y vencimiento de la garantía de idempotencia. Índice por estado y próxima consulta. |
| payment_observation | Evidencia inmutable por proveedor, cuenta y entrega. Enlaza consulta, notificación o extracto con la operación. Conservar discrepancias sin sobrescribir el hecho original. |
| recovery_allocation | Enlace auditable entre faltante de apuesta y reserva de retiro, con importe aplicado o cancelado. No representa un cobro. |
| market_command | ID único por mercado, contenido, primera recepción, decisión y generación. El mercado conserva generación solicitada y aplicada. Índice parcial de pendientes. |
| market_result | Mercado y revisión únicos, contenido, huella, publicación, ingreso y primera recepción duradera. El mercado fija cierre, origen del reloj, versión admitida, disputa, primera cobertura completa y vencimiento. |
| correction_case | Caso único por mercado y revisión. Historial de evidencias, motivo, impacto, decisión y responsables. Las entregas contradictorias se conservan por separado. |
| bet | ID, wallet, libro, versión de regla, mercado, selección, importe, cuota decimal exacta, cotización y vencimiento, instante de decisión, última revisión y retorno objetivo. Índice por mercado e ID de apuesta. |
| settlement | Apuesta y revisión únicas. Una sola primera aplicación por apuesta. Tipo, revisión previa, retornos, crédito o recuperación, cambio del faltante y asiento opcional sin movimiento. |
| outbox | Evento inmutable con ID estable, tipo, versión de esquema, entidad, secuencia, operación, causa, instante y contenido. CDC captura inserciones. Se conserva para recuperar el flujo. |
| settlement_job, settlement_range | Trabajo único por mercado y revisión. Rango por trabajo, límites de ID y pasada (abiertas o ajustes). Cursor, generación, concesión, pendientes y cobertura. Índice por estado y vencimiento. Settlement reclama en SQL con cupo global independiente de CDC. El token de rango es distinto de la generación C1. |

Una rutina de contabilización recibe un conjunto no vacío de transferencias, verifica cuentas permitidas para cada motivo, toma la siguiente secuencia bajo el bloqueo de la wallet y deriva de las líneas los cambios en los saldos. Si una verificación falla, revierte la operación completa. La aplicación solo ejecuta rutinas autorizadas. El diario agrega asientos con actor, motivo, operación, fecha de negocio y registro UTC. Conservar términos, observaciones y revisiones originales separados de los estados mutables.

## Ejemplo desde la contabilidad de la plataforma

Los importes de la tabla están en MXN. Para simplificar, caja representa los fondos conciliados con el proveedor. Acreditar el pasivo disponible aumenta lo que se le debe al usuario. Debitarlo reduce esa obligación.

| Hecho | Débito | Crédito | MXN |
|---|---|---|---:|
| Depósito confirmado | Caja | Disponible | 100 |
| Apuesta aceptada | Disponible | Reserva de apuestas | 100 |
| v1 gana a cuota 2,00 | Reserva de apuestas | Disponible | 100 |
| v1, ganancia adicional | Resultado de la casa | Disponible | 100 |
| Solicitud de retiro | Disponible | Reserva de retiros | 150 |
| Retiro confirmado | Reserva de retiros | Caja | 150 |
| v2 pierde, parte recuperada | Disponible | Resultado de la casa | 50 |
| v2, parte pendiente | Ajuste pendiente de resolución | Resultado de la casa | 150 |
| v3 gana, cancelación del faltante | Resultado de la casa | Ajuste pendiente de resolución | 150 |
| v3, crédito efectivo | Resultado de la casa | Disponible | 50 |

Cada par de líneas de una revisión comparte asiento. El usuario termina con 50 disponibles y 150 retirados. El ajuste pendiente identifica la exposición por apuesta y moneda. No presupone recuperabilidad ni autoriza cobrar depósitos posteriores. Una baja definitiva mueve ese pendiente a pérdida y conserva el historial para cualquier nueva revisión.

En una derrota inicial la reserva se debita contra el resultado de la casa. En una anulación se debita contra disponible. La primera aplicación consume la reserva y emite `bet.settled`, aunque empiece en v3. Después se emite `bet.corrected` con la última versión aplicada a esa apuesta como base. Una revisión posterior compara retornos brutos completos. Si la diferencia es negativa se recupera como máximo el disponible y se registra el resto. Si es positiva primero se cancela el faltante abierto de esa apuesta y se acredita la diferencia. Una baja manual previa obliga a conciliar lo ya absorbido antes de volver a pagar. Registrar también las revisiones sin efecto monetario.

## Depósitos, retiros y conciliación

El premio entra en el mismo disponible que los depósitos al confirmar la liquidación. Desde ese momento se puede solicitar su retiro íntegro. La reserva de retiro nace al aceptar esa solicitud y dura hasta conocer su desenlace.

Una confirmación de depósito verificada acredita una sola vez aunque cambie el ID de entrega. Si cambia wallet, moneda o importe para el mismo pago, se abre una discrepancia. Para retirar, reservar bajo el bloqueo de la wallet y guardar la orden duradera en el mismo commit. Un worker contacta al proveedor fuera de la transacción. Un timeout conserva la reserva completa y la referencia original.

Webhook, consulta y extracto usan la misma transición terminal. Un pago confirmado mueve reserva a caja. El rechazo definitivo revierte la reserva hacia disponible. Si se autoriza compensar un faltante vinculado, la porción recuperada acredita la cuenta de ajuste pendiente y solo el resto vuelve al disponible. Registrar asiento, secuencia y balance.changed en el mismo commit. Un cambio de estado sin movimiento no avanza la secuencia monetaria.

Resolver el libro por la cuenta de comercio y la moneda verificadas. Conciliar por libro y referencia los movimientos externos, los asientos y las reservas. Una contradicción se investiga antes de ajustar. [Política de reintento](decisions/008-pagos.md) y [casos de conciliación](../specs/pagos.md).

## Aceptación y reintentos

Autenticar y comprobar propiedad antes de responder. En apuestas y retiros, el primer uso de una clave requiere una antigüedad máxima de cinco minutos y hasta 60 s de adelanto según el writer. Después solo se permite recuperar una decisión. Si falta, conciliar. Desde las 168 h del UUID devolver 410 y consultar historial, incluso si aún existe la fila. Retirar únicamente rangos vencidos y archivados. Conservar aparte referencias de pago y revisiones. [Contrato y prueba de reintentos](../specs/seguridad-e-idempotencia.md).

1. Para claves recientes, en READ COMMITTED intentar insertar la intención con ON CONFLICT DO NOTHING. Si ya existe, consultar la decisión en una sentencia posterior. Comparar usuario, operación, wallet, libro, moneda, selección, importe y cotización original. Un cambio da conflicto. Repetir una aceptación devuelve su ID aunque la cuota ya haya vencido.
2. Tomar la wallet y el advisory compartido según [C1](decisions/003-concurrencia.md). Releer el mercado y rechazar si hay transición. Leer el reloj real después de esperar. Verificar apertura y vigencia. Un rechazo de negocio se guarda con la intención sin movimiento. Ante un fallo transitorio abortar y reintentar con la misma clave dentro del tiempo restante.
3. Reservar con una actualización condicionada por fondos suficientes. Obtener importes y secuencia con UPDATE RETURNING. Escribir asiento y apuesta, guardar la decisión con ese saldo y los eventos pendientes. Responder tras el commit. Si su resultado es incierto, resolver la intención contra el escritor. Nunca recurrir a Redis para autorizar. Los retiros usan el mismo bloqueo y conservan la reserva ante confirmación incierta.

## Lecturas de saldo

La respuesta de escritura incluye el saldo al confirmar la operación. El cliente conserva la secuencia más alta por wallet y moneda, ignora respuestas anteriores y la envía como mínimo en las consultas. GetBalance sirve un snapshot de Redis suficientemente reciente que alcance el mínimo. Si falta o está atrasado, agrupa consultas de la misma wallet y consulta al escritor con concurrencia limitada. Ante saturación, indica indisponibilidad temporal y el cliente conserva el último saldo confirmado. El consumidor de balance.changed y la recarga desde PostgreSQL usan la misma comparación atómica de secuencia. [Decisión y límites](decisions/007-lecturas-de-saldo.md).

## Auditoría y reconstrucción

Exportar lotes desde una réplica a una cuenta separada con [S3 Object Lock Compliance](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html) por cinco años. Cada manifiesto firmado fija versiones, huellas y cobertura. Mientras se archiva, aplican los permisos de PostgreSQL. Antes de retirar particiones cerradas de historia monetaria, inicialmente a los 30 días, verificar IDs, líneas y totales por libro contra el archivo y probar su lectura. Ante diferencias detener la purga.

Capturar secuencia N y saldos en una vista consistente. Desde la apertura o un corte mensual verificado, reproducir el archivo y el tramo local hasta N sin huecos ni doble conteo. Para cada pasivo del usuario sumar créditos menos débitos y conciliar reservas contra apuestas y retiros. Mantener un corte de apertura anterior al período retenido. Ante divergencia suspender gastos de esa wallet e investigar. Reconstruir una proyección defectuosa bajo bloqueo. Corregir un asiento erróneo con otro asiento.

Las correcciones ordinarias durante 24 h usan PostgreSQL. Una [excepción autorizada](../specs/auditoria.md#4-excepciones-al-plazo-de-corrección) sobre un mercado archivado recupera el manifiesto y los rangos antes de bloquear. Revalidar contra ajustes locales y aplicar solo la diferencia. Cada corrección conserva la evidencia original y su propio plazo de auditoría.

## Publicación

La transacción incluye los eventos pendientes. El publicador reintenta con el mismo ID. Los consumidores deduplican por ID y detectan huecos por secuencia del agregado. El orden de negocio se define por wallet para cambios de saldo y por apuesta y revisión para liquidaciones. No hay orden global. Una revisión aplicada sin movimiento genera solo el evento de apuesta. Los trabajos omitidos por [disputa o relevo](../specs/revisiones.md) no generan eventos monetarios. La caché aplica saldos completos solo si avanza la versión.

## Contrato para otros equipos

Usar dos topics estables. El sobre común lleva `event_id`, `type`, `schema_version`, `aggregate_id`, `aggregate_seq`, `operation_id`, `occurred_at` en UTC y `payload`. Incluir en cada payload `book_id`, `country_code` y `minor_units`, además de los campos de la tabla. Las apuestas incluyen `rule_version`. Los importes son enteros en unidades menores y las cuotas son cadenas decimales.

| Topic y clave | Tipo | Campos de contenido |
|---|---|---|
| wallet.events · wallet_id | balance.changed | currency, available, bet_reserved, withdrawal_reserved, journal_id, reason, reference_id. Motivos de depósito, reserva y resolución de retiro, apuesta, liquidación o ajuste. |
| bet.events · bet_id | bet.placed | wallet_id, market_id, selection_id, currency, stake, odds, quote_id, accepted_at |
| bet.events · bet_id | bet.settled | wallet_id, market_id, result_version, outcome, currency, target_payout, credited, journal_id |
| bet.events · bet_id | bet.corrected | Datos de liquidación más previous_result_version, previous_payout, recovered, shortfall_delta y referencia al ajuste. journal_id admite null sin asiento nuevo. |

Entrega al menos una vez dentro del plazo de retención acordado. Proponemos siete días de replay en Kafka. La secuencia local aumenta de uno en uno por entidad publicada. La revisión externa puede saltar de 1 a 3 si el proveedor envía un resultado completo. El ID de operación vincula el saldo y la apuesta aunque lleguen en distinto orden. No se promete visibilidad simultánea. Conservar clave, particionador y número de particiones durante cada generación del topic. Cambiar particiones exige corte coordinado y reanudación por secuencia.

Cada equipo usa su grupo de consumo. Guardar ID procesado y efecto local en una transacción antes de confirmar el offset. Para efectos externos propagar una clave idempotente. En consumidores que necesitan cada transición, detener la aplicación de esa entidad si falta una secuencia y recuperar el tramo. La secuencia es contigua solo al consumir todos los tipos de la entidad. Riesgo y reportes pueden conciliar con la referencia contable. Bonos y notificaciones deben distinguir una corrección de un segundo premio.

Agregar campos opcionales con valores por defecto y comprobar compatibilidad con versiones previas en CI. Un cambio de unidad, significado o campo obligatorio exige una versión mayor y migración con validación paralela. Conservar el ID lógico del evento durante esa migración. La fuente de auditoría de cinco años sigue siendo el diario.
