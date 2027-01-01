# Historial de tickets y actividad de la IA

Los tickets terminados se amontonan bajo la subida y no se pueden buscar. De la IA solo se ve un contador en la cabecera: no dice qué hace ni qué ha hecho.

## Pantallas

| Pantalla                | Qué enseña                                                                                               |
| ----------------------- | -------------------------------------------------------------------------------------------------------- |
| Tickets                 | Subida, «En curso» y los 5 últimos, con «Ver todo» junto al título «Historial»                           |
| Historial de tickets    | Búsqueda por tienda, producto, nota o archivo; filtro por estado y fechas; lo último arriba              |
| Actividad de la IA      | «Ahora mismo» (en curso y en cola, fotos incluidas) y el historial con búsqueda y filtros                |
| Detalle de una petición | La foto, lo que se pidió, lo que contestó la IA y cómo fue: estado, tiempos, proveedor, intentos y error |

Los historiales se piden por páginas y dicen cuántos resultados hay.

## Reglas

- «Lo último» es la fecha de compra. Un ticket sin fecha usa el día de subida, no va al final.
- Quien puede cambiar los ajustes de IA del hogar ve la actividad de todo el hogar. El resto ve la suya.
- Se guarda lo que se pide y lo que contesta la IA, por decisión del usuario (1 de enero de 2027). Antes no se guardaba. Va en una tabla aparte y se borra con su petición, su ticket o su cuenta.
- De los archivos adjuntos solo se guarda el nombre. Nunca se guardan claves. Cada texto se corta a 100.000 caracteres.
- El texto lo ve quien hizo la petición. Quien gestiona la IA del hogar ve además las fotos de todos, pero no lo que otra persona escribió.
- Cada foto que dibuja la IA se guarda, también la que la revisión rechaza, para poder ver por qué. La aceptada no se duplica.
- Las fotos anteriores se enlazan una sola vez con su petición por la hora en que se guardaron; su texto no existe y la pantalla lo dice.
- La búsqueda de fotos en internet no usa la IA y no sale en su actividad.

## Borrado automático

- Apagado al principio. Al encenderlo son 30 días y se puede cambiar.
- Cada persona elige el suyo, uno para tickets y otro para la IA.
- Es un borrado suave: lo antiguo deja de salir en los historiales. Inventario, precios, estadísticas y el propio ticket no cambian, y al apagarlo vuelve a verse.
- Cuenta desde que se confirmó o, si no, desde que se subió. Un ticket por revisar nunca se oculta.

## Fuera de alcance

- Liberar espacio en disco. «Eliminar» en la ficha del ticket sigue borrando de verdad.

## Criterios

- [x] Buscar, filtrar, ordenar y paginar tickets funciona y respeta el hogar.
- [x] La actividad de la IA distingue lo que corre ahora de lo terminado y respeta los permisos.
- [x] El borrado automático solo oculta: inventario, precios, estadísticas y ficha siguen igual, y se deshace.
- [x] Un ticket por revisar no desaparece nunca solo.
- [x] Usable a 320 y 393 px y en escritorio, con teclado, en español e inglés.
- [x] «Ver todo» está a la derecha del título «Historial», sin bajar por la lista.
- [x] Una foto de la IA se ve en la lista y en grande en su detalle, también las anteriores a este cambio.
- [x] El detalle enseña la petición y la respuesta a quien la hizo, y nunca a otra persona.
- [x] Una petición fallida, en curso o sin texto guardado se entiende.

## Evidencia

- Servidor: búsqueda sin tildes, filtros, orden, páginas, permisos por hogar y borrado suave en `receipts.routes.spec.ts` y `ai-queue.routes.spec.ts`.
- Navegador, en escritorio y móvil: `tests/e2e/history.spec.ts`, con capturas y comprobación a 320 y 393 px.
- Detalle: permisos, textos y reintentos en `ai-queue.routes.spec.ts`; fotos guardadas, rechazadas y enlazadas en `generated-photos.spec.ts`; pantalla en `ai-activity-detail.component.spec.ts` y `history.spec.ts` (escritorio, móvil, 320 y 393 px).
