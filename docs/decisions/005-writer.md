# 005 · Un writer y particiones para el histórico

**Decisión adoptada.** Usar RDS PostgreSQL Multi-AZ DB cluster con un writer, dos réplicas y RDS Proxy. Particionar el histórico por fecha. Un equipo de seis personas conserva así la transacción local que coordina wallet, apuesta, cuota y cierre.

| Opción | Beneficio | Qué queda pendiente |
|---|---|---|
| RDS Multi-AZ con un standby | Replicación síncrona. Es la opción inicial de referencia. | El standby no sirve lecturas. AWS indica [60 a 120 s típicos de failover](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZ.Failover.html). |
| [RDS Multi-AZ DB cluster](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/multi-az-db-clusters-concepts.html) | Tres zonas y confirmación de al menos una réplica. AWS indica [menos de 35 s típicos](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/multi-az-db-clusters-concepts-failover.html). | Validar latencia de commit, recuperación con lag, conexión al nuevo writer y continuidad de CDC. |
| Aurora PostgreSQL convencional | Volumen distribuido entre tres zonas y lectores que pueden tomar el rol primario. AWS describe [recuperación típica inferior a 60 s y a menudo inferior a 30 s](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Concepts.AuroraHighAvailability.html). | Sigue habiendo un writer. Dimensionar las réplicas candidatas y repetir las pruebas de commit, promoción y CDC. |
| Un writer por grupo de wallets | Aísla la carga y el impacto de una promoción individual. | Exige coordinar el corte de mercado, localizar apuestas, repartir revisiones, conciliar y mover wallets. La pérdida de zona puede afectar a varios grupos. |

**Límite.** El [perfil fijo](../../specs/tasas.md) proyecta 24.000 transacciones monetarias/s y 68,27 MB/s de WAL con CDC. Una promoción afecta todas las escrituras. En el [mes de ejemplo](../operations.md), 35 s de interrupción al pico consumen el 88,38 % del margen.

**Mantener RDS Proxy.** Los pools de cientos de réplicas pueden reconectarse juntos. La [prueba local](../../specs/fargate/README.md) reconectó al mismo servidor. Comparar ambas rutas en AWS con promoción, pérdida de zona y despliegue solapado. Medir préstamos, sesiones fijadas, recuperación de commits inciertos y p99 desde ALB. Los [advisory locks de transacción](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy-pinning.html) de C1 no fijan sesiones por sí solos.

**Cuándo cambiar.** Si dominan almacenamiento o recuperación, comparar Aurora con igual durabilidad. Para escrituras independientes que sigan saturando el primario tras optimizar índices y capacidad vertical, distribuir por wallet con un dueño por segmento y cierre coordinado. Una wallet muy activa sigue serializada. [Comparación y ensayos](../../specs/resiliencia.md).
