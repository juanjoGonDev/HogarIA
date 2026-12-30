# Pantallas que costaba usar

## Criterios

- [x] Las hojas de la compra (editar línea, descuento, pagar, foto e historial) caben y se desplazan en un móvil apaisado, se cierran con Escape, retienen el foco y lo devuelven al cerrarse.
- [x] Si una lista, las listas o los utensilios no se pueden cargar, se dice y se ofrece «Reintentar»; no parece que estén vacíos ni se enseña la lista anterior.
- [x] Añadir de golpe todo lo que muestra el catálogo pide confirmación con el número de productos.
- [x] Tocar la oferta de una línea abre su edición, igual que el descuento; no la borra.
- [x] El nombre de una lista se puede cambiar con el teclado.
- [x] En móvil, cada línea del ticket dice qué es cada número.
- [x] Las barras de selección múltiple y las opciones en forma de chip se pueden tocar: 44 px de alto en pantallas táctiles.
- [x] En inglés no queda texto fijo en español en el pago, la foto de la lista ni la cabecera del mes.
- [x] En el inventario, el botón que abre el catálogo se distingue del que abre el formulario.

## Fuera de alcance

- Los colores de relleno conservan la decisión de `MOBILE-UI-REFRESH-SPEC.md`.

## Evidencia

- Recorridos nuevos en `tests/e2e/usable-screens.spec.ts`: hoja en móvil apaisado, reintento de una lista que no carga; escritorio y móvil, en verde.
- El resto de criterios se cubre con las pruebas unitarias de cada componente.
- Regresión E2E contra la app y una base temporal (compra, inventario, tickets, recetas, hogar, planificación e IA; escritorio y móvil): 412 pasan, 26 se omiten por la propia suite (solo aplican a un tamaño de pantalla o necesitan servicios externos), 0 fallan.
- Capturas sintéticas revisadas en PC y móvil (`.e2e-screenshots/usable-screens`, fuera de Git).
