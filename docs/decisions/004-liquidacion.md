# 004 · Liquidación por rangos y revisiones concurrentes

**Decisión.** Liquidar desde el primer resultado válido. Dos coordinadores Fargate distribuyen rangos por SQS Standard. Lambda confirma una apuesta por transacción. Esperar una señal irrevocable solo sería viable con una garantía del proveedor compatible con el plazo. Terminar de pagar una revisión superada aumentaría la exposición a retiros.

| Opción | Beneficio | Riesgo |
|---|---|---|
| Una transacción por mercado | Visibilidad simultánea | Hasta 500.000 apuestas bloqueadas y rollback masivo. |
| Un mensaje por apuesta | Reintento directo | Producir 500.000 mensajes consume parte del primer minuto. |
| Rangos de 100 apuestas | 5.000 referencias y recuperación parcial | Hay que conciliar cobertura y pendientes. |

**Coordinación.** Tras [persistir la intención y drenar](003-concurrencia.md), fijar el conjunto de apuestas y confirmar revisión y trabajo juntos. Cada segundo los coordinadores reclaman pendientes con concesiones recuperables. Persisten límites por ID antes de enviar. Repetir envíos ambiguos con el mismo rango. La liquidación sobrevive a la caída del ingreso tras el commit y al atraso de CDC.

**Correcciones.** Una revisión completa superior invalida trabajos anteriores. Priorizar abiertas y aplicar después las diferencias contra la última revisión de cada apuesta. Conservar todo resultado. Contenidos distintos de la misma versión vigente ponen el mercado en disputa hasta una resolución oficial. Admitir correcciones ordinarias hasta 24 h inclusive desde la primera conciliación de cobertura inicial completa. Cuenta la recepción duradera. El plazo se fija una vez. [Excepciones](../../specs/auditoria.md#4-excepciones-al-plazo-de-corrección).

**Recuperación.** Tomar wallet, advisory compartido y apuesta. Diferir si hay transición. Revalidar revisión, disputa y generación. Omitir duplicados y trabajos superados. Ante wallet ocupada persistir el pendiente y reintentar por antigüedad con espera acotada. Confirmar el rango solo tras guardar efectos o pendientes. Si el worker muere, repetir. La unicidad por apuesta y revisión evita el doble pago. [Carreras y métricas](../../specs/revisiones.md).

**Capacidad.** A 10.000/s hay 12,5 s de demora equivalente para alcanzar 475.000 primeras liquidaciones en 60 s. Elegimos [12 a 15 lectores provisionados](../../specs/operacion-equipo.md#despacho-de-liquidaciones) para reducir el riesgo de arranque. Proteger PlaceBet con límites de conexiones y despacho. Si el ritmo seguro resulta insuficiente, alertar y conservar pendientes.

**Cuándo revisar.** Comparar ambos modos con [cola inactiva](../../specs/latencia.md). Si dominan los commits, ensayar microlotes por wallet. Evaluar distribución por wallet si persiste la saturación del writer.
