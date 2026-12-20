# Saldo confirmado y lecturas por versión

La garantía se refiere a incluir el efecto de la operación confirmada y todo lo que la sesión ya observó. El saldo puede aumentar o disminuir. La secuencia nunca retrocede. Si otra operación ya avanzó la wallet, mostrar la versión mayor. Una sesión sin versión previa puede observar desfase.

## Contrato

1. En la transacción de PlaceBet, usar [UPDATE RETURNING](https://www.postgresql.org/docs/16/dml-returning.html) para capturar la fila actualizada y persistir el resultado junto con la intención. Enviar la respuesta solo después de confirmar el commit. Ante timeout reintentar con la misma clave. La respuesta repetida conserva el estado histórico de la operación.

~~~json
{
  "bet_id": "b-89",
  "status": "accepted",
  "balance_after": {
    "wallet_id": "w-12",
    "currency": "MXN",
    "available": 2000,
    "bet_reserved": 8000,
    "withdrawal_reserved": 0,
    "seq": "42"
  }
}
~~~

2. Mostrar 20 MXN disponibles y 80 reservados sin disparar un GET de confirmación. Conservar la versión más alta por usuario autenticado, wallet y moneda. Comparar numéricamente al recibir cualquier respuesta, incluidas las consultas ya en vuelo. Mantener el mínimo entre recargas de la sesión, compartirlo entre pestañas cuando corresponda y aislarlo al cambiar de usuario. Tratar un mismo número con importes distintos como inconsistencia. No calcular el saldo restando el importe a una copia local.
3. Enviar `GET /wallets/w-12/balance?min_seq=42` en la próxima consulta ordinaria. Resolver y autorizar la wallet para el usuario. Validar el mínimo como entero decimal positivo o cero. Responder con snapshot y versión usando `Cache-Control: private, no-store`. El parámetro solo expresa frescura. Limitar consultas por usuario y globalmente para que un mínimo arbitrariamente alto no fuerce accesos ilimitados.
4. Si Redis alcanza el mínimo y cumple la política de frescura, devolverlo. En ausencia de clave, vencimiento, error o atraso, agrupar durante 6 ms las solicitudes autorizadas del mismo libro, wallet y moneda en cada proceso. Solo el líder pide permiso antes de obtener conexión. Aplicar el [presupuesto de respaldo](redis-capacidad.md#procedimiento-de-failover) y acotar el contexto compartido con independencia de cada solicitante. Comprobar el mínimo de cada solicitante tras agrupar. Consultar la fila en una sentencia nueva, repoblar con comparación de versión y devolver el resultado válido aun si falla Redis. Para una versión imposible tras consultar el primario sano, devolver conflicto y conciliar la sesión. Si no hay capacidad o el primario está en transición, devolver 503 con Retry-After. Mantener visible el último dato confirmado, marcado como pendiente de actualización.

## Proyección Redis

Clave `balance:{wallet_id}:<currency>` con ID global, moneda del libro, saldo completo, secuencia y momento de la última validación. Conservar el mínimo de sesión de cada wallet al cambiar de país. Aplicar en un solo [script atómico](https://redis.io/docs/latest/develop/programmability/eval-intro/) la comparación, escritura y expiración. Usar secuencias decimales normalizadas a 19 posiciones y comparación lexicográfica para cubrir bigint positivo sin perder precisión en Lua. Tanto el consumidor como la recarga del writer usan esta operación.

- Aceptar solo una versión mayor si la clave existe. Una versión menor nunca renueva la expiración. Duplicados tampoco la renuevan. La fecha de un evento proviene del cambio original, para que un replay tardío no parezca reciente.
- Comparar 60 s con 300 s de TTL medio y variación de ±10 % para dispersar expiraciones. Validar el [presupuesto de recargas y la recuperación tras promoción](redis-capacidad.md) antes de fijar el TTL. Limitar la vida restante de eventos antiguos y descartar los ya vencidos. Recargar desde el primario si hace falta. Medir antigüedad y lag de CDC antes de acordar una ventana de frescura general.
- La pérdida de la clave también elimina su versión. Un replay antiguo puede repoblarla. El mínimo de sesión sigue protegiendo a quien ya vio una versión superior. Probar dos dispositivos con mínimos independientes. Mientras CDC está pausado, el segundo puede ver una versión anterior. Tras reanudar CDC y consultar de nuevo, ambos deben converger. No se requiere un canal WebSocket.

## Verificación

Ejecutar `node lecturas-saldo.cjs` desde specs. El [modelo](lecturas-saldo.cjs) permuta ocho entregas y fallos, incluidas respuestas viejas, apuesta, depósito, reintento, dos eventos CDC, recarga atrasada y expulsión. En 40.320 órdenes la sesión nunca retrocedió. Son intercalaciones sintéticas, no frecuencias esperadas ni una prueba de Redis real.

En integración, pausar CDC, confirmar una apuesta, retrasar un GET anterior y simular la caída de Redis. Verificar que el POST presenta el saldo correcto sin una segunda lectura, que un GET exitoso cumple su mínimo y que un error no borra el saldo visible. Reiniciar el consumidor con eventos duplicados y validar convergencia. Repetir con una segunda wallet, otra moneda y una corrección concurrente.

Medir por separado aciertos de clave y aciertos que cumplen la versión y frescura. A 240.000 consultas/s un 1 % de consultas no servibles genera hasta 2.400 búsquedas/s antes de agrupar y limitar. Si cada una de las 12.000 apuestas/s fuerza una consulta inmediata y CDC sigue atrás, esa consulta redundante puede generar por sí sola 12.000 búsquedas/s. Evitarla forma parte del contrato.
