# 005 · Un writer y particiones para el histórico

**Decisión adoptada.** Usar RDS PostgreSQL Multi-AZ DB cluster con un writer, dos réplicas y RDS Proxy. Particionar el histórico por fecha. Un equipo de seis personas conserva así la transacción local que coordina wallet, apuesta, cuota y cierre.

| Opción | Beneficio | Qué queda pendiente |
|---|---|---|
| RDS Multi-AZ con un standby | Replicación síncrona. Es la opción inicial de referencia. | El standby no sirve lecturas. AWS indica [60 a 120 s típicos de failover](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZ.Failover.html). |
| [RDS Multi-AZ DB cluster](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/multi-az-db-clusters-concepts.html) | Tres zonas y confirmación de al menos una réplica. AWS indica [menos de 35 s típicos](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/multi-az-db-clusters-concepts-failover.html). | Validar latencia de commit, recuperación con lag, conexión al nuevo writer y continuidad de CDC. |
| Aurora PostgreSQL convencional | Volumen distribuido entre tres zonas y lectores que pueden tomar el rol primario. AWS describe [recuperación típica inferior a 60 s y a menudo inferior a 30 s](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Concepts.AuroraHighAvailability.html). | Sigue habiendo un writer. Dimensionar las réplicas candidatas y repetir las pruebas de commit, promoción y CDC. |
| Un writer por grupo de wallets | Aísla la carga y el impacto de una promoción individual. | Exige coordinar el corte de mercado, localizar apuestas, repartir revisiones, conciliar y mover wallets. La pérdida de zona puede afectar a varios grupos. |

**Evidencia.** Una prueba de 2,831 s en un único PostgreSQL local superó la tasa objetivo de las dos operaciones principales. El modelo proyecta 22.000 transacciones de negocio/s y unos 63 MB/s de WAL con CDC o 85 MB/s con polling y confirmaciones al día. La muestra no incluye la ruta de red, replicación, consumidores reales ni una base de varios TB. [Cálculos y límites](../../specs/dimensionamiento.md).

**Disponibilidad.** Aceptamos que una promoción pueda interrumpir todas las escrituras. En el [escenario mensual](../operations.md) una caída de 35 s en el pico consume el 95,63 % del presupuesto. Aurora conserva un writer y distribuir wallets complica el cierre de mercado. Medir interrupciones reales, commits supervivientes y recuperación del CDC. [Comparación y ensayos](../../specs/resiliencia.md).

**Criterio para cambiar.** Exigir el perfil mixto del brief y repetir con 30 % más de tasa como margen interno. Si falla por bloqueos, corregir la fila caliente. Si falla por almacenamiento o recuperación, repetir con Aurora y comparar igual durabilidad y carga. Si con índices mínimos, lotes y capacidad vertical razonable el primario sigue saturado por escrituras independientes, probar varios escritores.

Para distribuir, asignar segmentos virtuales estables por wallet. Mantener juntos diario, apuestas, idempotencia, proyección y outbox. El cierre debe bloquear nuevas aceptaciones en cada segmento y conciliar su avance antes de declarar completo el mercado. Una wallet muy activa sigue en una sola base. El [particionado local](https://www.postgresql.org/docs/16/ddl-partitioning.html) facilita la retención, pero comparte CPU y WAL.

Fuentes de AWS sobre [RDS Multi-AZ](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZSingleStandby.html), [writer de Aurora](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Overview.html) y [almacenamiento distribuido](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Overview.StorageReliability.html).

**Mantener RDS Proxy.** En Fargate los pools son acotados, pero hay cientos de réplicas. [La reconexión local](../../specs/fargate/README.md) no ejercita la promoción. Comparar ambas rutas en AWS al perder una zona y en despliegue superpuesto. Verificar sesiones fijadas, préstamos, conexiones al nuevo writer, decisiones inciertas y latencia desde ALB. Los [advisory locks de transacción de C1](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy-pinning.html) no fijan por sí solos una sesión. No descontar el proxy hasta que el acceso directo cumpla los mismos objetivos de recuperación y capacidad.
