# 002 · Fuente de verdad y partida doble

**Decisión.** Mantener un diario de partida doble y una wallet por usuario y [libro contable](../../specs/segundo-pais.md). El libro fija país y moneda. El diario permite reconstruir el saldo. La wallet permite autorizar gastos. Cada comando monetario confirma ambos en una transacción PostgreSQL. Archivar el historial verificado en S3.

| Alternativa | Ventaja | Qué exige o sacrifica |
|---|---|---|
| Saldo mutable con historial de cambios | Lectura y escritura simples | Un registro de diferencias por usuario deja sin explicar la contrapartida de la casa. |
| Diario de movimientos por wallet con saldo calculado al leer | Reconstrucción directa | El trabajo crece con el historial. La autorización concurrente aún necesita coordinación. |
| Partida doble más saldo actualizado en la transacción | Reconstrucción, conciliación por moneda y acceso por clave | Más escrituras, reglas de contabilización y controles de divergencia. |

Cada transferencia contiene débito, crédito e importe positivo en unidades menores de un mismo libro. Un asiento agrupa una o más transferencias. Una cuenta equivocada también puede cuadrar. Por eso conciliamos reservas contra apuestas, retiros contra el proveedor y saldos contra el diario por libro.

**Costo aceptado.** Una operación modifica la proyección y agrega filas al diario y al outbox. Evitamos una fila global de saldo de la casa que serializaría pagos de usuarios distintos. Las contrapartidas de la casa se registran en cada transferencia y se agregan por separado para reportes.

**Retención.** Frente a conservar cinco años en el writer, elegimos exportaciones frecuentes a una cuenta separada con [S3 Object Lock Compliance](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html). Protege las versiones archivadas incluso ante usuarios privilegiados. Aceptamos una ventana previa al archivo, conciliación de lotes y lectura histórica adicional para correcciones. [Controles y pruebas](../../specs/auditoria.md).

**Cuándo revisar.** Si se exige protección WORM desde el commit, revisar la persistencia. Las correcciones ordinarias de 24 h usan PostgreSQL. Si las excepciones históricas son frecuentes, revisar la ventana en línea. Ante un límite global de caja, evaluar cupos de exposición preasignados.

[Ejemplos y controles del diario](../data-and-events.md)
