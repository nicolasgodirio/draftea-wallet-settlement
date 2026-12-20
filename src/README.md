# Prueba de reservas concurrentes en PostgreSQL

El riesgo es aceptar dos apuestas con el mismo dinero o confirmar una cuota que venció esperando un bloqueo. Dos conexiones ejecutan las operaciones y una tercera comprueba con `pg_blocking_pids` que la segunda espera a la primera antes de liberarla. El código crea un esquema único y lo elimina al terminar. Ejecutar solo en una base de prueba con permiso para crear esquemas.

Desde este directorio, con Go 1.25 o posterior, PostgreSQL 16 y una cadena de conexión configurada en `WALLET_TEST_DSN`, ejecutar `go test -v -count=1`. Un ejemplo para una base local ya existente es `WALLET_TEST_DSN='host=localhost dbname=wallet_test sslmode=disable' go test -v -count=1`.

**Resultado local en PostgreSQL 16.16.** La prueba pasó tres veces con `go test -v -count=3`. Con 100 MXN, A reservó 80. Antes del commit de A, B pudo leer 100 disponibles. Al intentar reservar otros 80 esperó, obtuvo fondos insuficientes y observó los 20 restantes. Repetir A devolvió la aceptación previa y cambiar el importe dio conflicto.

Se probaron ambos desenlaces de una ejecución concurrente con la misma clave. La primera reserva C por 5 MXN se revirtió y el reintento pudo confirmarse. Para F, también de 5 MXN, el primer intento confirmó y el segundo recuperó la aceptación. Se verificó una sola reserva para F, con un asiento y una fila de outbox. F conservó su aceptación al repetirse después del cierre y del vencimiento. Quedaron 10 disponibles, 90 reservados, cuatro asientos contando el depósito y tres filas de outbox. La prueba simplifica el outbox a una fila por aceptación. El diseño completo emite eventos de saldo y apuesta.

También se comprobó que una wallet ocupada puede omitirse y recuperarse después, que una cuota vencida durante la espera se rechaza y que un cierre que gana la carrera impide aceptar. El SQL representa la decisión de una apuesta con una fila de intención, una moneda y un mercado. Solo compara el importe en el reintento. El diseño completo compara todos los términos y conserva la identidad de la cuota.

Una [prueba SQL independiente](../specs/seguridad-e-idempotencia.md) cubre permisos y reintentos tras retirar la partición. El ensayo Go no ejecuta una liquidación real, protección de privilegios, la entrega de eventos ni tráfico representativo de producción. El tiempo de la suite no mide el p99.
