# Lista de la compra sin conexión

Petición: poder usar la lista dentro de un establecimiento sin cobertura y que se sincronice después.
Primera entrega: **lista de la compra**. El inventario reutilizará las mismas dos piezas en otra entrega.

## Punto de partida (código en `7b039c7a`)

- `ngsw-config.json` ya guarda la aplicación en el dispositivo, pero no guarda datos.
- `ShoppingService` tiene una cola de escrituras **en memoria**: cerrar la aplicación la pierde.
- Añadir, quitar y deshacer no pasan por la cola: sin red se pierden, aunque el aviso dice «se reintentará».
- `householdRequiredGuard` pide los hogares al servidor: sin red expulsa a la pantalla de hogar.
- Dos ediciones sin enviar de la misma línea se pisan: cambiar el precio y luego la nota pierde el precio.
- Sumar una unidad envía la cantidad final: si otra persona también suma, se pierde una de las dos.

## Decisiones

1. **Lecturas.** Un interceptor guarda la última respuesta correcta de una lista cerrada de rutas y la
   devuelve solo si falla la red (0, 502, 504 o tiempo agotado). Las claves separan usuario y hogar. Al
   cerrar sesión se borran.
2. **Escrituras.** Una sola cola persistente (`hogar:v1:outbox`), por usuario y hogar. Sustituye a la cola en
   memoria; no hay un segundo camino para «sin conexión».
3. **Sin duplicados.** Cada cambio lleva un identificador y el servidor no lo aplica dos veces. Se reutiliza
   `assistant_action_results`, sin migración.
4. **Sumar es sumar.** La cantidad se puede enviar como diferencia (`quantityDelta`).
5. **Conflictos.** Por campo, gana el último cambio que llega. Si la línea ya no existe, se avisa y se recarga.
   No hay pantalla de «mía o tuya»: en una lista de la compra estorba más de lo que ayuda.
6. **Reintentos.** Al volver la conexión, al volver a la aplicación, al abrirla y cada 20 s si queda algo.
   Un 401, 408, 429, 502, 503 o 504 conserva el cambio; otro rechazo lo descarta con aviso.

## Necesitan conexión

Terminar la compra, crear o renombrar listas, pegar varias líneas, vaciar lo comprado, reordenar, descuento de
la lista, fotos y todo lo que usa IA. El aviso lo dice; no promete un reintento.

## Límites conocidos

- Una lista solo está disponible sin conexión si se abrió antes en ese dispositivo.
- El total mostrado sin conexión es el último calculado por el servidor.
- El navegador no envía cambios con la aplicación cerrada: salen al abrirla.

## Criterios de aceptación

### Servidor

- [ ] `PATCH` de una línea acepta `quantityDelta`; la cantidad nunca baja de lo permitido.
- [ ] `quantity` y `quantityDelta` juntos se rechazan.
- [ ] Repetir un `PATCH` o un alta con el mismo identificador no lo aplica dos veces.
- [ ] Repetir un alta devuelve la línea, para poder enlazar los cambios posteriores.
- [ ] Sin identificador, todo se comporta como antes.

### Cliente

- [ ] Sin red, la aplicación se abre en la lista ya visitada, también tras recargar.
- [ ] Marcar, sumar, editar, añadir, quitar y deshacer funcionan sin red y sobreviven a cerrar la aplicación.
- [ ] Una línea añadida sin red se puede marcar y editar antes de sincronizar.
- [ ] Editar dos campos de la misma línea sin red conserva ambos.
- [ ] Al volver la red se envía en orden y una sola vez; el resultado coincide en servidor y pantalla.
- [ ] Recargar la lista con cambios sin enviar no los borra de la pantalla.
- [ ] Un rechazo avisa, descarta solo ese cambio y los que dependen de él, y sigue con el resto.
- [ ] Los cambios de un usuario u hogar no salen con otra cuenta ni en otro hogar.
- [ ] Cerrar sesión borra las lecturas guardadas.

### Interfaz

- [ ] La cabecera dice cuántos cambios faltan por enviar y si no hay conexión, sin mover el resto.
- [ ] Las acciones que necesitan conexión lo dicen.
- [ ] Textos en español e inglés; `aria-live` en el estado.
- [ ] Capturas de escritorio y móvil sin desbordes ni solapes.

## Evidencia

Pendiente.
