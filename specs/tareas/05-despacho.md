# 05 · Coordinador de liquidaciones en Fargate

Depende de 04

## Objetivo

Implementá DispatchRanges como servicio Go independiente de GetBalance y del ingreso de resultados. Debe recuperar un trabajo aun cuando IngestResult muera tras el commit. Leé [operación del equipo](../operacion-equipo.md) y [aislamiento de liquidaciones](../../docs/decisions/004-liquidacion.md).

## Entrega

- Agregá `src/cmd/dispatchranges`, adaptadores PostgreSQL y SQS, y migración de rangos. Prepará configuración para dos tareas ARM de 0,5 vCPU y 1 GiB en zonas diferentes. Consultá el índice de pendientes cada segundo. Recuperá [transiciones C1](../c1/README.md) en orden por mercado sin retener filas durante el drenaje. Reclamá solo trabajos activos. No requieras líder permanente.
- En una transacción corta reclamá trabajo con vencimiento y generación. Generá páginas por ID estable, sin OFFSET, con hasta 100 apuestas del mercado cerrado. Persistí límites disjuntos, identidad única, avance y marca de fin de enumeración de modo atómico. Una generación vencida no puede avanzar el cursor. Permití despachar mientras se enumeran otros rangos.
- Tras el commit enviá solo referencias de mercado, revisión y rango a SQS Standard. Si la respuesta se pierde, reenviá la misma identidad. Diferenciá enviado de liquidado. Recuperá rangos sin progreso, detené nuevas concesiones al apagar y respetá revisiones superadas. El rol del coordinador carece de permisos monetarios.
- Implementá el [cupo global](../control-writer.md) compartido por ambos coordinadores, con tasa, límite de trabajo en vuelo y reacción a señales vencidas. Priorizá [apuestas abiertas](../revisiones.md) incluso en rangos mixtos, sin asumir orden de SQS. Limitá referencias en vuelo y preservá pendientes en cada relevo.
- Publicá edad del pendiente más antiguo, latencia al primer rango, concesiones vencidas y ritmo de envío. Documentá el contrato que debe revalidar SettleRange.

## Aceptación

- [ ] Dos coordinadores sobre 500.000 apuestas con IDs dispersos generan 5.000 rangos lógicos de 100, sin omisiones ni intersecciones. Probá también mercados de 0, 1, 99, 100 y 101 apuestas.
- [ ] Interrumpí una copia tras reclamar, tras persistir y tras enviar antes de registrar el envío. La otra recupera el trabajo. Un coordinador cuya concesión venció no sobrescribe el progreso nuevo. Los mensajes físicos pueden repetirse.
- [ ] Con Kafka detenido y SQS temporalmente indisponible, los rangos quedan recuperables y las conexiones SQL se liberan. Una revisión nueva impide que un envío viejo reactive el trabajo anterior.
- [ ] Cambiá de versión durante la enumeración. Completá la cobertura de abiertas sin volver al inicio de los ajustes, sin perder pendientes ni duplicar concesiones vigentes.
- [ ] Al máximo, dos coordinadores no conceden juntos más de 10, 12 o 13 rangos por ventana de 100 ms según el [perfil validado](../tasas.md) ni más de 150 en vuelo. Verificá que el reinicio de una tarea no duplica el cupo y que una pausa no acumula créditos.

## Prueba

Ejecutá `node specs/operacion-equipo.cjs` para contrastar el presupuesto temporal. Corré dos procesos contra PostgreSQL y una cola de prueba con fallos inyectados. Compará el conjunto estable de IDs con la unión de rangos y contá duplicados por separado. Registrá tiempos medidos. El plazo de liquidación se verifica de extremo a extremo en la tarea 11.
