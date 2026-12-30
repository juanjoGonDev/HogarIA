# Unidades del ticket en el inventario y pantalla de logs

## Problema

1. Un producto que entra desde un ticket o una compra conserva su unidad («ud», «botella»). Los dos formularios del
   inventario solo conocen las unidades de cocina: enseñan la unidad vacía y el servidor rechaza cualquier cambio,
   aunque solo se toque la categoría.
2. Los logs dibujan una ventana decorativa que quita sitio. En el móvil no se pueden elegir varias líneas, porque
   hace falta Ctrl o Mayús, y el botón de copiar queda fuera de la pantalla.

## Decisiones

- El formulario enseña la unidad que tiene el producto y solo la envía si la persona la cambia. La validación del
  servidor no se relaja.
- Se quitan la cabecera, la sombra y las tarjetas de la pantalla de logs. En el móvil el registro ocupa todo el ancho
  y las trazas se parten en líneas en vez de cortarse.
- En pantallas táctiles, cada toque añade o quita una línea. Con ratón no cambia nada.
- Con líneas elegidas aparece una barra fija con copiar, seleccionar todo y limpiar. Mientras haya selección, el
  registro no se desplaza solo.

## Criterios

- [x] Se puede cambiar la categoría de un producto con unidad «ud» desde la lista y desde su ficha, y la unidad se
      conserva.
- [x] Se puede cambiar esa unidad por una de las habituales.
- [x] Los logs no tienen cabecera decorativa y ganan espacio útil en móvil.
- [x] En el móvil se eligen varias líneas tocándolas y se copian solo esas, en orden.
- [x] Pausar, copiar, borrar y los filtros se ven sin desplazar la barra a 320 px o más.
- [x] En escritorio siguen funcionando clic, Ctrl y Mayús.

## Evidencia (2026-12-30)

- Causa de que el fallo de la unidad no se detectara: las pruebas de tickets terminaban al confirmar y las de edición
  usaban productos creados desde el propio inventario. Ninguna editaba un producto llegado de un ticket. Ahora el E2E
  recorre ese camino completo con la app, el servidor y una base de datos reales.
- El mismo recorrido cubre un nombre de más de 120 caracteres, que tampoco dejaba guardar la ficha.
- Cliente: 1969 tests correctos. E2E aislado en `chromium` y `mobile-chrome`: 135 correctos, 8 omitidos por su propia
  configuración y 1 fallo.
- El fallo es `pantry-touch-targets.spec.ts:179`, intermitente en este equipo también sin estos cambios y correcto
  en la CI.
