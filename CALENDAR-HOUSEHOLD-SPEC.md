# Calendario y hogar: guardar lo que se pide y no perder lo escrito

## Problema

La auditoría de calendario y hogar encontró acciones que dicen haber funcionado y no lo han hecho, y cambios de vista que tiran lo que se estaba escribiendo.

## Criterios de aceptación

### Eventos

- [x] Invitar a alguien que no es de la casa se rechaza **antes** de escribir: ni se crea el evento ni se pierden los invitados que ya había. Quien ya estaba invitado se puede conservar aunque haya dejado la casa.
- [x] Un evento se puede dejar de compartir con la casa, y volver a compartir, al editarlo. El diálogo se abre con el valor real.
- [x] Quitar la repetición a un evento no deja sus días antiguos pintados.
- [x] Pulsar un evento de otra persona enseña sus datos; «Salirme» solo aparece si estoy invitado.

### Comidas y planificación

- [x] Guardar una comida guarda lo que se ve en la pestaña elegida: al pasar de receta a plato propio, y al revés, no queda la receta anterior.
- [x] Pulsar dos veces «Añadir» crea una sola comida.
- [x] Abrir la planificación para una semana concreta abre esa semana aunque hubiera otra a medias.
- [x] Aplicar un plan dice cuántos huecos estaban ocupados; si no se ha guardado nada, el borrador se conserva.
- [x] Un hueco ocupado por una comida compartida en la que participo cuenta como ocupado.
- [x] Solo se ofrecen para replanificar las comidas que esa persona puede cambiar.

### Hogar

- [x] Cambiar de semana, de pestaña o actualizar las tareas con cambios sin guardar pide confirmación; cancelar los conserva.
- [x] El último administrador activo no puede irse dejando a otros miembros sin nadie que administre, y se le explica qué hacer.
- [x] Salir de un hogar refresca los demás hogares de la persona.
- [x] El campo de código acepta el enlace de invitación que la propia app copia.

## Fuera de alcance

- Los interruptores «Calendario compartido» y «Recetas compartidas» del hogar no cambian nada hoy: decidir qué deben hacer es de producto.

## Evidencia

- Cada criterio tiene prueba automática en servidor o cliente, escrita antes del arreglo.
- App real con base temporal, escritorio y móvil: 121 pruebas en verde y 1 omitida (`calendar*`, `household*`, `multi-household-switcher`, `weekly-plan-review`, `meal-replacement-household-isolation` y el recorrido nuevo `calendar-household-flows`).
- Capturas revisadas: detalles de un evento ajeno, aviso al último administrador y aviso de tareas sin guardar.
