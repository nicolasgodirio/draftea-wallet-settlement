# 10 · Habilitación de un segundo libro

Depende de 08, 09

## Objetivo

Ejercitá la extensión a [otro país y moneda](../segundo-pais.md) sin cambiar las reglas del primer libro. Usá MX/MXN y los libros sintéticos de la especificación. Evitá asumir un destino comercial real.

## Entrega

- Agregá fixtures, validación de configuración, ruta de comercio y activación por libro. Reutilizá las claves compuestas y reglas versionadas de 01. Si una instalación previa requiere migración, expandí y validá antes de retirar restricciones antiguas.
- Recorré aceptación, depósito, retiro, liquidación, corrección, lectura, eventos y reconstrucción con el mismo usuario en dos libros. Conservá el libro de origen aunque el cliente cambie de país. Documentá cómo deshabilitar nuevas operaciones sin abandonar pendientes.

## Aceptación

- [ ] Una apuesta de 101 unidades menores a cuota 1,50 retorna 152 con mitades hacia arriba. Cambiar la regla después de aceptar no altera la liquidación ni su corrección.
- [ ] Dos libros con la misma moneda no pueden cruzar cuentas. Un faltante en un libro no consume el disponible del otro. Reutilizar la intención para otra wallet del mismo usuario da conflicto.
- [ ] Al deshabilitar el nuevo libro se reconcilian sus pendientes. Los saldos, identidades de evento y secuencias históricos de MX permanecen intactos.

## Prueba

Usá [las restricciones SQL de referencia](../segundo-pais.sql) en una base de ensayo. Añadí pruebas de extremo a extremo sobre el esquema real. Adjuntá conciliación por libro antes y después de activar y desactivar la configuración.
