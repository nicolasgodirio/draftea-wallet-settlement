# 05 · Concesiones de liquidación en PostgreSQL

Depende de 04

## Objetivo

Implementá la asignación de trabajo dentro de Settlement según el [ADR 004](../../docs/decisions/004-liquidacion.md). Markets conserva la recuperación de C1. El proceso de liquidación solo puede pedir trabajo elegible y registrar progreso mediante funciones autorizadas.

## Entrega

- Agregá migraciones, funciones y puertos de `internal/settlement`. Enumerá el conjunto cerrado por páginas con cursor estable y desempate por ID. Confirmá cursor y límites en la misma transacción breve. Identificá mercado, revisión, rango y pasada. Reutilizá límites ante correcciones.
- Implementá el [cupo global](../control-writer.md) y reclamá rangos con SKIP LOCKED por slots libres, priorizando primeras liquidaciones y vencidos. Persistí propietario, generación y vencimiento por reloj del writer. Separá esta generación de la de C1. Soltá conexión y locks de asignación antes de procesar.
- Revalidá token y vigencia en cada efecto y al guardar progreso. Un proceso atrasado nunca sobrescribe a su sucesor. Persistí pendientes y edad antes de cerrar una pasada. Un pendiente no cuenta como efecto. No otorgues permisos de modificar cupos o resultados.
- Exponé sondeos vacíos, atrasos, presión, reasignaciones y cobertura. Espaciá consultas en reposo y evitá escribir cuando no haya trabajo.

## Aceptación

- [ ] Dos o más réplicas enumeran 500.000 IDs dispersos en 5.000 rangos sin huecos ni cruces. Incluí un mercado vacío y otro de 101 apuestas.
- [ ] Interrumpí una réplica tras crear límites, reclamar, procesar 37 apuestas y antes de cerrar la pasada. La sucesora recupera el rango y un token vencido no puede alterar progreso ni originar pagos.
- [ ] Al cambiar de revisión o recibir una disputa, aplicá C1 aunque el rango esté concedido. Probar relevo durante la enumeración, Kafka detenido y caída de Markets tras confirmar la intención.
- [ ] El total de la flota respeta 12 concesiones por ventana de 100 ms y 150 en vuelo. Probá los [perfiles alternativos](../tasas.md) por separado. Contá reasignaciones, despliegues superpuestos y pendientes. Ninguna réplica ajusta el cupo por latencia.

## Prueba

Partí del [ensayo local](../fargate/README.md). Ampliá el fixture de IDs consecutivos a conjuntos dispersos y múltiples mercados. Ejecutá con los permisos reales del perfil en una base aislada. Conciliá cortes, generaciones, pendientes y reasignaciones. La prueba monetaria completa corresponde a 06.
