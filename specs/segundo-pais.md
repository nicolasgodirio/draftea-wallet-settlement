# Incorporar un segundo país y moneda

## Decisión y límites

Mantener los servicios de Fargate, el writer, Redis y Kafka compartidos. Suponemos usuarios con identidad global, una operación contable por combinación de país y moneda y liquidación en la moneda de la apuesta. Quedan fuera las conversiones, las transferencias entre libros y el uso de fondos de otro país para recuperar un faltante. Validar con Draftea las políticas locales y la posibilidad de compartir infraestructura antes del lanzamiento.

| Alternativa | Cuándo alcanza | Consecuencia |
|---|---|---|
| Una wallet por usuario y moneda | Si la moneda identifica unívocamente la operación. | Dos países con la misma moneda compartirían fondos del usuario y contrapartidas si no se agrega otro criterio. |
| Una wallet por usuario y libro | Si se exige separar fondos por país en la misma base. | Se agrega una clave estable y hay que resolverla al autorizar cada operación. Es la propuesta. |
| Base y servicios por país | Si hay restricciones de residencia o aislamiento, o si la capacidad compartida falla en pruebas. | Operaciones y despliegues duplicados. Requiere coordinar resultados y medir los plazos entre instalaciones. |

El libro es un identificador contable. Un solo clúster puede alojar varios libros. Un cambio de residencia del usuario deja intactas las wallets y operaciones anteriores. Si hubiera dos operadores distintos en un país con la misma moneda, ampliar la unicidad de `book` con `operator_id` sin cambiar sus referencias.

## Modelo mínimo

~~~text
currency(code, minor_units)
book(id, country_code, currency_code)              UNIQUE(country_code, currency_code)
payout_rule(book_id, version, rounding_mode)      PK(book_id, version)
wallet(id, user_id, book_id, balances..., seq)    UNIQUE(user_id, book_id)
bet(id, wallet_id, book_id, rule_version, market_id, stake, odds, ...)
~~~

- Asignar IDs de wallet y apuesta globales. País y moneda del libro, escala monetaria y pertenencia de la wallet son inmutables. La identidad se obtiene de la sesión y se comprueba que el usuario esté autorizado para esa wallet y operación. Evitar inferir el libro de la IP, del perfil actual o de un código enviado por el cliente.
- Referenciar desde `journal` y `bet` la pareja `(wallet_id, book_id)`. Las claves de `transfer` hacia asiento, débito y crédito incluyen el mismo libro. Caja, resultado de la casa y faltantes tienen cuentas por libro. La rutina de asiento comprueba además la titularidad de las cuentas de usuario, las contrapartidas admitidas y el saldo disponible. Dos usuarios pueden pertenecer al mismo libro.
- Mantener `UNIQUE(user_id, operation, intent)`. Comparar wallet y libro entre los términos de la solicitud. Una repetición con la misma clave y otra wallet da conflicto. Una reejecución idéntica conserva la decisión original aunque el usuario haya cambiado de país.
- Mapear proveedor, cuenta de comercio y moneda a un libro autorizado. Resolver la wallet de destino por la referencia de pago. No ampliar la clave económica del depósito con campos recibidos que puedan cambiar en una entrega repetida. Una moneda contradictoria abre una discrepancia. En retiros conservar ruta, cuenta, referencia y libro originales ante reintentos.

## Qué cambia en los cálculos

Guardar importes en unidades menores enteras. El código Go usa aritmética exacta, valida escala al convertir entradas y comprueba límites antes de guardar en bigint. Rechazar precisión excesiva en importes solicitados. La escala de la cuota decimal es independiente de la moneda. Para ganancias multiplicar el stake en unidades menores por la cuota exacta y redondear el retorno bruto una sola vez según la versión de regla aceptada. Anular devuelve exactamente el stake.

| Libro de ejemplo | Stake interno | Importe visible | Cuota | Retorno con mitades hacia arriba |
|---|---:|---:|---:|---:|
| MX / MXN, dos decimales | 101 | 1,01 MXN | 1,50 | 152 unidades menores, 1,52 MXN |
| ZZ / TST, cero decimales | 101 | 101 TST | 1,50 | 152 unidades menores, 152 TST |

ZZ y TST son datos sintéticos. Una apuesta puede liquidarse después de cambiar la política. Preservar en `bet` la referencia a la regla original y conservar su definición en el archivo. En una corrección calcular con esa misma regla y comparar con el último retorno aplicado. Solo la wallet de origen responde por la diferencia. Si tiene 20 MXN y se deben recuperar 100 MXN, recuperar 20 y registrar 80 pendientes aunque el usuario tenga fondos en otro libro.

## Contratos, resultados y auditoría

Usar el mismo `market_id` y una sola revisión del resultado deportivo si ambos países comparten mercado, corte y criterio de resolución. Verificar en PlaceBet que la oferta y la garantía admitan ese libro, moneda e importe. Si el corte o la resolución difieren, asignar mercados internos distintos vinculados al mismo evento deportivo. Los workers siguen procesando una apuesta por transacción con su libro original. Los plazos de 24 h, 60 s y 300 s usan tiempo transcurrido en UTC. Para los informes locales acordar zona horaria y hora de corte por operación.

Redis y Kafka mantienen sus claves por ID global. Conservar el mínimo de sesión por wallet, también al cambiar de país. Publicar libro, país, moneda y escala en cada evento monetario y la versión de regla en los de apuesta. Verificar que los consumidores distingan unidades y concilien por libro antes de habilitar la segunda moneda. Mantener en el archivo la misma información y comprobar totales por libro, incluso si dos operaciones comparten moneda.

## Alta y reversión

1. Incluir el libro MX/MXN en el esquema inicial. En una instalación anterior de México, crear una correspondencia verificable del legado al libro mexicano solo tras confirmar que todo ese tramo pertenece a MX. Exponer el libro en una vista histórica y fijar el mapeo en un manifiesto adicional. Preservar los asientos y objetos protegidos originales.
2. Completar referencias en tablas operativas, garantizar unicidad por usuario y libro y validar las claves antes de retirar la unicidad anterior. Conservar IDs, secuencias y claves de idempotencia. Comparar saldos, reservas, contraparte de caja, cantidad de asientos y eventos antes y después. Repetir pruebas de carga con los índices finales.
3. Dar de alta moneda, libro, cuentas de contrapartida, políticas y rutas de pago antes de activar tráfico. Probar con usuarios habilitados, resultados simultáneos y correcciones. Si hay consumidores antiguos, desplegar primero los lectores compatibles y aplicar la política de versiones del [contrato de eventos](../docs/data-and-events.md).
4. Ante anomalías, deshabilitar nuevas apuestas y órdenes del libro afectado. Conservar consultas, webhooks, resolución de pendientes, conciliación, liquidaciones y correcciones. Evitar volver a un binario que presuponga exclusivamente MXN.

## Prueba reproducible

Ejecutar [segundo-pais.sql](segundo-pais.sql) en una sesión de ensayo vacía de PostgreSQL 16. Usa tablas temporales y finaliza con rollback. Comprueba un usuario en tres libros, dos apuestas en un solo mercado y la conservación de la regla original. Exige que fallen siete operaciones inválidas, incluidas transferencias entre países con la misma moneda e intenciones repetidas con otra wallet.

Se ejecutó en PostgreSQL 16.16 local. Es una prueba de restricciones del esquema propuesto, sin contabilización completa ni migración real. Quedan por probar la autorización, pagos con distinta escala, desbordamientos, correcciones concurrentes entre libros, compatibilidad de eventos y p99 con carga conjunta.
