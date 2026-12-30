# Todas las pantallas muestran los datos del hogar activo

## Problema

Desde el #122, al cambiar de hogar el inventario se vacía, pero Inicio, Caducidades, Productos, Categorías y Planificación no vuelven a pedir sus datos. Inicio y Caducidades dicen que no hay nada por caducar aunque lo haya, y las categorías se quedan vacías hasta recargar la página. Además, una ficha del hogar anterior sigue abierta y las acciones del asistente no se ven en varias listas.

## Criterios de aceptación

- [x] Al cambiar de hogar, Inicio, Caducidades, Productos, Categorías, Recetas, Calendario y Planificación piden los datos del hogar nuevo.
- [x] Las categorías del inventario se vuelven a cargar tras el cambio.
- [x] Si hay una ficha abierta, se vuelve a la lista de su sección antes de cambiar de hogar. Si se cancela el aviso de cambios sin guardar, no se cambia de hogar.
- [x] Otra cuenta del mismo hogar no ve la compra que quedó en memoria.
- [x] Lo que guarda el asistente se ve en Inicio, Caducidades, Productos, Categorías y Recetas sin salir de la pantalla.

## Evidencia

- Cinco pruebas de cliente reproducen los fallos antes del cambio y pasan después. Suite de cliente completa: 2029 pasan, 0 fallan.
- `tests/e2e/home-switch-reload.spec.ts`, escritorio y móvil (abriendo el menú con el gesto): 8 pasan. Cubre Inicio, Caducidades, Productos y la ficha abierta.
- Categorías, catálogo, Recetas, Calendario y Planificación usan la misma función compartida, sin recorrido propio en la app.
- La cuenta distinta en el mismo hogar y la recarga tras el asistente se cubren con pruebas de cliente.
