# Fallos restantes de cuenta, IA y asistente

Hallazgos de la auditoría de los flujos que quedaban sin revisar.

## Criterios

### Inventario

- [x] Al editar un producto se puede quitar la fecha de caducidad.
- [x] Guardar sin cantidad enseña el motivo junto al campo.

### Cuenta

- [x] Al entrar con otra cuenta de la misma casa sin recargar, el calendario y las secciones no conservan nada de la cuenta anterior.

### Proveedores de IA

- [x] Editar un proveedor guarda también el tipo, el tiempo de espera y los reintentos, incluido el valor 0.
- [x] «Probar» no da por buena la configuración guardada cuando en pantalla hay otra dirección, modelo o tiempo de espera: pide guardar o escribir la clave.
- [x] El error de una acción de la cola permanece hasta la siguiente acción.

### Asistente

- [x] Varias ediciones confirmadas a la vez sobre la misma lista o semana se aplican todas; un artículo o tarea cambiado por otra persona se sigue rechazando.
- [x] Una acción rechazada antes de escribir se puede corregir y confirmar; tras un resultado incierto sigue bloqueada si cambia.
- [x] Reintentar una edición de tarea que ya se aplicó termina bien.

### Hogar y comidas compartidas

- [x] Consumir una comida descuenta existencias aunque la despensa use kg o l y la receta g o ml; corregirla o anularla las devuelve en la unidad del producto. Si alguien cambia la unidad después, se sigue rechazando.
- [x] La revisión de compra calcula lo que falta entre g/kg y ml/l.
- [x] Una fila que el servidor no admite (cubierta, ambigua, sin despensa compartida) no se puede marcar.
- [x] Volver a aprobar repone lo borrado de la lista sin duplicar lo comprado ni dejar cantidades antiguas.
- [x] Pulsar «Compra» mientras se aprueba no bloquea la pantalla.
- [x] Confirmar una semana con comidas ya confirmadas explica que los turnos están ocupados.
- [x] Salir de Hogar con plano, automatización o ajustes de comidas sin guardar avisa; cambiar de subpestaña los conserva.
- [x] Reintentar la automatización no borra el horario sin guardar, y una ejecución en curso se puede actualizar.
- [x] Tras un conflicto, el plano ofrece cargar la versión actual; deshacer o descartar una planta deja las herramientas activas.

### Recetas

- [x] Salir del editor por cualquier camino con cambios sin guardar pregunta antes.
- [x] Cambiar de nivel con temporizadores o pasos marcados pregunta antes.

## Decisiones

- `AI-ACTION-ASSISTANT-EXTENSION-SPEC.md` ya fijaba que las filas ambiguas o sin despensa compartida no se añaden: se corrige la pantalla, no el servidor.
- «Unidad exacta» pasa a «unidad convertible» (g/kg, ml/l), la misma regla con la que ya se suman existencias.

## Evidencia

- Recorridos nuevos en `tests/e2e/remaining-flows.spec.ts` (salir de Hogar y del editor de recetas, cambio de nivel, doble «Atrás») y kg/g en `tests/e2e/household-meal-consumption.spec.ts`; escritorio y móvil, en verde.
- Proveedores de IA, ediciones del asistente, cambio de cuenta, compra y automatización se cubren con pruebas de servidor y cliente.
- Regresión E2E contra la app y una base temporal (compra, inventario, tickets, recetas, hogar, planificación e IA; escritorio y móvil): 412 pasan, 26 se omiten por la propia suite (solo aplican a un tamaño de pantalla o necesitan servicios externos), 0 fallan.
- Sin verificar: un proveedor de IA real.
