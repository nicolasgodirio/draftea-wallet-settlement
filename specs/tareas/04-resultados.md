# 04 · Cierre y admisión de revisiones

Depende de 02

## Objetivo

Implementá el ingreso de resultados completos por mercado siguiendo el [ADR de liquidación](../../docs/decisions/004-liquidacion.md) y la [política de excepciones](../auditoria.md). Entregá el contrato de trabajo que requiere Settlement.

## Entrega

- Extendé Markets con el ingreso de resultados, el dominio de revisiones en `src/internal/settlement` y migraciones para recepción, contenido original, huella, versión admitida, caso excepcional y `settlement_job`. Diferenciá recepción, admisión y finalización.
- Autenticá, guardá cada evidencia y serializá la admisión por mercado sin tomar wallets. Aplicá [C1](../../docs/decisions/003-concurrencia.md). Confirmá la intención antes del acuse. En otra transacción tomá el exclusivo antes de la fila, drená y publicá estado y trabajo por generación. Recuperá pendientes sin habilitar estados intermedios. Reservá un pool para la recuperación por Markets y verificá que el trabajo sea descubrible en SQL.
- Conservá publicación, primer ingreso válido y primera recepción duradera. Fijá el vencimiento inclusivo 24 h después de la primera conciliación de cobertura inicial completa. Una revisión superior invalida la anterior. Aplicá las [reglas de disputa](../revisiones.md) sobre contenido normalizado.

## Aceptación

- [ ] Entregar v1, v3, v2, v3 idéntica deja v3 vigente y un solo trabajo por revisión admitida. Contenido incompatible para v3 conserva la discrepancia y bloquea su aplicación automática hasta resolverla.
- [ ] Una apuesta que pierde la carrera contra el cierre se rechaza. Tras el primer commit se recupera la pausa sin el proveedor. Tras el segundo se recupera el trabajo publicado. Repetir ambos pasos no duplica efectos.
- [ ] En el límite exacto se admite la corrección y un milisegundo después se abre un caso sin movimiento. Procesar tarde una recepción válida conserva su hora original.
- [ ] Con v3 en disputa, repetir su contenido original no la habilita. Solo una versión superior con resolución oficial permite reanudar. Un conflicto de v1 no paraliza v3 válida.

## Prueba

Ejecutá `node specs/correcciones.cjs` como modelo. Probá en PostgreSQL dos ingresos simultáneos, una respuesta perdida y una revisión parcial superada. Entregá el esquema del trabajo y los estados que puede reclamar la tarea 05.
