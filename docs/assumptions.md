# Supuestos de wallet y liquidación

| Hueco o conflicto | Supuesto de trabajo | Pregunta para Draftea |
|---|---|---|
| Cuota y p99 < 400 ms | Cuota garantizada hasta vencer. Si vence antes de decidir, pedir nueva conformidad sin debitar. | ¿Qué instante rige? ¿Una suspensión revoca la garantía? |
| Cierre o relevo | Hay exposición entre aviso y commit de la intención. Sin cota temporal ni financiera garantizada. | ¿Qué instante rige? ¿Qué demora e importe se toleran por mercado y moneda? |
| Reintentos tardíos | UUIDv7 estable por acción. Primer uso hasta 5 min, consulta de decisión hasta 7 días desde la clave. Después solo historial. | ¿Qué desfase de reloj y plazo de reintento requieren los clientes? |
| Pagos y reintentos | Referencias estables. Mantener reserva ante dudas. Reenviar solo con idempotencia externa vigente. | ¿Cuánto dura la garantía? ¿Qué prueba el estado final? |
| Orden y duplicados | Resultado completo y versionado. Una contradicción vigente pausa pagos de esa revisión. | ¿Hay consulta oficial y señal irrevocable por mercado? |
| Correcciones | Hasta 24 h desde la primera liquidación completa del mercado. Cuenta la recepción duradera. El plazo no se renueva. | ¿Rige la emisión o la recepción? ¿Quién autoriza excepciones? |
| Premio retirado | Retiro inmediato. Recuperar hasta el disponible y separar el faltante por apuesta y moneda. | ¿Quién absorbe el faltante? ¿Se compensa si falla el retiro? |
| Frescura del saldo | La sesión muestra el saldo confirmado al apostar y nunca retrocede de versión. Entre dispositivos asumimos consistencia eventual. | ¿Qué antigüedad máxima se admite en otro dispositivo? |
| País y moneda | MXN hoy, segundo libro antes de 12 meses. Una wallet por usuario y libro. Sin conversión. Infraestructura compartida. | ¿Se exige aislar operadores o datos? |
| Dinero | Apuesta simple y cuota decimal bruta. En MXN redondeamos una vez al centavo más cercano, mitades hacia arriba. | ¿Qué escala, redondeo y límites aplican en el segundo país? |
| Plazos y carga | Un solo cierre máximo de 500.000 a la vez. Primeras liquidaciones desde el primer resultado válido. Medir ajustes aparte. | ¿Rige publicación o ingreso? ¿Exigen la última versión en esos plazos? ¿Cuántos cierres coinciden? |
| Disponibilidad | 99,95 % mensual UTC sobre intentos elegibles en vivo, incluidos fallos externos. Desglosar por partido. | ¿Qué calendario y plazo de respuesta rigen? |
| Auditoría | Cinco años calendario desde cada registro, incluidos antecedentes de ajustes. | ¿Desde cuándo rige la retención por país? ¿Se exige WORM desde el commit? |
