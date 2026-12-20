# 01 · Base contable y contratos compartidos

Sin dependencias

## Objetivo

Implementá la mínima base PostgreSQL y Go que permita contabilizar de forma atómica en un libro. Leé el [ADR del ledger](../../docs/decisions/002-ledger.md), la [organización de Go](../organizacion-go.md) y el [modelo por país](../segundo-pais.md).

## Entrega

- Agregá migraciones compatibles en `src/migrations/`, tipos exactos en `src/internal/money/` y contratos de asiento y de sobre en `src/internal/ledger/` y `src/internal/events/`. Mantené el módulo existente y la prueba aislada.
- Creá moneda, libro, regla, wallet, cuentas, diario, transferencias y outbox. Usá referencias por libro, secuencia de wallet bajo bloqueo y contrapartidas permitidas por motivo. Derivá la proyección de las líneas. No serialices todas las wallets sobre una fila de la casa.
- Definí una rutina interna de contabilización y el contrato común de intenciones de usuario. Separá propietario de las funciones y roles de ejecución. Agregá fixtures de prueba y un comando reproducible para aplicar las migraciones en una base vacía.

## Aceptación

- [ ] Un abono sintético de 10.000 centavos y una reserva de 8.000 dejan 2.000 disponibles y 8.000 reservados. Reconstruir desde las líneas da las mismas cifras y secuencias contiguas.
- [ ] Monto cero, desborde, cuenta de otra wallet, cruce de libros y reserva sin fondos fallan sin cambios parciales. El rol de aplicación no puede editar el diario.
- [ ] Un fallo inducido justo antes de insertar en el outbox revierte también la proyección y el asiento. Repetir la migración mediante su ejecutor conserva el estado.

## Prueba

Ejecutá la integración contra PostgreSQL 16 con los roles reales del ensayo. Usá [el ejemplo de restricciones](../segundo-pais.sql) como referencia. Adjuntá consultas de conciliación por wallet y por libro y sus salidas.
