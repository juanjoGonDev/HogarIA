# Una sola forma de meter productos en el inventario

## Problema

Un producto puede entrar por un ticket, una lista de la compra, el alta manual, el gestor, el catálogo o al unirse a
una casa. Cada camino tenía sus reglas y el resultado cambiaba:

- Ticket y compra sumaban cantidades sin mirar la unidad: 500 g + 1 kg quedaba en 501 g.
- «ud» y «unidad» eran unidades distintas, y las recetas no encontraban ni descontaban ese stock.
- El alta manual duplicaba productos que los demás caminos juntaban.
- La compra mandaba siempre los productos nuevos a «Otros».
- «Plátano» y «Platano» podían acabar en dos fichas.

## Decisiones

- `utils/pantry-stock.ts` es la única puerta para añadir stock, y `utils/pantry-unit.ts` la única regla de unidades.
- Mismo producto y unidad compatible: se suma, convirtiendo g/kg y ml/l a la unidad de la ficha.
- Unidades que no se pueden convertir (500 g y 1 unidad): dos fichas. No se inventa una suma.
- Una ficha agotada se reutiliza con la unidad de lo que entra.
- Si quien añade indica una caducidad o ubicación distinta de la que ya hay, es otra ficha.
- Sin categoría elegida: la del catálogo, Panadería si es pan y, si no, «Otros».
- El inventario admite envases («lata», «botella») por todos los caminos.
- Al arrancar se unifican las unidades ya guardadas. Las sumas erróneas antiguas no se pueden deshacer.

## Fuera de alcance

- Terminar dos veces la misma lista suma el stock dos veces. Se aborda aparte.
- Unificar los tres formularios de edición en uno.

## Criterios

- [x] Ticket, compra, alta manual y gestor dejan la misma ficha: misma unidad y cantidad.
- [x] La categoría elegida al revisar el ticket se respeta; si nadie la elige, la decide el producto.
- [x] 500 g + 1 kg son 1500 g; 500 g + 1 unidad son dos fichas.
- [x] Los acentos y mayúsculas no duplican productos.
- [x] Una ficha agotada toma la unidad de la compra.
- [x] Unirse a una casa suma con las mismas reglas.
- [x] No se toca el producto privado de otra persona ni el de otra casa.
- [x] Las unidades antiguas se unifican una vez, sin perder envases.
- [x] Los tres formularios ofrecen las mismas unidades y guardan un producto con envase.

## Evidencia

- `server/src/routes/pantry-stock-flow.spec.ts`: los mismos casos por ticket, compra, alta manual y gestor, y todas
  las combinaciones entre ellos. Suite del servidor: 2390 correctas, 1 omitida.
- Cliente: 1969 correctas. `check-ui` y tipos de E2E sin incidencias.
- Playwright con base de datos temporal, escritorio y móvil (`pantry`, `receipt`, `shopping`): 297 correctas,
  21 omitidas.
