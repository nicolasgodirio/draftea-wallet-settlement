# Revisiones concurrentes de un mercado

[Decisión de liquidación](../docs/decisions/004-liquidacion.md) · [Recepción y excepciones](auditoria.md#4-excepciones-al-plazo-de-corrección) · [Capacidad](operacion-equipo.md#despacho-de-liquidaciones)

## Cuándo empezar

Liquidar desde el primer resultado completo, autenticado y apto para pago. Un aviso preliminar no autoriza pagos. Un intervalo sin mensajes no garantiza que dejaron de llegar correcciones. Las 24 h se cuentan desde la primera conciliación que prueba la liquidación inicial de todas las apuestas. Esperar ese vencimiento para empezar sería circular. Solo esperar una señal irrevocable si el proveedor garantiza esa propiedad y el contrato de tiempos lo admite. Mantener el premio disponible al acreditarlo y medir por moneda cuánto queda expuesto hasta corregirlo.

## Admisión y trabajo en vuelo

El cierre fija el conjunto de apuestas aceptadas. El ingreso bloquea la fila de mercado en exclusiva sin tomar wallets. Registrar cada entrega, conservar el primer instante y comparar contenido de negocio normalizado, excluyendo metadatos de transporte. Decidir admisión, estado y trabajo único por mercado y versión en el mismo commit. Confirmar al proveedor después. La ventana ordinaria usa la primera recepción duradera de cada revisión.

| Entrada | Efecto |
|---|---|
| Misma revisión y contenido | Devolver estado previo. Conservar trabajo, plazos y progreso. Un reenvío nunca levanta una disputa. |
| Inferior a la admitida | Guardar la evidencia, también si contradice un resultado antiguo. Conservar la instantánea superior válida. |
| Superior, completa y en plazo | Salvo disputa, admitirla e invalidar los trabajos superados. Si solo hay diferencias y faltan versiones, pedir el resultado completo. |
| Mismo número vigente y distinto contenido | Guardar ambos originales, marcar `DISPUTED` y alertar. Suspender efectos nuevos de esa revisión y conciliar los ya confirmados. |
| Resolución de disputa | Exigir una versión superior completa identificada como resolución oficial. Autenticarla por el canal acordado. Registrar otras entregas sin habilitar pagos mientras dure la disputa. Si está fuera de plazo, aplicar el procedimiento excepcional. |

Una discrepancia en una revisión aún no admitida bloquea ese caso. Una excepción pendiente no reemplaza la versión admitida. Mantener cerrado el mercado para nuevas apuestas. El alcance de la pausa es la liquidación del mercado. Seguir tratando los retiros según el [contrato de pagos](pagos.md).

## Cómo ejecutar cada revisión

1. Reutilizar los límites de los rangos del mercado, completar los que faltan y conservar pendientes incluso si cambia la versión durante la enumeración. El coordinador despacha primero rangos con apuestas abiertas. En rangos mixtos separar pasadas de primeras liquidaciones y ajustes. Identificar el trabajo por revisión, rango y pasada. Mantener una ventana acotada de mensajes en vuelo, sin depender del orden de SQS.
2. Repartir la capacidad segura entre ambos coordinadores mediante concesiones de rangos en PostgreSQL. Cada segundo calcular las tasas que faltan para llegar al 95 % y 100 % iniciales en sus respectivos plazos. Reservar la mayor y un margen medido. Solo con holgura adelantar ajustes priorizando exposición y antigüedad. Tras completar las iniciales, dedicar el cupo restante a la revisión vigente. Si un plazo vence, guardar el incumplimiento y continuar.
3. El mensaje solo referencia trabajo. En una transacción breve tomar wallet, mercado compartido y apuesta, en ese orden. Mantener el bloqueo de mercado hasta el commit. Verificar trabajo autorizado, generación y concesión del rango, revisión admitida sin disputa y última aplicación. Un mensaje obsoleto no puede cambiar por sí solo a otra versión. Si el worker obtuvo el bloqueo antes, su commit precede a la disputa y se concilia. Si ganó la disputa, el worker no aplica efectos. Medir la demora desde la llegada hasta el bloqueo efectivo.
4. Consumir la reserva inicial una vez y emitir `bet.settled`, aun si la primera revisión aplicada es v3. Si ya se aplicó v1, comparar el retorno de v3 contra v1 aunque se haya omitido v2. Emitir `bet.corrected`, incluso con diferencia cero. Aplicar el [tratamiento de faltantes](../docs/data-and-events.md#ejemplo-desde-la-contabilidad-de-la-plataforma) y registrar los efectos en el mismo commit. Un reintento de la misma revisión carece de efecto adicional.
5. Una wallet ocupada deja un pendiente duradero. Reintentar con espera variable y pasar a espera acotada por antigüedad. Persistir el progreso antes del acuse. Tras caída o expiración, reanudar desde lo confirmado. Conciliar cobertura por rango contra los IDs del cierre, incluidos pendientes. La admisión superior transfiere la responsabilidad de cubrirlos al nuevo trabajo. Conservar el historial de cada revisión superada.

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

Ejecutar `node specs/revisiones-pg.cjs` con pg 8 disponible y WALLET_TEST_DSN apuntando a PostgreSQL 16 desechable con permiso para crear esquemas. El [ensayo](revisiones-pg.cjs) crea un esquema único y lo retira al finalizar. Tres corridas observaron cuatro esperas reales cada una, tres liquidaciones iniciales y dos ajustes. Todas las apuestas terminaron en v3. Verifica bloqueos, conflicto, salto de versión, duplicado y rollback con efectos lógicos simplificados. Faltan la integración monetaria, concesiones, SQS y [carga mixta](latencia.md).
