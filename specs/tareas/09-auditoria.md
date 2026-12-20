# 09 · Archivo, reconstrucción y excepciones

Depende de 06, 07

## Objetivo

Implementá el [procedimiento de auditoría](../auditoria.md) y el [archivo seguro de intenciones](../seguridad-e-idempotencia.md). Protegé la evidencia por cinco años calendario y conservá referencias necesarias para ajustes posteriores.

## Entrega

- Agregá dos perfiles programados de `src/cmd/wallet` para tareas separadas de exportación y verificación con identidades distintas. Incluí un adaptador de prueba versionado. Generá lotes, manifiestos firmados con versiones de objetos, IDs y cobertura, además de una comprobación de retención. Usá bibliotecas mantenidas.
- Verificá la partición cerrada completa, incluidos commits tardíos, referencias y totales por libro. Separá plazos de comandos, histórico, Kafka y outbox. Implementá una evaluación de elegibilidad para purga con ejecución simulada por defecto. No borres evidencia real.
- Reconstruí hasta una secuencia consistente desde un corte verificado, archivo y tramo local. Para una corrección excepcional rehidratá fuera de la transacción y revalidá versión, evidencia, aprobaciones y faltantes antes de crear el trabajo único. La liquidación usa la rutina de 06.

## Aceptación

- [ ] Un lote solapado no duplica. Un hueco, firma inválida, versión ausente, contenido contradictorio o retención insuficiente bloquea el retiro. Una apuesta abierta y un retiro incierto siguen disponibles.
- [ ] Reconstruir una wallet con pagos, reserva, corrección y retiro produce la misma secuencia y saldos que el corte. Los registros originales permanecen intactos.
- [ ] Un ajuste tardío sin dos responsables distintos queda pendiente. Uno aprobado, repetido después del archivo, tiene un único efecto. Un cambio de versión obliga a reevaluar el caso.

## Prueba

Ejecutá `node specs/auditoria.cjs` y `node specs/correcciones.cjs`. Probá el adaptador con un almacén aislado. Informá la ventana entre commit y protección efectiva y qué controles de Object Lock, IAM y restauración quedan por medir.
