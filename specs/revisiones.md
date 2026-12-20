# Revisiones concurrentes de un mercado

[Decisión de liquidación](../docs/decisions/004-liquidacion.md) · [Recepción y excepciones](auditoria.md#4-excepciones-al-plazo-de-corrección) · [Capacidad](operacion-equipo.md#despacho-de-liquidaciones)

## Cuándo empezar

Liquidar desde el primer resultado completo, autenticado y apto para pago. Un aviso preliminar no autoriza pagos. Un intervalo sin mensajes no garantiza que dejaron de llegar correcciones. Las 24 h se cuentan desde la primera conciliación que prueba la liquidación inicial de todas las apuestas. Esperar ese vencimiento para empezar sería circular. Solo esperar una señal irrevocable si el proveedor garantiza esa propiedad y el contrato de tiempos lo admite. Mantener el premio disponible al acreditarlo y medir por moneda cuánto queda expuesto hasta corregirlo.

## Admisión y trabajo en vuelo

Aplicar [C1](../docs/decisions/003-concurrencia.md). Registrar entrega autenticada, hora, contenido normalizado, decisión y generación por mercado en el primer commit. El acuse de recepción durable permite recuperar el trabajo. La pausa impide nuevas admisiones. Drenar en otra transacción, fijar el conjunto de cierre y publicar revisión y trabajo único juntos. Si hay más comandos, conservar la pausa hasta procesarlos en orden. Comparar contra el destino de toda la cola para no perder una contradicción concurrente.

| Entrada | Efecto |
|---|---|
| Misma revisión y contenido | Devolver estado previo. Conservar trabajo, plazos y progreso. Un reenvío nunca levanta una disputa. |
| Inferior a la admitida | Guardar la evidencia, también si contradice un resultado antiguo. Conservar la instantánea superior válida. |
| Superior, completa y en plazo | Salvo disputa, admitirla e invalidar los trabajos superados. Si solo hay diferencias y faltan versiones, pedir el resultado completo. |
| Mismo número vigente y distinto contenido | Guardar ambos originales, marcar `DISPUTED` y alertar. Suspender efectos nuevos de esa revisión y conciliar los ya confirmados. |
| Resolución de disputa | Exigir una versión superior completa identificada como resolución oficial. Autenticarla por el canal acordado. Registrar otras entregas sin habilitar pagos mientras dure la disputa. Si está fuera de plazo, aplicar el procedimiento excepcional. |

Una discrepancia en una revisión aún no admitida bloquea ese caso. Una excepción pendiente no reemplaza la versión admitida. Mantener cerrado el mercado para nuevas apuestas. El alcance de la pausa es la liquidación del mercado. Seguir tratando los retiros según el [contrato de pagos](pagos.md).

## Cómo ejecutar cada revisión

1. Reutilizar los límites de los rangos del mercado, completar los que faltan y conservar pendientes incluso si cambia la versión durante la enumeración. Settlement reclama primero rangos con apuestas abiertas. En rangos mixtos separar pasadas de primeras liquidaciones y ajustes. Identificar el trabajo por revisión, rango y pasada. Limitar concesiones vigentes entre todas las réplicas.
2. Repartir la capacidad segura entre todas las réplicas de Settlement mediante concesiones de rangos en PostgreSQL. Cada segundo calcular las tasas que faltan para llegar al 95 % y 100 % iniciales en sus respectivos plazos. Reservar la mayor y un margen medido. Solo con holgura adelantar ajustes priorizando exposición y antigüedad. Tras completar las iniciales, dedicar el cupo restante a la revisión vigente. Si un plazo vence, guardar el incumplimiento y continuar.
3. En una transacción breve validar la concesión bajo lock compartido y luego tomar wallet, advisory compartido y apuesta, en ese orden. Releer tras el permiso y diferir si hay pausa. Mantener el permiso hasta el commit. Verificar trabajo autorizado, generación y concesión del rango, revisión admitida sin disputa y última aplicación. Un rango obsoleto no puede cambiar por sí solo a otra versión. Solo una lectura que autorizó antes de la pausa permite completar el efecto anterior. Medir la exposición desde la recepción.
4. Consumir la reserva inicial una vez y emitir `bet.settled`, aun si la primera revisión aplicada es v3. Si ya se aplicó v1, comparar el retorno de v3 contra v1 aunque se haya omitido v2. Emitir `bet.corrected`, incluso con diferencia cero. Aplicar el [tratamiento de faltantes](../docs/data-and-events.md#ejemplo-desde-la-contabilidad-de-la-plataforma) y registrar los efectos en el mismo commit. Un reintento de la misma revisión carece de efecto adicional.
5. Una wallet ocupada deja un pendiente duradero. Reintentar con espera variable y pasar a espera acotada por antigüedad. Persistir el progreso antes de cerrar el rango. Tras caída o expiración, reanudar desde lo confirmado. Conciliar cobertura por rango contra los IDs del cierre, incluidos pendientes. La admisión superior transfiere la responsabilidad de cubrirlos al nuevo trabajo. Conservar el historial de cada revisión superada.

## Tres mediciones independientes

Fijar N al cierre. Para N = 0 informar mercado sin apuestas. Usar como origen la primera publicación válida del proveedor si su marca es fiable y reconstruible. Conservar también la primera llegada válida al ingreso y el commit de recepción. Si solo se conoce la llegada, informar la medida local y marcar el tramo externo sin verificar. Un reenvío, caída, revisión superior o disputa nunca reinicia el reloj inicial.

| Medida | Criterio |
|---|---|
| Cobertura inicial | Apuestas distintas con primer commit de liquidación dividido por N. Exigir al menos 95 % en 60 s y todas en 300 s desde el primer resultado. Confirmar esta interpretación con Draftea. |
| Cobertura vigente | En esos mismos cortes informar qué fracción de N refleja la revisión admitida sin disputa. En disputa informar bloqueo y cantidad afectada sin certificar vigencia. |
| Convergencia | Para cada corrección ordinaria medir desde su propio resultado hasta aplicar esa versión a N, incluidas primeras liquidaciones. Probar 95 % en 60 s y 100 % en 300 s como objetivo interno. Informar cobertura al relevo y vencimientos si otra revisión la supera. |

Usar marcas duraderas por apuesta, agregadas por rango, sin una fila de conteo global por commit. Contar ganadoras, derrotas y anulaciones. Excluir reintentos, pendientes y ajustes del contador inicial. Reconstruir los cortes con evidencia del commit o una confirmación posterior conservadora. Evitar inferir el commit desde el inicio de la transacción o la entrega a Kafka. Registrar demora de pausa, exposición, recuperación y faltante por moneda.

## Ejemplo reproducible

Ejecutar `node specs/plazos-revisiones.cjs` desde la raíz. La [simulación](plazos-revisiones.cjs) supone 10 s de preparación, 10.000 aplicaciones/s y relevo inmediato salvo la pausa indicada. Al segundo 35 hay 250.000 apuestas liquidadas en v1.

| Escenario | Primeras a 60 s | Vigentes a 60 s | 95 % inicial | 100 % vigente |
|---|---:|---:|---:|---:|
| Solo v1 | 500.000 | 500.000 | 57,5 s | 60 s |
| v2, abiertas primero | 500.000 | 250.000 | 57,5 s | 85 s |
| v2, ajustes primero | 250.000 | 250.000 | 82,5 s | 85 s |
| v2, abiertas primero y pausa de 3 s | 470.000 | 220.000 | 60,5 s | 88 s |

Con abiertas primero, v2 alcanza el 95 % al segundo 82,5, 47,5 s después de llegar. Exigir 475.000 en v2 al segundo 60 original requeriría 19.000/s en los 25 s restantes. Un cambio arbitrariamente próximo al vencimiento impide garantizar ese objetivo con capacidad finita.

Para probar interrupciones y carreras con PostgreSQL 16 ejecutar [las pruebas de C1](c1/README.md). La [prueba de concesiones](fargate/README.md) cubre una revisión. Faltan varias revisiones con concesiones y [carga mixta](latencia.md) en AWS.
