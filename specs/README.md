# Guía de implementación con agentes

**Empezá por la tarea 01.** Cada archivo de [tareas](tareas/) contiene un prompt, contratos de entrada, entregables y criterios observables. El repositorio incluye una [prueba Go de concurrencia](../src/README.md) y modelos de diseño. El resto de la aplicación es trabajo propuesto. Las once tareas describen cómo construirla después del challenge.

## Cómo ejecutar una tarea

Desde la raíz, con Node.js 20 o posterior, ejecutá los comandos que necesites. El generador usa solo módulos incluidos en Node.

~~~sh
node specs/prompt.cjs --lista
node specs/prompt.cjs --check
node specs/prompt.cjs 01
node specs/prompt.cjs --revision 01
~~~

1. Pegá la salida de `node specs/prompt.cjs 01` en una sesión de un agente con acceso al repositorio. El comando imprime el encargo completo. Las referencias se abren desde la raíz. El agente implementa solo esa tarea en una rama de trabajo. Sin Node podés juntar las [reglas comunes](reglas.md) y la ficha correspondiente conservando sus enlaces relativos.
2. Pedile al agente el cambio y los resultados por criterio. El ingeniero revisa el diff, en particular permisos, migraciones y compatibilidad de contratos.
3. En una sesión independiente con el mismo cambio disponible, pegá la salida de `node specs/prompt.cjs --revision 01` junto con la referencia al diff. La [revisión](revision.md) busca casos de fallo y devuelve evidencia sin modificar código. Si hay hallazgos, devolvelos a la sesión de implementación y repetí las pruebas.
4. Integrá en orden de dependencias. Una ficha existente no demuestra que esté implementada. Confirmá que el contrato y las pruebas de cada requisito previo estén en la rama. Si faltan, resolvé esa tarea primero. Conservá los resultados pendientes como tales.

## Orden de trabajo

| Tarea | Depende de | Evidencia decisiva |
|---|---|---|
| [01 · Ledger](tareas/01-ledger.md) | Inicio | Un fallo antes del outbox revierte todo el asiento. |
| [02 · Apuestas](tareas/02-apuestas.md) | 01 | Dos intentos concurrentes no gastan los mismos fondos. |
| [03 · Pagos](tareas/03-pagos.md) | 02 | Un pago confirmado con respuesta perdida se aplica una vez. |
| [04 · Resultados](tareas/04-resultados.md) | 02 | Una revisión vieja no reemplaza una nueva. |
| [05 · Concesiones SQL](tareas/05-despacho.md) | 04 | Varias réplicas de Settlement recuperan 5.000 rangos sin huecos. |
| [06 · Liquidación](tareas/06-liquidacion.md) | 03, 05 | Recuperación tras 250.000 commits y corrección tras retiro. |
| [07 · Eventos](tareas/07-eventos.md) | 01 | El replay conserva secuencias e identidad. |
| [08 · Saldos](tareas/08-saldos.md) | 02, 07 | Una promoción de Redis nunca hace retroceder la sesión. |
| [09 · Auditoría](tareas/09-auditoria.md) | 06, 07 | Reconstrucción exacta y bloqueo de purga ante huecos. |
| [10 · Segundo país](tareas/10-segundo-pais.md) | 08, 09 | Los movimientos quedan aislados por libro. |
| [11 · Operación](tareas/11-operacion.md) | 08, 09 | Carga mixta, plazos, recuperación y presupuesto. |

Tras 01 se pueden avanzar 02 y 07 en paralelo. Tras 02 se abren pagos y resultados. La entrega de 06 necesita la conciliación de pagos y los rangos de 05. La activación del segundo país puede esperar al período de expansión. La prueba de operación inicial en MXN no depende de esa activación. Cuando se incorpore el segundo libro, repetí 11 para la nueva mezcla.

Para el [equipo de seis](operacion-equipo.md), la pareja de dinero lleva 01–03, mercados lleva 04–06 y saldos lleva 07–09. La revisión contable de 06 y 09 es cruzada. Las tareas 10 y 11 requieren evidencia de las tres áreas. Antes de integrar ramas paralelas coordiná la numeración de migraciones y los cambios de contratos. Repetí pruebas sobre la rama integrada.

## Qué se puede verificar hoy

- `node specs/prompt.cjs --check` comprueba estructura de las fichas, referencias locales, orden de dependencias y generación de prompts. No ejecuta un agente.
- `node specs/prompt.cjs --modelos` corre los modelos locales sin PostgreSQL, AWS ni dependencias externas. Incluye los modelos de [revisiones](revisiones.md), [concesiones por flota](operacion-equipo.md#despacho-de-liquidaciones), capacidad y costos. Cada archivo también se ejecuta por separado.
- Para integración usá Go 1.25 o superior y una instancia PostgreSQL 16 desechable. Configurá `WALLET_TEST_DSN` en el entorno y ejecutá `(cd src && go test -v -count=1 ./...)`. La [prueba de permisos y archivo](seguridad-e-idempotencia.md) requiere privilegios de laboratorio y usa ROLLBACK. Para las carreras de liquidación ejecutá `node specs/revisiones-pg.cjs` con pg 8 y permiso de crear esquemas. El [ensayo de CDC](outbox.md) requiere una base exclusiva, pg 8 y replicación lógica. Los ensayos que crean objetos persistentes necesitan una base limpia por corrida.
- Para probar el [corte de mercado C1](c1/README.md), ejecutar sus pruebas de recuperación y carga contra PostgreSQL 16 exclusivo.
- Para [comparar las tres tasas de liquidación](tasas.md) usá `node specs/tasas.cjs`. El cálculo incluye los resultados guardados.
- Para el [ensayo local de interferencia](control-writer.md) ejecutá `node specs/mezcla-writer.cjs` en una base exclusiva de PostgreSQL 16 con WAL lógico y pg 8. Para simular el despacho sin conexión usá `node specs/control-writer.cjs`.
- Las mediciones en AWS quedan pendientes. El [plan de carga](latencia.md) y el [procedimiento de incidentes](resiliencia.md) explican qué recolectar. El [presupuesto de Fargate](costos.md) incluye [nueve shards](redis-capacidad.md) y liquidación todo el mes.
- Para verificar los [resultados de capacidad](fargate/README.md), ejecutá `python3 specs/fargate/comprobar.py specs/fargate/resultados`. Para repetirlos, `bash specs/fargate/reproducir.sh` usa Docker local. Para aislar la protección por wallet y el respaldo de GetBalance usar `bash specs/fargate/reproducir.sh protecciones`. Para verificar solo la evidencia guardada ejecutar `python3 specs/fargate/protecciones.py`.

## Ejemplo de revisión de la tarea 05

Con 04 ya implementada, ejecutá `node specs/prompt.cjs 05` y revisá con `node specs/prompt.cjs --revision 05`. Pedí evidencia de que un proceso que retoma la ejecución tras perder su concesión no puede cerrar el rango de su sucesor. La comprobación de un solo efecto monetario corresponde a 06 y el plazo de 60 segundos a 11.
