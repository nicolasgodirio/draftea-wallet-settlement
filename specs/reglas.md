# Reglas comunes para los agentes

Usá un solo punto de entrada `src/cmd/wallet` y una imagen por versión. Elegí un perfil de Fargate por tarea con sus propios permisos, pools, escalado y cierre ordenado. No arranques clientes de otros perfiles. Conservá los dos commits y el orden de locks de C1.

Trabajá desde la raíz del repositorio del challenge. Leé [supuestos](../docs/assumptions.md), [arquitectura](../docs/architecture.md), [datos y eventos](../docs/data-and-events.md) y las referencias de tu tarea. Los ADR explican las decisiones. Las especificaciones de detalle contienen también alternativas y experimentos. Aplicá la variante elegida. Si dos fuentes discrepan sobre dinero, permisos o contrato, describí la contradicción y el efecto concreto y dejá bloqueada únicamente la parte que no puedas resolver.

## Antes de cambiar código

- Inspeccioná el estado actual y los contratos de las dependencias. Indicá qué piezas existen, cuáles faltan y cómo vas a verificar el resultado. Si falta un prerrequisito, identificá la tarea que lo produce. Evitá dar por implementado lo que solo figura en un documento.
- Limitá el cambio a los archivos de la tarea y sus pruebas. Coordiná migraciones y contratos compartidos. Conservá cambios ajenos. No publiques, despliegues ni ejecutes operaciones contra cuentas, proveedores o bases reales.
- Trabajá con datos sintéticos y recursos de ensayo aislados. No imprimás secretos, cadenas de conexión, tokens ni información personal. Si necesitás un servicio ausente, dejá el comando de prueba y el resultado pendiente, sin simular que pasó.

## Invariantes que tenés que preservar

1. Usá Go en el módulo de `src/`. PostgreSQL tiene un único writer. Implementá roles de mínimo privilegio, autenticación del origen y autorización por wallet y libro, también al repetir respuestas. Aplicá [seguridad e idempotencia](seguridad-e-idempotencia.md). El cliente carece de autoridad para fijar saldo, resultado, país o identidad del actor.
2. Importes enteros en unidades menores, aritmética exacta y redondeo una vez con la regla original. Conservá débitos y créditos iguales por libro, disponible y reservas no negativos. Registrá faltantes por apuesta. Nunca modifiques el diario histórico.
3. Una función SQL por operación monetaria. Decisión, saldo, reserva, diario, secuencia y outbox se confirman juntos cuando corresponden. Bloqueá en el orden del ADR. Separá rechazos de negocio de fallas técnicas. Ninguna llamada remota dentro de la transacción. Redis jamás autoriza fondos.
4. Preservá la identidad económica ante timeout, entrega duplicada, reinicio, archivo y corrección. No generes una clave nueva automáticamente. Confirmá mensajes solo después del efecto duradero o de registrar el pendiente recuperable. Secuencia por entidad y eventos con ID estable. Nunca prometas orden global.
5. Separá código propuesto de los ensayos existentes. `src/proof.sql` y los modelos en `specs/` simplifican el producto. Evitá instalarlos como migraciones o reemplazar pruebas de integración por esos modelos. Registro, KYC, frontend, proveedores reales y lógica de consumidores externos quedan fuera.

## Evidencia de cierre

Para código Go ejecutá desde `src/` las pruebas específicas y, con PostgreSQL de ensayo configurado en `WALLET_TEST_DSN`, `go test -count=1 ./...`, `go vet ./...` y `go build ./...`. Probá las carreras con sesiones reales y barreras de sincronización. Las migraciones deben convivir con la versión anterior, incluir prueba de actualización y una salida segura que conserve los asientos. Registrá pasos para reproducir fallos y recuperar el servicio.

Entregá un resumen con alcance y archivos, una fila por criterio con prueba, comando, resultado y evidencia, más riesgos pendientes y reversión. Usá los estados «verificado», «falló» y «sin ejecutar». Distinguí modelo local, integración y medición en AWS. Indicá qué falta antes de desplegar. Un criterio pendiente no se informa como cumplido.
