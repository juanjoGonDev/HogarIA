# Fallos restantes de cuenta, IA y asistente

Hallazgos de la auditoría de los flujos que quedaban sin revisar.

## Criterios

### Inventario

- [ ] Al editar un producto se puede quitar la fecha de caducidad.
- [ ] Guardar sin cantidad enseña el motivo junto al campo.

### Cuenta

- [ ] Al entrar con otra cuenta de la misma casa sin recargar, el calendario y las secciones no conservan nada de la cuenta anterior.

### Proveedores de IA

- [ ] Editar un proveedor guarda también el tipo, el tiempo de espera y los reintentos, incluido el valor 0.
- [ ] «Probar» no da por buena la configuración guardada cuando en pantalla hay otra dirección, modelo o tiempo de espera: pide guardar o escribir la clave.
- [ ] El error de una acción de la cola permanece hasta la siguiente acción.

### Asistente

- [ ] Varias ediciones confirmadas a la vez sobre la misma lista o semana se aplican todas; un artículo o tarea cambiado por otra persona se sigue rechazando.
- [ ] Una acción rechazada antes de escribir se puede corregir y confirmar; tras un resultado incierto sigue bloqueada si cambia.
- [ ] Reintentar una edición de tarea que ya se aplicó termina bien.

## Evidencia
