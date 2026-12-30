# Mismo resultado desde cualquier pantalla

La misma acción da el mismo resultado venga de donde venga, y cada pantalla enseña los datos del hogar y la cuenta en curso.

## Criterios

- [x] Al cambiar de hogar o de cuenta, inventario, recetas y tickets se vacían y se vuelven a cargar: nunca se ven los datos anteriores.
- [x] Añadir un producto a mano sin elegir ubicación suma a la ficha que ya existe, como un ticket o la compra. Elegir otra ubicación sigue creando otra ficha.
- [x] La lista sugerida descuenta kg/g y ml/l, no cuenta las comidas ya consumidas y no repite un producto que ya está pendiente en la lista.
- [x] Pegar varias líneas entiende las cantidades y unidades igual que añadir una, y el aviso dice cuántas se han añadido.
- [x] Añadir un producto ya marcado como comprado crea una línea pendiente en lugar de aumentar la comprada.
- [x] La misma tienda no se duplica por mayúsculas, tildes, espacios ni puntuación. Otra dirección sigue siendo otra tienda.
- [x] Borrar un ticket confirmado avisa de que el inventario y los precios se conservan.
- [x] Las secciones de la compra no salen repetidas cuando el hogar tiene varios miembros.

## Fuera de alcance

- La lista sugerida sigue incluyendo comidas personales; la vista de compra del plan, solo las compartidas confirmadas (decisión previa).
- Las fichas de detalle abiertas al cambiar de hogar no se cierran solas.

## Evidencia

- Recorridos en `tests/e2e/single-result.spec.ts`: cambio de hogar con el inventario abierto, alta sin ubicación y pegado de varias líneas.
- Lista sugerida, líneas ya compradas, tiendas, secciones, tickets y recetas se cubren con pruebas de servidor y cliente.
- Regresión E2E previa de compra, inventario, tickets, recetas, hogar, planificación e IA: 412 pasan, 26 omitidas por la propia suite, 0 fallan.
- Primera pasada de los dos últimos bloques: 161 pasan y 7 fallan. Causas: un botón de 40 px en móvil (corregido), dos supuestos erróneos de las pruebas (corregidos) y un arranque de página en móvil que no volvió a ocurrir.
- Repetición, tres veces cada recorrido en escritorio y móvil: 102 pasan, 12 omitidas, 0 fallan.
- Capturas sintéticas revisadas en móvil, fuera de Git.
