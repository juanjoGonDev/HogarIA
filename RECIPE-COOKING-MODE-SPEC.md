# Spec activa: modo cocina y temporizadores

## Objetivo

Hacer que el modo cocina se pueda usar en móvil y escritorio sin desbordamiento horizontal, mantener a mano el progreso y las acciones de paso, y ofrecer temporizadores manuales independientes durante la sesión de cocina.

## Fuente de verdad verificada

- `frontend/src/app/features/recipes/recipe-cooking-view.component.ts`: vista, navegación, temporizadores de pasos y estilos responsive actuales.
- `frontend/src/app/features/recipes/recipe-cooking-view.component.spec.ts`: comportamiento existente de pasos y temporizadores.
- `frontend/src/app/shared/components/ui/timer/timer.component.ts` y `.spec.ts`: reloj reutilizable, acciones y ticks.
- `frontend/src/app/shared/components/ui/confirm-dialog/confirm-dialog.component.ts`: confirmación accesible compartida.
- `.better-web-ui.md` y `AGENTS.md`: tokens/shell existentes, móvil de cocina con una mano, accesibilidad y validación real PC/móvil.
- No había una spec activa para estas interacciones del modo cocina.

## Decisiones de alcance

- Los temporizadores manuales se mantienen en memoria durante la sesión abierta del modo cocina; no requieren cambios de API, esquema ni persistencia.
- Se pueden crear tantos temporizadores como admita la sesión. Cada uno requiere nombre y duración válida (minutos/segundos, al menos un segundo); pueden ejecutarse a la vez.
- Pausar y eliminar un temporizador piden confirmación con el `ConfirmService` accesible de la app. Cancelar conserva el estado.
- El aviso de finalización se comunica en la app y mediante notificación del navegador cuando esté disponible y autorizado. El permiso se solicita solo desde una acción explícita del usuario; sin permiso se conserva el aviso accesible dentro de la app.
- El selector móvil `Paso` / `Temporizadores` pertenece al modo cocina, no sustituye la navegación global, y respeta el área segura inferior.
- La barra superior persistente contiene el progreso del paso y una X con nombre accesible. Anterior/siguiente son iconos con nombres accesibles.
- Corregir el desbordamiento en el layout/contenido que lo causa; no ocultarlo con scroll horizontal de página.

## Criterios de aceptación

- [ ] En 320, 360, 760, 761, 1024 y escritorio ancho, el modo cocina no causa scroll horizontal; texto, imagen, controles y diálogos caben sin clipping.
- [ ] El progreso y la salida permanecen visibles al hacer scroll. La salida es solo una X visual, con nombre accesible y target táctil.
- [ ] Anterior/siguiente muestran solo iconos, conservan nombres accesibles y mantienen los límites del primer/último paso.
- [ ] En móvil se puede alternar entre `Paso` y `Temporizadores`; ambas pestañas funcionan con teclado y no cubren el contenido ni el área segura.
- [ ] Se pueden añadir múltiples temporizadores con nombre y duración validada; cada reloj mantiene estado independiente y varios pueden correr en paralelo.
- [ ] Pausar cualquier temporizador solicita confirmación; aceptar lo pausa y cancelar lo deja corriendo. Reanudar no requiere confirmación.
- [ ] Eliminar un temporizador solicita confirmación; cancelar lo conserva y aceptar quita solamente el seleccionado. En una lista alta, se puede desplazar verticalmente y eliminar cualquier fila.
- [ ] Al finalizar un reloj, se anuncia el nombre del temporizador con `aria-live` y se muestra notificación del navegador si el permiso está concedido; denegar/no soportar notificaciones no impide usar el modo cocina.
- [ ] Cadenas nuevas existen en español e inglés y los botones, pestañas, formulario, confirmaciones y avisos tienen nombres accesibles.
- [x] Pruebas unitarias cubren validación, temporizadores concurrentes, aceptación/cancelación de pausa y borrado, finalización y límites; cobertura del alcance ≥70 % en statements, ramas, funciones y líneas.
- [ ] Playwright real compara PC y móvil con fixtures sintéticos, comprueba desbordamiento, sticky, pestañas, teclado, diálogos y scroll/eliminación, y guarda capturas PC/móvil ignoradas por Git.

## Evidencia de validación

- [x] `pnpm run test:client`: 1853/1853; statements 90.49 %, branches 80.95 %, functions 91.98 %, lines 93.10 %. En el alcance: vista cocina 138/147 statements y líneas, 58/74 branches, 43/47 funciones; temporizador 100 % statements/líneas/funciones y 10/13 branches; botón 100 % en las cuatro métricas.
- [x] `pnpm run check:ui`: 278 ficheros, 21 reglas, sin incidencias.
- [x] `pnpm --filter @hogaria/web run build:prod`: correcto; Angular mostró avisos existentes y el presupuesto de estilos del modo cocina quedó 3.97 kB sobre el límite de aviso de 10 kB.
- [x] `pnpm run typecheck:e2e`: correcto.
- [ ] `pnpm run test:e2e --grep "temporizadores manuales"` y validación visual: Playwright está preparado en `tests/e2e/recipe-manual-timers.spec.ts`, pero no se ejecutó porque DevBar/MCP no estaba disponible y la instrucción vigente prohíbe levantar instancias de HogarIA fuera de DevBar. Faltan evidencia/capturas PC y móvil.
- [ ] `pnpm --filter @hogaria/web run lint`: no ejecutable con la instalación actual; Angular CLI no encuentra `@angular-eslint/builder:lint` y tampoco está instalado `@angular-eslint/eslint-plugin`.
