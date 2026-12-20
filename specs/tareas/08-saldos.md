# 08 · Saldo de sesión y proyección Redis

Depende de 02, 07

## Objetivo

Implementá el [contrato de lectura por versión](../lecturas-saldo.md) de acuerdo con el [ADR de sesión](../../docs/decisions/007-lecturas-de-saldo.md) y el [modelo de capacidad](../redis-capacidad.md).

## Entrega

- Agregá los perfiles GetBalance y ProjectBalance en Fargate. Compartí el adaptador Redis de escritura condicional. Usá el ID global de wallet, moneda y comparación de bigint sin conversión a flotante. Una versión anterior o repetida no refresca el TTL.
- Autorizá al titular antes del GET. Verificá versión mínima y frescura. Ante una ausencia, agrupá 6 ms antes del pool por wallet, libro y moneda autorizados. Limitá a seis permisos por segundo móvil y dos cada 100 ms por tarea habilitada, revalidá cada mínimo y limitá la suma de respaldos SQL sin depender de Redis, incluidos despliegues. Al agotar el permiso, devolvé 503 con Retry-After. El POST ya entrega saldo y secuencia.
- Implementá cliente de clúster, pools acotados, aislamiento de slots, redescubrimiento y recarga de script tras promoción. Documentá recuperación de eventos cuyo offset ya avanzó y medí acierto útil, desfase, errores y presión en el writer.

## Aceptación

- [ ] Repetí las [pruebas de ausencias](../fargate/README.md) periódicas, aleatorias y agrupadas. Cancelar un solicitante no invalida la respuesta de los demás. Un snapshot insuficiente para una sesión nunca se devuelve a esa sesión.

- [ ] Con sesión en 42 y réplica promovida en 41, ningún GET exitoso devuelve 41. Sin respaldo se conserva el último dato confirmado. Dos sesiones convergen tras recuperar la proyección.
- [ ] Una entrega tardía, expulsión, reordenamiento o secuencia superior a 2^53 conserva la comparación exacta. Un usuario ajeno no obtiene un saldo de caché.
- [ ] El límite agregado de SQL se respeta al simular pérdida de zona y caída total de Redis. Si el writer está en transición, se corta el respaldo. Compará TTL de 60 y 300 segundos.

## Prueba

Corré `node specs/lecturas-saldo.cjs` y `node specs/redis-capacidad.cjs`. Agregá pruebas Go con un clúster de ensayo y lecturas concurrentes. Informá aparte los casos de failover administrado que requieran el entorno de AWS.
