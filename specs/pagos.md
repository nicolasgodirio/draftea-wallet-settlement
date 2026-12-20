# Depósitos, retiros y conciliación

Implementar los casos de uso en Go con PostgreSQL y un adaptador de proveedor simulado. La integración externa queda fuera del alcance. Exigir evidencia verificable de identidad, referencia, importe, moneda y estado antes de contabilizar. Separar los intentos técnicos de la identidad del pago.

## 1. Acreditar un depósito

Verificar autenticidad de la notificación y resolver la wallet mediante una referencia de comercio confiable. Registrar la entrega y verificar la confirmación final. Deduplicar el movimiento por proveedor, cuenta de comercio e ID del pago, incluso si se reciben distintos IDs de webhook. Ante coincidencia devolver el resultado original. Ante diferencias conservar ambas evidencias, abrir una discrepancia y evitar todo segundo crédito.

Serializar la acreditación con las operaciones sobre la wallet. Registrar depósito, asiento de caja a disponible, secuencia y evento en una sola transacción. Confirmar recepción tras persistencia. Mantener la marca única del pago mientras pueda volver a presentarse, sin vencimiento automático en ausencia de un límite contractual verificable. Conservar decisiones y referencias de retiros inciertos fuera de la limpieza de comandos. Un contracargo requiere su propio hecho de negocio.

## 2. Reservar y despachar

**Criterio de aceptación.** Con saldo inicial cero y un premio de 200 MXN recién acreditado, solicitar el retiro de los 200 antes de que llegue el evento a Redis. Verificar que el writer permite reservar el total sin esperar una ventana de corrección. Tras el commit quedan 0 disponibles y 200 reservados. El 202 confirma la reserva y el proveedor confirma por separado el pago.

1. POST de retiro con [clave estable por usuario e intención](seguridad-e-idempotencia.md) y confirmación reciente vinculada a esa clave, wallet, importe, moneda y destino. Comparar wallet, moneda, importe positivo y destino tokenizado. La misma intención devuelve el mismo ID mientras esté vigente la consulta por POST. Tras el vencimiento consultar estado o historial. Datos distintos dan conflicto. Otra clave representa otra intención y vuelve a competir por fondos.
2. Reclamar intención, bloquear wallet y verificar disponible. Crear withdrawal_id, reserva, asiento, evento y trabajo de envío duradero en un commit. Devolver 202 con ID, saldo confirmado y ruta de consulta. Repetir POST no ejecuta el envío. GET devuelve estado actual.
3. Reclamar de forma exclusiva la orden RESERVED y confirmar SUBMITTING antes de contactar al proveedor. Guardar referencia, ámbito, huella del pedido y hora del primer intento. Cerrar la transacción antes de la llamada. Un worker que pierde el turno no vuelve a enviar. Desactivar reintentos automáticos del transporte sin garantía de idempotencia. Una concesión vencida en SUBMITTING se trata como incierta, aunque la caída haya precedido al envío.

~~~mermaid
stateDiagram-v2
  [*] --> RESERVED
  RESERVED --> SUBMITTING: reclamo exclusivo
  SUBMITTING --> PENDING: recibido por proveedor
  SUBMITTING --> UNKNOWN: timeout o caída
  SUBMITTING --> PAID: pago final
  SUBMITTING --> FAILED: rechazo final
  UNKNOWN --> PENDING: en proceso
  UNKNOWN --> PAID: pago final
  UNKNOWN --> FAILED: imposibilidad de pago
  PENDING --> PAID: pago final
  PENDING --> FAILED: rechazo final
  PAID --> [*]
  FAILED --> [*]
~~~

## 3. Resolver una respuesta perdida

Consultar estado por referencia de comercio con espera exponencial y variación aleatoria. Un 5xx, la ausencia en un extracto parcial y un «no encontrado» transitorio dejan fondos reservados. No asumir que una aceptación técnica prueba el pago. Para habilitar un reenvío exigir que el contrato lo permita, que no haya una ejecución pendiente conocida y que la misma clave siga protegida en el mismo ámbito, incluyendo margen por demoras de red. Revalidar al enviar. Sin esa garantía, continuar consultas y escalar a intervención manual. No cambiar de proveedor, región ni referencia para resolver la duda.

Webhook, consulta y conciliador llaman a la misma rutina. Registrar la observación, bloquear wallet y luego retiro, comprobar importe, moneda, referencia y destino y aplicar solo una transición terminal. Un fallo definitivo debe excluir pagos posteriores, incluso de solicitudes demoradas. Consumir o liberar la reserva, guardar asiento y evento en la misma transacción. Un timeout tardío nunca reemplaza un éxito. Un terminal opuesto abre incidente sin segundo movimiento automático. Si hay evidencia de un pago adicional real, conciliarlo contra caja en un asiento separado autorizado.

## 4. Cruce con correcciones

Ejemplo en MXN con premio de 200, retiro incierto de 150 y disponible de 50. La corrección a derrota recupera 50 y registra 150 pendientes. Los 150 reservados siguen intactos. La exposición pendiente no es dinero gastable.

| Evidencia posterior | Disponible | Reserva | Faltante | Pagado fuera |
|---|---:|---:|---:|---:|
| Todavía incierto | 0 | 150 | 150 | Desconocido |
| Pago confirmado | 0 | 0 | 150 | 150 |
| Rechazo definitivo con compensación autorizada | 0 | 0 | 0 | 0 |
| Se restituye el premio antes del rechazo | 50 | 150 | 0 | Desconocido |
| Rechazo posterior a esa restitución | 200 | 0 | 0 | 0 |

Solo vincular fondos de la misma wallet y moneda bajo una regla aprobada de atribución. Si hay varias reservas elegibles, asignar por antigüedad e ID estable bajo el bloqueo de wallet. Limitar cada vínculo al menor entre faltante sin asignar y reserva sin asignar. Un pago confirmado cierra el vínculo sin cobrarlo. Antes de compensar revisar el faltante actual, descontando recuperaciones o restituciones posteriores. Un rechazo libera el remanente. Sin autorización devolver la reserva al disponible y mantener el faltante en revisión. No barrer depósitos futuros.

## 5. Conciliar y operar

Propuesta inicial de frecuencia, pendiente de contrato. Revisar trabajos inciertos continuamente. Comparar a diario el extracto completo del proveedor con los movimientos internos por referencia individual, cuenta y moneda, usando la misma hora de corte. Reprocesar cortes con llegadas tardías y distinguir comisiones y diferencias de fecha de una pérdida. Guardar identificador de lote, evidencia, diferencias, resolución y responsable. Repetir un lote no genera asientos adicionales.

| Diferencia | Acción |
|---|---|
| Pago externo confirmado y retiro local abierto | Finalizar una vez por referencia. |
| Operación externa sin referencia local válida | Aislar y verificar identidad. Evitar aplicar automáticamente a otra wallet. |
| Operación local sin contraparte externa | Consultar al proveedor y mantener la reserva si hay duda. |
| Dos pagos externos, importe distinto o estados finales incompatibles | Alertar, detener reenvíos afectados y conciliar la caja antes de cualquier ajuste. |
| Reserva agregada distinta de la suma de retiros abiertos | Suspender gastos de la wallet y reconstruir desde el diario. |

Medir antigüedad e importe de pendientes, duplicados, contradicciones, monto recuperado, faltante abierto y pérdida definitiva por proveedor, moneda y mercado. Alertar de inmediato ante posibles pagos dobles y antes de vencer la ventana de idempotencia. No cerrar por antigüedad. Documentar todo ajuste con un asiento compensatorio.

## 6. Evidencia y pruebas pendientes

Ejecutar `node pagos.cjs` desde specs. El [modelo de referencia](pagos.cjs) usa una wallet y un proveedor simulado que deduplica. Verifica entregas duplicadas y contradictorias del depósito, timeout tras pago, bloqueo del reenvío inseguro y reintento protegido. Permuta las revisiones v2 y v3, un duplicado de v2 y dos confirmaciones del mismo resultado de retiro. Son 720 órdenes etiquetados, con repeticiones equivalentes, y compensación autorizada. En el caso aislado, disponible más reserva más pagos confirmados menos faltante equivale al retorno objetivo. El modelo verifica una única finalización y evita importes negativos.

En integración, usar dos sesiones de PostgreSQL y barreras de fallo antes y después de cada commit. Competir retiro contra apuesta, confirmar desde webhook y conciliador simultáneamente, perder la respuesta tras pagar y expirar la clave antes del siguiente intento. Exigir una sola reserva y un solo desenlace, cero nuevos envíos ambiguos sin garantía y correspondencia exacta entre diario, saldo y proveedor. Cubrir vínculos múltiples, reversión de una corrección y política sin compensación con pruebas separadas.
