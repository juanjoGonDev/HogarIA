# Gráfica de precios con todas las tiendas

La ficha de un artículo solo buscaba precios guardados con su nombre exacto. Cada tienda imprime otro nombre, así que la
gráfica enseñaba una tienda aunque el producto se comprara en tres. Además era un dibujo fijo que en móvil se encogía a la mitad.

## Conducta

- La historia incluye todos los nombres vinculados al producto. Si se conoce el formato, el precio va por kilo, litro o unidad.
- Un producto sin vincular sigue usando solo su nombre. No se mezclan hogares.
- Una línea por tienda, escalonada: un precio vale hasta la compra siguiente.
- Solo comparten eje los precios medidos igual. Si hay varias medidas, se elige una.
- Al pasar el ratón, tocar o usar las flechas, se ve lo que costaba en cada tienda en esa fecha.
- Bajo la gráfica, cada tienda enseña último precio, cambio, media y compras. Pulsarla la oculta o la muestra.
- El periodo (3 meses, 1 año, todo) aparece solo si hay historia suficiente.
- El historial indica el nombre impreso cuando no es el del artículo.

## Criterios

- [x] Un producto con tres nombres en tres tiendas enseña tres líneas.
- [x] Un nombre ajeno al producto no aparece.
- [x] Texto legible y sin desbordar a 320 y 393 px; claro y oscuro.
- [x] Teclado, ratón y dedo leen los precios.
