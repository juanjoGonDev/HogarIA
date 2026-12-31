# Borrar una receta

La API ya permitía borrar recetas propias, pero la app no tenía botón. Además, si la receta estaba en una comida del
calendario, la base de datos rechazaba el borrado y la persona recibía un error interno.

## Conducta

- El botón está en la ficha, junto a «Editar receta». Solo aparece en recetas propias y con el permiso
  `recipes.delete`; sin hogar no hay restricción. No aparece mientras se cocina.
- Siempre pide confirmación y avisa de que no se puede deshacer.
- Las comidas del calendario que la usaban se quedan en su día con el nombre de la receta. Dejan de enlazar a ella, así
  que sus ingredientes ya no cuentan para la compra sugerida.
- Si otra persona la tiene guardada o en su calendario personal, no se borra y se explica el motivo.
- Las comidas compartidas del hogar guardan su propia copia de la receta: no impiden el borrado ni pierden contenido.

## Criterios

- [x] Borrar una receta planificada conserva la comida con su nombre.
- [x] Una receta en el calendario personal de otra persona no se borra ni cambia nada.
- [x] El botón solo se ve cuando se puede usar, y cancelar no borra.
- [x] Al borrar se vuelve a la lista, que ya no la muestra y descuenta el total.
- [x] Cada fallo se explica en el idioma de la persona y deja la ficha abierta.
- [x] Funciona en PC y móvil, sin desbordar a 320 px.
