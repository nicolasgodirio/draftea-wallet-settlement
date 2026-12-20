# 007 · Ver el saldo al apostar

**Decisión adoptada.** La respuesta de una apuesta aceptada incluye el saldo confirmado y la secuencia de la wallet. La sesión muestra esa versión de inmediato y desde entonces acepta únicamente esa versión o una posterior. GetBalance en Fargate lee del primario del shard en Redis. Una réplica en otra zona permite la promoción. El proyector recibe saldos completos por CDC. PostgreSQL sigue autorizando cada gasto.

| Alternativa | Beneficio | Riesgo |
|---|---|---|
| Redis actualizado solo por CDC, sin versión mínima | GET simple | Durante el retraso del evento puede reaparecer el saldo anterior. |
| Actualizar Redis en PlaceBet tras el commit | Reduce la ventana de desfase para otros clientes. | Agrega una dependencia al p99 y puede fallar después de confirmar la apuesta. Aún requiere control de versión. |
| Saldo en la respuesta y versión mínima en GET | Resultado inmediato sin lectura adicional. Tolera respuestas tardías y CDC demorado. | El cliente conserva la versión. Los fallos de caché requieren respaldo acotado. |
| Consultar siempre el primario | Cada consulta nueva observa el estado confirmado al tomar su snapshot. | Traslada hasta 240.000 consultas/s estimadas al escritor durante la ráfaga. |

**Alcance.** La garantía de leer las propias escrituras vale desde que se recibe la respuesta confirmada, por usuario, wallet y moneda. El cliente compara también las respuestas de GET que ya estaban en vuelo. Entre dispositivos aceptamos consistencia eventual. Cada sesión verá el cambio en una consulta posterior al avance de la proyección. Prescindimos de WebSockets porque el requisito se satisface con la respuesta de escritura y las consultas versionadas.

**Durante una promoción**, aislar los slots afectados y conservar el mínimo aunque la réplica haya perdido cambios. Acotar consultas al writer y responder 503 al agotar capacidad. Recuperar eventos ya confirmados por el proyector y reparar por versión. [Dimensionamiento y recuperación](../../specs/redis-capacidad.md).

**Cuándo revisar.** Medir aciertos que satisfacen la versión, lecturas al primario por desfase, antigüedad del evento, respuestas descartadas y p99 de aceptación. Si el desfase genera demasiados accesos al writer, probar una actualización oportunista de Redis después del commit, acotada en tiempo y con la misma comparación atómica. El resultado de la apuesta nunca depende de esa actualización.

[Contrato y escenarios de prueba](../../specs/lecturas-saldo.md)

**Respaldo.** Agrupar 6 ms por wallet, libro y moneda autorizados en cada tarea antes de obtener conexión. Revalidar cada mínimo. Limitar con ventana móvil a seis inicios/s y dos por 100 ms por tarea habilitada. En el [ensayo](../../specs/fargate/README.md) los rechazos cayeron de 40 a 0 en ráfagas de la misma clave y de 22 a 8 en ausencias dispersas. Aceptamos mayor latencia ante fallos de caché. Revisar si no se agrupan lecturas o se degrada el writer.
