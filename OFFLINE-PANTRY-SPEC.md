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

- [ ] `PATCH` acepta `quantityDelta`, convierte la unidad y no baja de cero.
- [ ] `quantity` y `quantityDelta` juntos se rechazan; una unidad que no se puede convertir, también.
- [ ] Repetir el cambio con el mismo identificador no lo aplica dos veces.
- [ ] Sin identificador, todo se comporta como antes.

### Cliente

- [ ] Sin red, el inventario ya visitado se abre, también tras recargar.
- [ ] Añadir, editar, sumar, restar, vaciar y borrar funcionan sin red y sobreviven a cerrar la aplicación.
- [ ] Una fila añadida sin red se puede editar y borrar antes de sincronizar.
- [ ] Al volver la red se envía en orden y una sola vez; servidor y pantalla coinciden.
- [ ] Recargar con cambios sin enviar no los borra de la pantalla.
- [ ] Un rechazo avisa y la pantalla vuelve a lo que tiene el servidor.
- [ ] «+1» ya no recarga la tabla ni pierde el foco.

### Interfaz

- [ ] La cabecera dice si no hay conexión y cuántos cambios faltan, sin mover el resto.
- [ ] Textos en español e inglés; `aria-live` en el estado.
- [ ] Capturas de escritorio y móvil sin desbordes ni solapes.

## Evidencia

Pendiente.
