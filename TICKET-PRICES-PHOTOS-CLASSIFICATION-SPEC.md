# Precio por unidad, varias fotos por ticket y clasificación de productos

## Problema

- Un artículo escaneado no enseña su precio aunque esté guardado. El servidor guarda la clave `magra jamon` y el
  navegador pregunta por `magra de jamon`. Afecta a nombres con «de», «del», «la», signos o unidades.
- El precio guardado no conserva la unidad, así que no se puede decir «€/kg».
- Elegir o hacer una foto la sube al instante. Un ticket largo no cabe en una.
- Un producto solo admite una categoría y no se puede indicar en qué comida se usa.
- La planificación de comidas recibe el inventario sin categoría: un producto que no es comida parece un
  ingrediente más.

## Decisiones

- Una sola regla para la clave de producto, idéntica en servidor y navegador, con una prueba que las compara.
- El servidor calcula el precio por unidad. Gramos se expresan por kilo y mililitros por litro. La IA no calcula nada.
- Los precios anteriores recuperan su unidad desde las líneas de su ticket al arrancar. No se inventan precios
  para artículos que nunca han estado en un ticket, ni vuelven los que alguien borró.
- Las fotos se reúnen antes de enviar: se añaden, se quitan y se envían con un botón. Hasta 6 archivos de 10 MB.
- La categoría principal se mantiene (color y agrupación). Se añaden categorías adicionales y momentos del día,
  ambos opcionales. Se usan los momentos que ya existen: desayuno, almuerzo, merienda y cena.
- Filtrar por una categoría incluye los productos que la tienen como adicional.
- El punto de la gráfica usa un globo propio en lugar del `title` del navegador, que tarda y no existe en móvil.
- La planificación recibe categorías y momentos, y la orden de ignorar lo que no es comida.

## Criterios de aceptación

- [x] «MAGRA DE JAMON» enseña su precio, por kilo, y también los artículos guardados antes del cambio.
- [x] 0,24 kg por 2,14 € son 8,92 €/kg; 500 g por 1,20 € son 2,40 €/kg. Kilos y unidades no se mezclan.
- [x] Reiniciar no duplica precios ni recupera los borrados.
- [x] Un ticket admite varias fotos y todas llegan a la IA en orden; reintentar las usa todas.
- [x] Nada se sube hasta pulsar el botón; se puede quitar una foto; si falla, las fotos no se pierden.
- [x] Un archivo no válido rechaza el envío entero y no crea ticket.
- [x] Un producto guarda varias categorías y momentos, se filtran, y se pueden dejar vacíos.
- [x] No se puede borrar una categoría que algún producto usa como adicional.
- [x] El punto de la gráfica abre un globo al instante con ratón, dedo o teclado, sin salirse a 320 px.
- [x] Validado en móvil y escritorio, con teclado.

## Evidencia

- Servidor: suite completa, 2437 pruebas pasan y 1 omitida. La única que falló era un nombre de campo mal escrito
  en la prueba nueva; corregida y repetida junto a las de categorías y planificación (54 pasan).
- Navegador: 2034 pruebas pasan, con los umbrales de cobertura del proyecto. Lint, tipos y `check-ui` sin errores.
- E2E reales con base temporal: tickets, ficha de artículo, inventario, márgenes y rutas en escritorio y móvil; las
  pruebas nuevas pasan además en WebKit móvil.
- `product-key-mirror.spec.ts` falla si la clave del navegador y la del servidor vuelven a separarse.
- `database.spec.ts` comprueba el arranque sobre datos antiguos: recupera la unidad y no crea precios.

## Límites

- El precio por kilo se calcula con el importe ya redondeado del ticket: puede variar uno o dos céntimos del impreso.
- Los artículos que nunca estuvieron en un ticket siguen sin precio.
- La lectura de varias fotos se probó con un proveedor simulado. El reintento lee los archivos guardados en el
  ticket, los mismos que el primer intento, sin una prueba específica.
