# 008 · Disponibilidad de premios y retiros inciertos

**Decisión adoptada.** Al confirmar la liquidación, el premio queda disponible para apostar o solicitar un retiro sin espera adicional. Usamos un único saldo disponible por wallet. La transferencia externa es asíncrona. Un timeout deja el retiro en UNKNOWN y conserva la reserva hasta confirmar el pago o su imposibilidad definitiva.

Evitamos demorar los retiros y atribuir cada gasto a fondos propios o premios recientes. Aceptamos la exposición a correcciones posteriores al pago. La garantía de cuota fija el precio aceptado y la idempotencia del proveedor de pagos protege los reintentos dentro del contrato. El proveedor de resultados puede corregir una liquidación. No asumimos que cubra el faltante.

| Opción | Beneficio | Riesgo |
|---|---|---|
| Liberar al vencer un temporizador | El usuario recupera disponibilidad pronto. | Si el proveedor pagó, el mismo dinero vuelve a poder gastarse. |
| Repetir automáticamente cada envío perdido | Resuelve algunas caídas sin intervención. | Puede pagar dos veces si la clave venció, cambió el ámbito o el proveedor no deduplica. |
| Consultar primero y reenviar bajo garantía vigente | Protege el saldo incluso si se perdió la respuesta. | Requiere conciliación y puede inmovilizar fondos durante una incidencia. |

La intención del cliente evita crear dos retiros. El ID interno identifica los intentos externos y permite consultar el pago aunque no se haya recibido el ID del proveedor. Los reintentos conservan cuenta, ruta, moneda, importe y destino. Sin garantía externa verificable, un envío ambiguo pasa a conciliación sin repetir la orden. La base local no puede demostrar por sí sola si se transfirió dinero.

**Correcciones.** Recuperar solo del disponible y mantener el faltante por apuesta. Si el retiro relacionado todavía puede pagarse, sus fondos siguen comprometidos. Si fracasa definitivamente, proponemos compensar la parte aún pendiente con la reserva liberada, sujeto a autorización de negocio. Si gana una corrección posterior, la compensación se recalcula bajo el mismo bloqueo. Evitar el cobro doble y medir el saldo pendiente por antigüedad.

**Cuándo revisar.** Si se concentran pérdidas en premios de mercados con correcciones tempranas, evaluar limitar temporalmente el retiro de la porción expuesta, con liberación definida y seguimiento del impacto. Si el proveedor carece de referencia consultable o garantía de unicidad, exigir resolución manual de ambiguos o cambiar el contrato antes de automatizar reenvíos.

[Flujo operativo y verificaciones](../../specs/pagos.md)
