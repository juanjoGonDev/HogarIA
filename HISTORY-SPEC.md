# Historial de tickets y actividad de la IA

Los tickets terminados se amontonan bajo la subida y no se pueden buscar. De la IA solo se ve un contador en la cabecera: no dice qué hace ni qué ha hecho.

## Pantallas

| Pantalla             | Qué enseña                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------- |
| Tickets              | Subida, «En curso» y los 5 últimos, con enlace al historial completo                        |
| Historial de tickets | Búsqueda por tienda, producto, nota o archivo; filtro por estado y fechas; lo último arriba |
| Actividad de la IA   | «Ahora mismo» (en curso y en cola, fotos incluidas) y el historial con búsqueda y filtros   |

Los historiales se piden por páginas y dicen cuántos resultados hay.

## Reglas

- «Lo último» es la fecha de compra. Un ticket sin fecha usa el día de subida, no va al final.
- Quien puede cambiar los ajustes de IA del hogar ve la actividad de todo el hogar. El resto ve la suya.
- Nunca se guarda lo que se pide a la IA ni lo que contesta: solo el tipo, el asunto breve de una foto, el resultado y el tiempo.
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

## Evidencia

- Servidor: búsqueda sin tildes, filtros, orden, páginas, permisos por hogar y borrado suave en `receipts.routes.spec.ts` y `ai-queue.routes.spec.ts`.
- Navegador, en escritorio y móvil: `tests/e2e/history.spec.ts`, con capturas y comprobación a 320 y 393 px.
