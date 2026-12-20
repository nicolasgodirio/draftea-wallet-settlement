# 001 · Monolito modular Go en ECS Fargate

**Decisión.** Una imagen y un binario con nueve perfiles de servicio independientes y dos perfiles programados. Un solo esquema de despliegue parametrizado para seis ingenieros. Cada proceso arranca un perfil, con rol de tarea, usuario SQL, secretos, pools y escalado propios. Ver [límites](../architecture.md) y [capacidad](../../specs/costos.md).

| Alternativa | Qué aporta | Por qué la descartamos |
|---|---|---|
| Un proceso para toda la aplicación | Menos despliegues | Un aluvión de GET podría retrasar cierres. Unificar permisos de reserva, envío y confirmación de pagos amplía el impacto de un fallo. |
| Lambda para dinero y Fargate para lectura y coordinación | Escalado por función y concurrencia reservada | Ya operamos Fargate. Mantener dos runtimes, adaptadores y mecanismos de escalado complica guardias, pruebas y control de conexiones. |
| Migrar solo PlaceBet | Menor estimación de cómputo en la comparación original | Conserva ambas plataformas. Preferimos una sola aun pagando la diferencia. |
| Ejecutables por operación | Dependencias mínimas por binario | Con una sola imagen se promueve el mismo artefacto por perfil. Un cambio compartido exige pruebas de todos los perfiles y despliegue escalonado. |

Aislamos aceptación, consulta, control de mercado, liquidación y proyección por presión de recursos. Otros cuatro perfiles separan las facultades de pagos. Markets asume la recuperación de C1 con un cupo reservado. Las credenciales de ingreso de precios y resultados deben poder coexistir. Si no, separar ese perfil. La [identidad de tarea](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-iam-roles.html) es el límite de permisos.

La [prueba local](../../specs/fargate/README.md) distingue capacidad por proceso de capacidad global. Preparar el pico antes del partido, reservar liquidación todo el mes y medir arranque, pérdida de zona, cuotas, failover y sobrecarga durante despliegues en AWS. El objetivo de latencia sigue sujeto a esa prueba.
