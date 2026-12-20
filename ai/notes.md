# Cómo trabajé con IA

Usé Codex para contrastar alternativas, escribir pruebas y revisar la entrega. La [conversación](transcripts/README.md) conserva también las propuestas que descarté.

**Simplifiqué el despliegue.** Al principio defendí Lambda frente al monolito propuesto por la IA. Cuando mover las lecturas a Fargate nos dejó dos plataformas y doce ejecutables para seis personas, revisé mi elección. Preferí una imagen con perfiles aislados aunque migrar solo PlaceBet costara menos. Quité SQS después de comprobar que una caída tras 37 pagos permitía recuperar el rango y reconocer las 37 repeticiones.

**Cuestioné el cierre.** El bloqueo compartido daba consistencia a cada apuesta, pero permitía seguir admitiendo operaciones mientras esperaba una disputa. En una prueba inicial, 59.989 de 60.064 liquidaciones empezaron después del aviso. Elegí [C1](../specs/c1/README.md) por su pausa durable. Comparamos dos estrategias bajo carga y verificamos 18 interrupciones. Acepté explícitamente la exposición anterior al primer commit.

**Pregunté qué pasaba después de archivar.** La deduplicación de siete días dejaba abierto un segundo débito tardío. Acotamos a cinco minutos el primer uso de la intención. Al separar la partición y [repetir cien veces al día 40](../specs/reintento-tardio.sql), quedó una sola reserva.

**Pedí repetir las mediciones.** Una corrida con 30 conexiones tuvo cero errores de aceptación y otra perdió 438 intentos. El regulador propuesto tampoco fue estable. Conservé un cupo fijo y descarté presentar la mejor corrida como capacidad garantizada. En los [ensayos por wallet](../specs/fargate/README.md), limitar la espera antes del pool permitió confirmar 3.200 de 3.200 intentos de otros usuarios, frente a 451 sin límite. La agrupación de lecturas durante 6 ms redujo los rechazos de ráfagas repetidas de 40 a cero. En ausencias dispersas hubo ocho rechazos.

**Qué sigue abierto.** La prueba de PostgreSQL mide efectos, WAL y contención local. No acredita el p99 desde el balanceador, la disponibilidad mensual ni la capacidad de Debezium. Esos límites condicionan el [plan de validación](../specs/latencia.md).
