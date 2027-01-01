# Inventario sin conexión

Petición: consultar y cambiar el inventario sin cobertura, y que se sincronice después.
Segunda entrega de [OFFLINE-SHOPPING-SPEC.md](OFFLINE-SHOPPING-SPEC.md): reutiliza su cola y sus lecturas guardadas.

## Punto de partida (código en `3d3b34b5`)

- Sin red, el inventario muestra un error de carga y ningún cambio se guarda.
- «+1» envía la cantidad final: dos personas que suman a la vez pierden una unidad.
- Cada «+1» recarga el inventario entero y sustituye la tabla por «Cargando…» un instante.
- El alta ya admite un identificador para no repetirse; el cambio de cantidad, no.

## Decisiones

1. **Un solo camino.** Alta, edición, «+1», «−1», vaciar y borrar pasan siempre por la cola, con o sin red.
2. **Sumar es sumar.** «+1» y «−1» envían la diferencia y la unidad en la que se ve la fila. El servidor la
   convierte si otra persona cambió de kilos a gramos. Nunca baja de cero.
3. **Alta sin enviar.** Editarla cambia el propio alta; quitarla la olvida. No llega nada a medias.
4. **Producto repetido.** El servidor suma el alta al producto que ya existe. Sin red se ve como fila aparte
   hasta sincronizar.
5. **Mismo dato a la vez.** Gana el último cambio que llega, igual que en la lista.

## Necesitan conexión

Utensilios (se ven, no se cambian), catálogo, gestor de productos y categorías, estadísticas, fotos e IA.

## Límites conocidos

- El inventario se ve sin conexión si se abrió antes en ese dispositivo.
- «Por caducar» y «Caducados» son los últimos calculados por el servidor.

## Criterios de aceptación

### Servidor

- [x] `PATCH` acepta `quantityDelta`, convierte la unidad y no baja de cero.
- [x] `quantity` y `quantityDelta` juntos se rechazan; una unidad que no se puede convertir, también.
- [x] Repetir el cambio con el mismo identificador no lo aplica dos veces.
- [x] Sin identificador, todo se comporta como antes.

### Cliente

- [x] Sin red, el inventario ya visitado se abre, también tras recargar.
- [x] Añadir, editar, sumar, restar, vaciar y borrar funcionan sin red y sobreviven a cerrar la aplicación.
- [x] Una fila añadida sin red se puede editar y borrar antes de sincronizar.
- [x] Al volver la red se envía en orden y una sola vez; servidor y pantalla coinciden.
- [x] Recargar con cambios sin enviar no los borra de la pantalla.
- [x] Un rechazo avisa y la pantalla vuelve a lo que tiene el servidor.
- [x] «+1» ya no recarga la tabla ni pierde el foco.

### Interfaz

- [x] La cabecera dice si no hay conexión y cuántos cambios faltan, sin solapar nada.
- [x] Textos en español e inglés; `aria-live` en el estado.
- [x] Capturas de escritorio y móvil sin desbordes ni solapes.

## Evidencia

- Servidor: `pantry-offline-sync.routes.spec.ts` (diferencia, repetición, kilos y gramos, unidad de un ticket,
  alta repetida, otro hogar).
- Cliente: `pantry-offline.spec.ts` (cierre de la aplicación, alta corregida antes de salir, alta que pudo
  llegar, borrado, rechazo, carga atrasada).
- `offline-pantry.spec.ts`, escritorio y móvil: sin red se suma, se añade, se borra y se recarga; al volver, la
  fila que otra petición pasó a gramos recibe el kilo sumado. En desarrollo corta la API; con la versión
  compilada corta la red entera (`playwright.full-stack.config.ts`).
- Capturas sintéticas: `.e2e-screenshots/offline-pantry/` (ignoradas por Git).

## Hallazgos corregidos

- La copia guardada se quedaba atrás tras un cambio hecho con red. Ahora se renueva al sincronizar.
- La ficha de un producto sin red decía «no encontrado». Ahora dice que necesita conexión.
