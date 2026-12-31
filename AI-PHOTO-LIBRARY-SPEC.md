# Fotos generadas con IA y reutilizables

## Objetivo

Que productos, platos y pasos de receta tengan una foto realista sin buscarla a mano. La IA genera la foto, otra petición independiente la revisa, y una misma foto sirve para todo lo que muestre lo mismo: «batir huevos» vale para cualquier receta que bata huevos.

## Decisiones

- **Sustituye una decisión anterior.** `HOGARIA-MEMBERS-RECIPE-IMPROVEMENTS-SPEC.md` pedía que la generación fuera siempre una acción explícita. El propietario pide ahora que se use sola cuando la IA pueda hacerlo. Lo demás sigue vigente: raster validado y guardado en local, sin descargar URLs del proveedor y sin enviar datos del hogar.
- **Solo con capacidad anunciada.** Se genera si el modelo configurado anuncia `image` en `modalities.output` de `/v1/models`. Un proveedor que no lo anuncia nunca recibe estas peticiones, así que no hay costes inesperados.
- **Biblioteca por concepto.** Cada foto se guarda con una clave genérica (`product`, `dish` o `step` más el nombre normalizado, sin tamaños). Antes de generar se busca en la biblioteca, que comparten todos los hogares de la instalación.
- **Pasos.** Una petición de texto traduce los pasos de una receta a conceptos cortos y reutiliza los que ya existen. La petición de imagen recibe solo el concepto, nunca la receta.
- **Revisión.** Otra petición, y por tanto otra conversación, mira la imagen y responde si muestra lo pedido, si es realista y si tiene textos, logos o deformidades. Si la rechaza, hay un segundo intento con el motivo. Si también falla, no se guarda nada y siguen las fotos de Wikimedia.
- **Sin estorbar.** Se crea una foto cada cinco minutos como mucho, solo cuando la cola de esa IA está vacía, y alternando productos y recetas, lo más nuevo primero. Tras un fallo del proveedor, espera media hora.
- **Nunca pisa una elección.** Un producto recibe la foto solo si no tiene ninguna. En recetas se muestra únicamente donde no hay foto elegida.
- **Honestidad.** Se identifica como «Imagen generada con IA», sin autor ni licencia inventados.

## Criterios

- [ ] Un producto sin foto recibe una generada y revisada, y otro producto igual la reutiliza sin llamar a la IA.
- [ ] La portada y los pasos sin foto muestran la de la biblioteca, y dos recetas con el mismo concepto comparten foto.
- [ ] Una foto rechazada dos veces no se guarda ni se muestra.
- [ ] Generación y revisión son peticiones distintas; ninguna lleva datos del hogar ni la receta.
- [ ] Un proveedor sin salida de imagen no recibe peticiones, y la interfaz lo explica.
- [ ] Una foto elegida por una persona no se sustituye sola.
- [ ] «Crear foto con IA» funciona en la ficha del producto y en la portada de la receta, con estados de espera y de error; pulsarlo de nuevo sobre una foto de IA crea otra.
- [ ] La generación automática espera si hay otra petición de IA en cola y se detiene un tiempo si el proveedor falla.
- [ ] Un reinicio no deja fotos en espera para siempre.
- [ ] Las búsquedas de Wikimedia que no caben en la cola se reanudan solas, sin otro reinicio.
- [ ] Textos en español e inglés, escritorio y móvil, teclado y objetivos táctiles.
- [ ] Prueba real con webApi: producto y paso generados, revisados y guardados.

## Límites

- Quitar la foto de una receta propia vuelve a mostrar la de la biblioteca; para cambiarla hay que elegir otra o crear una nueva.
- Las fotos se guardan al tamaño del proveedor (unos 150 KB en WebP), sin miniaturas.
