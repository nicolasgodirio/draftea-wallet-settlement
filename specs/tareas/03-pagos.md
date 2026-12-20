# 03 · Depósitos, retiros y conciliación

Depende de 02

## Objetivo

Implementá el contrato de [pagos](../pagos.md) y los [retiros inciertos](../../docs/decisions/008-pagos.md). Mantené el proveedor como doble local determinista con envío, consulta por referencia, notificación y extracto.

## Entrega

- Implementá `internal/payments`, los perfiles PaymentHook, Withdraw, SendWithdrawal y Reconcile de `cmd/wallet` bajo `src/`. Separá recepción, reserva, despacho y conciliación mediante permisos. Guardá identidad económica, evidencia y estado del trabajo en PostgreSQL.
- Deducí el libro desde la cuenta verificada. Un depósito confirmado tiene una sola acreditación por proveedor, cuenta e ID de pago. Para retiros vinculá autorización, importe y destino a la intención. Persistí la reserva y la orden antes de responder 202.
- Compartí la transición terminal entre webhook, consulta y extracto. Ante incertidumbre conservá reserva y referencia. Condicioná todo reenvío a la garantía contractual todavía válida. Documentá discrepancias y cómo reanudar el conciliador.

## Aceptación

- [ ] Dos entregas de un pago con IDs de webhook distintos acreditan una vez, también después de archivar. Una contradicción de importe se investiga sin segundo asiento.
- [ ] Pago aplicado con respuesta perdida y confirmación concurrente por dos canales generan una sola salida de caja. Sin garantía vigente no hay reenvío. Un estado transitorio nunca libera la reserva.
- [ ] Una apuesta y un retiro de 80 MXN sobre 100 no comparten fondos. Un rechazo terminal devuelve una sola vez la reserva. Repetir el mismo extracto no modifica saldos.

## Prueba

Ejecutá `node specs/pagos.cjs` desde la raíz como referencia. Repetí los casos contra el adaptador simulado y PostgreSQL con barreras antes y después del envío. Informá llamadas externas por referencia, pagos efectivos, reservas y asientos.
