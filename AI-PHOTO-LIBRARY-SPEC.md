# Fotos generadas con IA y reutilizables

## Objetivo

Que productos, platos y pasos de receta tengan una foto realista sin buscarla a mano. La IA genera la foto, otra petición independiente la revisa, y una misma foto sirve para todo lo que muestre lo mismo: «batir huevos» vale para cualquier receta que bata huevos.

## Decisiones

- **Sustituye una decisión anterior.** `HOGARIA-MEMBERS-RECIPE-IMPROVEMENTS-SPEC.md` pedía que la generación fuera siempre una acción explícita. El propietario pide ahora que se use sola cuando la IA pueda hacerlo. Lo demás sigue vigente: raster validado y guardado en local, sin descargar URLs del proveedor y sin enviar datos del hogar.
- **Solo con capacidad anunciada.** Se genera si el modelo configurado anuncia `image` en `modalities.output` de `/v1/models`. Un proveedor que no lo anuncia nunca recibe estas peticiones, así que no hay costes inesperados.
- **Biblioteca por concepto.** Cada foto se guarda con una clave genérica (`product`, `dish` o `step` más el nombre normalizado, sin tamaños). Antes de generar se busca en la biblioteca, que comparten todos los hogares de la instalación.
- **Pasos.** Una petición de texto traduce los pasos de una receta a conceptos cortos y reutiliza los que ya existen. La petición de imagen recibe solo el concepto, nunca la receta.
- **Revisión.** Otra petición, y por tanto otra conversación, mira la imagen y responde si muestra lo pedido, si es realista y si tiene textos, logos o deformidades. Si la rechaza, se crea otra con el motivo, hasta cinco versiones. Si ninguna vale, no se guarda nada, siguen las fotos de Wikimedia y se vuelve a probar al día siguiente.
- **Sin estorbar.** Se crea una foto cada cinco minutos como mucho, solo cuando la cola de esa IA está vacía, y alternando productos y recetas, lo más nuevo primero. Cada petición es un trabajo propio de la cola, así que lo que pida una persona pasa delante. Tras un fallo del proveedor, espera media hora.
- **Nunca pisa una elección.** Un producto recibe la foto solo si no tiene ninguna. En recetas se muestra únicamente donde no hay foto elegida.
- **Honestidad.** Se identifica como «Imagen generada con IA», sin autor ni licencia inventados.

## Criterios

- [x] Un producto sin foto recibe una generada y revisada, y otro producto igual la reutiliza sin llamar a la IA.
- [x] La portada y los pasos sin foto muestran la de la biblioteca, y dos recetas con el mismo concepto comparten foto.
- [x] Una foto rechazada dos veces no se guarda ni se muestra.
- [x] Generación y revisión son peticiones distintas; ninguna lleva datos del hogar ni la receta.
- [x] Un proveedor sin salida de imagen no recibe peticiones, y la interfaz lo explica.
- [x] Una foto elegida por una persona no se sustituye sola.
- [x] «Crear foto con IA» funciona en la ficha del producto y en la portada de la receta, con estados de espera y de error; pulsarlo de nuevo sobre una foto de IA crea otra.
- [x] La generación automática espera si hay otra petición de IA en cola y se detiene un tiempo si el proveedor falla.
- [x] Un reinicio no deja fotos en espera para siempre.
- [x] Las búsquedas de Wikimedia que no caben en la cola se reanudan solas, sin otro reinicio.
- [x] Una petición cortada se repite hasta cinco veces; si sigue fallando, la foto vuelve a la cola al cabo de una hora.
- [x] Si el proveedor avisa de que llegó a su límite de imágenes, no se insiste: se espera y se reintenta más tarde.
- [x] Textos en español e inglés, escritorio y móvil, teclado y objetivos táctiles.
- [x] Prueba real con webApi: producto y paso generados, revisados y guardados.
- [x] Las recetas sugeridas del inicio y la lista de miembros enseñan la foto que reciben; sin foto queda el icono o las iniciales (`photos-on-cards.spec.ts`, móvil y escritorio).
- [x] La lista del inventario enseña la miniatura de cada producto junto al nombre, a 40 px como en los historiales. Sin foto, o si no carga, queda el color de la categoría en el mismo hueco. Pulsar la foto abre la ficha. Editar y borrar siguen a la vista en cualquier ancho de escritorio (`photos-on-cards.spec.ts`, de 320 a 1440 px).

## Límites

- Quitar la foto de una receta propia vuelve a mostrar la de la biblioteca; para cambiarla hay que elegir otra o crear una nueva.
- Las fotos se guardan al tamaño del proveedor (unos 150 KB en WebP), sin miniaturas.

## Evidencia (31-12-2026)

- Servidor: 2.561 pruebas verdes. Los tres ficheros nuevos superan el 80 % en sentencias, ramas, funciones y líneas.
- Interfaz: 2.078 pruebas verdes y `check:ui` sin incidencias.
- Navegador: `tests/e2e/ai-photos.spec.ts` en escritorio y móvil con servidor real, base de datos temporal y un proveedor local que simula la IA.
- webApi real: tres recetas del libro dieron conceptos genéricos («lavar hortalizas», «cocer arroz en paellera») y se crearon y revisaron un producto, un plato y un paso. En una segunda tanda, con el equipo cargado, una de tres peticiones falló en el proveedor antes de enviar el texto. En la Raspberry volvió a pasar, así que las fotos usan los mismos reintentos configurados que el resto de peticiones de IA.
- Corregido de paso: en móvil el pie de la portada de una receta quedaba cortado.
