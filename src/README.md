# Reservas, liquidación y recuperación por mercado

Prueba ejecutable en Go 1.25 y PostgreSQL 16 del [ADR 003](../docs/decisions/003-concurrencia.md). Configurar `WALLET_TEST_DSN` con una base desechable que permita crear esquemas. Desde este directorio ejecutar `go test -race -count=3 ./...`, `go vet ./...` y `go build ./...`. Cada prueba crea un esquema y lo elimina al finalizar. No ejecutar en producción ni junto con otro ensayo que use las mismas claves advisory.

## Qué hace el código

- [market.sql](market.sql) mantiene el estado vigente y el destino de los comandos pendientes. Cada mercado tiene un ID entero único y una sola clave advisory de transacción en el espacio 731. Antes de adaptar IDs externos, asignarles claves internas únicas y estables.
- [market.go](market.go) expone `Submit`, `Finish` y `RecoverPending`. Usar una conexión exclusiva sin transacción abierta, con plazo de contexto y límites de espera configurados. Un ticket confirma recepción. La generación cero indica que solo se guardó evidencia. Para generaciones positivas intentar finalizar de inmediato. Si se perdió la respuesta, consultar o repetir la misma identidad con idénticos términos. En cada pasada el recuperador procesa la primera generación pendiente por mercado. Repetir desde las réplicas de Markets hasta vaciar pendientes, incluso tras reinicios.
- [proof.sql](proof.sql) implementa `place` y `apply_bet`. Una llamada por transacción. La segunda devuelve `frozen` durante el relevo, `paused` durante la disputa y `obsolete` para otra revisión. Reprogramar el trabajo pendiente según la revisión vigente. Solo `active_job` autoriza el despacho. Volver a validar en cada efecto.

## Garantías verificadas

[Dos reservas concurrentes](proof_test.go) de 80 MXN sobre 100 dejan una aceptación, 20 disponibles y 80 reservados. Se comprueban reintentos concurrentes tras rollback y commit, conflicto por importe, omisión de wallet ocupada, vencimiento durante espera, cierre y repetición de una aceptación anterior. El saldo se reconstruye desde el diario.

[Las pruebas de mercado](market_test.go) cubren entregas simultáneas contradictorias, generaciones fuera de orden, dos finalizadores, respuesta perdida, repetición de efectos, rollback de corrección y un ajuste sin cambio de saldo. Una apuesta de 100 a cuota 2 gana 200. Tras un retiro simulado de 150, una corrección a pérdida deja 150 de faltante. Una resolución ganadora posterior cancela ese faltante y acredita 50. Se concilian reservas, saldo, secuencia, efectos y outbox. Ver también [interrupciones y carga comparativa](../specs/c1/README.md).

## Límites

La prueba usa MXN en centavos, cuota fija, una selección y resultados completos ya autenticados y dentro del plazo. Cierre sin resultado usa revisión cero. Los reintentos comparan wallet, mercado e importe. Una fila de outbox representa el efecto de apuesta, incluso con diferencial cero. El diseño completo distingue eventos de saldo y apuesta y compara todos los términos de la garantía. Autenticación, plazo de corrección, permisos del proveedor, asignación distribuida de rangos, CDC y entrega externa quedan fuera de esta prueba. La [prueba independiente de idempotencia](../specs/seguridad-e-idempotencia.md) trata el archivo y los permisos.
