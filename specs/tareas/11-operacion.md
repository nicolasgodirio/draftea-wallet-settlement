# 11 · Integración, carga y recuperación operativa

Depende de 08, 09

## Objetivo

Entregá infraestructura declarativa, automatización de pruebas, tableros y procedimientos de guardia para la híbrida. Leé [operaciones](../../docs/operations.md), [capacidad del writer](../../docs/decisions/005-writer.md), [carga mixta](../latencia.md), [guardia](../operacion-equipo.md) y [escala](../escala.md). Prepará el plan sin crear recursos externos.

## Entrega

- En `infra/` y el pipeline del repositorio, agregá plantillas comunes Lambda y ECS, roles separados, configuración de datos privados, métricas, alarmas y escalado programado. GetBalance y DispatchRanges son servicios independientes. El segundo mantiene dos tareas en zonas distintas. Precalentá PlaceBet y SettleRange. Configurá un mapeo SQS Standard con 12 a 15 lectores, lote de una referencia y ventana cero, sin MaximumConcurrency. Limitá SettleRange a 150 invocaciones. Prepará el modo estándar como control.
- Creá en `tests/load/` un generador reproducible de tasa abierta, semilla fija, controles de tráfico ofrecido y exportación de histogramas. Incluí una escala reducida local. Detallar preparación, despliegue compatible, canario de 1 % y 10 %, reversión y conciliación posterior.
- Prepará los [ensayos de fallos](../resiliencia.md), incluido el caso de cola inicialmente inactiva y pérdida de un coordinador. Entregá los comandos para un entorno aislado autorizado. Diferenciá una caída total de la región de los fallos Multi-AZ cubiertos.

## Aceptación

- [ ] Repetí la [comparación C1](../c1/README.md) y verificá la recuperación de una pausa durable.
- [ ] El escenario sostiene 4.000 apuestas/s y 80.000 GET/s, sube 60 s a 12.000 y 240.000 y cierra otro mercado de 500.000. Medí p99 servidor de PlaceBet inferior a 400 ms, 475.000 primeras liquidaciones en 60 s y todas en 300 s desde el primer resultado válido. Invalidá la corrida si el generador se queda corto.
- [ ] Repetí con los [tres perfiles de despacho](../tasas.md), manteniendo constante la aceptación. Compará ambos modos de lectura desde cola inactiva con igual presupuesto SQL y 150 entornos listos. Entregá las tres [métricas de cobertura](../revisiones.md) tras una corrección y una disputa, sin reiniciar el reloj.
- [ ] Contra el [control sin liquidación](../control-writer.md) informá variación del p99, sesiones medias y máximas por carga, espera de conexión, tasa útil, tiempo de reacción y drenaje. Probá señales obsoletas y verificá los dos plazos incluso si hubo que frenar el despacho.
- [ ] Reportá resultados individuales de tres corridas por escenario, intentos perdidos y presupuesto mensual en vivo de 99,95 %. Un benchmark corto no acredita un mes. Conciliá diario, outbox, pagos y pendientes sin efectos duplicados.
- [ ] Medí 44.000, 48.000 y 50.000 eventos/s según el perfil, con un 30 % adicional como meta interna de recuperación de CDC. Ante pausa de CDC, failover y pérdida de Redis, registrá WAL retenido, huecos, atraso y cupo de respaldo. Mostrá el primer recurso saturado a 2×, 4×, 6×, 8× y 10×, sin prometer capacidad extra.
- [ ] Otra pareja puede seguir la guía de recuperación. Conciliá el presupuesto con las [hipótesis de costos](../costos-hibrida.md) y con los nueve shards previstos. Diferenciá costos opcionales de los adoptados.

## Prueba

Ejecutá los modelos locales con `node specs/prompt.cjs --modelos`, validá las plantillas sin aplicar cambios y probá el generador a escala reducida. Entregá una matriz de resultados y pendientes. Si AWS no está disponible, marcá los criterios de carga real como «sin ejecutar».
