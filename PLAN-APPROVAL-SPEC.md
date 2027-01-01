# La planificación automática pide el visto bueno

Con la planificación semanal activada, el servidor ya la preparaba solo, a su hora, pero la publicaba sin preguntar. Ahora deja una propuesta en «Acciones pendientes» y nada llega al calendario hasta que una persona la acepta.

Sustituye la excepción de publicación automática de `HOGARIA-HOUSEHOLD-PLAN-SPEC.md`.

## Decisiones

| Caso                                | Qué ocurre                                                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------------------------- |
| Generar con IA                      | El servidor prepara la semana a su hora y crea una acción por ámbito: «Comidas» y «Tareas»        |
| Repetir la última semana confirmada | Se publica como hasta ahora: no usa IA y copia algo que el hogar ya aceptó                        |
| Quién la ve                         | Quien puede editar el calendario. Sin ese permiso no aparece ni cuenta, aunque se vea la despensa |
| Dónde se revisa                     | En Hogar > Planificación, en la misma vista que la propuesta manual; no hay un segundo flujo      |
| Comidas                             | Se ven día a día con su receta, se ajustan raciones y se confirman                                |
| Tareas                              | Entran como borrador de esa semana, se editan y se guardan. Las que ya hubiera se conservan       |
| Descartar                           | La propuesta pasa al historial y se puede volver a abrir                                          |
| Aceptar en lote                     | No se permite: hay que abrirla                                                                    |
| Comidas sin resolver                | La propuesta llega igualmente si tiene alguna comida válida; la vista ya las señala               |
| Caduca                              | Al terminar su semana. Una propuesta nueva sustituye a la anterior pendiente del mismo ámbito     |

Aceptar usa los mismos endpoints que la planificación manual, con todas sus comprobaciones. Las recetas guardadas se validan con el catálogo de quien activó la automatización, para que otra persona del hogar pueda aceptarla.

## Fuera de alcance

- Planificación diaria: la automatización sigue siendo semanal.
- Avisos fuera de la app.

## Criterios

- [x] Una ejecución con IA no escribe en tareas ni calendario y crea una acción por ámbito, una sola vez.
- [x] Repetir la semana sigue publicando sin IA.
- [x] Solo quien edita el calendario ve, abre, acepta o descarta estas acciones; quien no tiene despensa ve solo estas.
- [x] Abrir la acción lleva a la propuesta cargada en su vista.
- [x] Confirmar o guardar publica y deja la acción como aceptada; descartar no publica.
- [x] Una propuesta resuelta, caducada o de otro hogar se explica y no rompe la vista.
- [x] Otra persona puede aceptar una propuesta con recetas privadas de quien activó la automatización.
- [x] Usable en móvil y escritorio, sin desbordes.

## Evidencia

- Servidor: `vitest run`, 2614 pruebas en verde. Cubre worker, scheduler, permisos de la bandeja, sustitución, caducidad y aceptación por otra persona.
- Cliente: 2121 pruebas en verde.
- Recorrido real con scheduler, worker y proveedor sintético en `household-planning-automation.spec.ts` («publica una propuesta…»), en `chromium` y `mobile-chrome`: genera, no publica, descarta, recupera del historial, confirma comidas, guarda tareas y explica un enlace ya resuelto. Comprueba también que no hay desborde y que el aviso flotante no tapa los botones.
- Hallazgo corregido: el aviso fijo «Próxima planificación automática» tapaba los últimos botones de la página.
