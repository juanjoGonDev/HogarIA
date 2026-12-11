# Refactor de la vista de receta · dirección A «Paso a paso enfocado»

Estado: en curso · Rama: `feat/calendar-recipe-cooking` (Draft PR #72)

## Contexto y fuente de verdad

- El usuario eligió la dirección A el 2026-12-09, a partir de los prototipos del canvas privado «HogarIA · Prototipos de vista de receta».
- Componentes vigentes:
  - `frontend/src/app/features/recipes/recipe-detail-view.component.{ts,css}` (detalle)
  - `recipe-cooking-view.component.ts` (modo cocina)
- Specs relacionadas: `RECIPE-COOKING-MODE-SPEC.md` (modo cocina) y las guías de `AGENTS.md` / `.better-web-ui.md`.
- Se reutilizan los tokens, controles (`app-button`, `app-icon`) y shell existentes. No se crea un sistema visual nuevo.

## Alcance de esta iteración

### Unidad 1 · Detalle: tarjeta de ajustes

Raciones y nivel de detalle se agrupan en una sola tarjeta, visible encima de los tabs. Hoy las raciones solo aparecen en el panel de Ingredientes y el nivel solo en Preparación, así que en móvil hay que cambiar de tab para ajustarlos.

- [x] La tarjeta `data-test="recipe-detail-controls"` aparece encima de los tabs, fuera de los paneles. Se ve en cualquier tab, en móvil y en escritorio.
- [x] Raciones con stepper: botones «−» y «+» de 44 px con nombre accesible, alrededor del input numérico existente (`recipe-serving-count`). «−» queda deshabilitado en 1.
- [x] El selector de nivel (`recipe-detail-level`, Principiante / Intermedio / Experto) se mueve a la tarjeta con los mismos `data-test` y `aria-pressed`. Solo aparece si la receta tiene `instructionsByLevel`.
- [x] El aviso «Cantidades adaptadas en esta vista…» sigue en el panel de Ingredientes.
- [x] Contraste AA: el texto activo del nivel usa `--primary-dark` en vez de `--primary` (#f97316 sobre blanco ≈2,8:1).
- [x] Sin scroll horizontal a 320, 360, 390, 760, 761, 1024 y 1440 px.

Evidencia (2026-12-09):

- `ng test --include recipe-detail-view.component.spec.ts`: 6/6 OK.
- `tests/e2e/recipe-detail-controls.spec.ts` con `run-isolated-playwright` (DB temporal, lanzado desde DevBar): 3/3 OK en chromium, mobile-chrome y mobile-safari. Comprueba stepper, `−` deshabilitado en 1, targets ≥44 px, nivel cambiable desde Ingredientes, color activo distinto de #f97316, tarjeta encima de los tabs y sin scroll horizontal a 1440/1024/761 y 390/360/320 px.
- Capturas sintéticas en `.e2e-screenshots/recipe-view-a/` (ignorado por Git).
- Decisión: en ≥1200 px la tarjeta ocupa el área de grid `controls`, entre el resumen y los tabs.

### Unidad 2 · Modo cocina móvil: barra del pulgar y píldora de temporizador

- [x] En ≤760 px, una barra inferior fija `data-test="cooking-thumb-bar"` con «Paso anterior» (icono), «Paso listo» (marca el paso enfocado y avanza al siguiente) y «Siguiente paso» (icono). Los targets usan el token compartido de 44 px (`--button-control-height`), por uniformidad con el resto de controles, y respetan el safe-area.
- [x] Las pestañas Paso / Temporizadores pasan de la parte inferior a la superior, bajo la cabecera fija. Siguen operables con teclado.
- [x] Mientras corre un temporizador de paso, una píldora `data-test="cooking-active-timer-pill"` muestra «Paso N · mm:ss» en el panel de pasos. Al pulsarla se abre el panel Temporizadores.
- [x] Sin cambios de comportamiento en escritorio (>760 px).

Evidencia (2026-12-09):

- `ng test --include recipe-cooking-view.component.spec.ts --include recipe-detail-view.component.spec.ts`: 32/32 OK. Incluye «Paso listo» (marca y avanza; en el último paso no se sale; sin pasos no hace nada) y la prioridad de la píldora (en marcha antes que en pausa).
- `tests/e2e/recipe-cooking-thumb-bar.spec.ts` (DB temporal, DevBar): OK en chromium, mobile-chrome y mobile-safari. En móvil comprueba la barra fija pegada al borde inferior, targets ≥44 px, pestañas sin `position: fixed` y encima de la barra, flechas de teclado entre pestañas, «Paso listo» → «Paso 2 de 3» y «1 de 3 pasos completados», píldora «Paso 2 · 02:00» con nombre accesible que abre Temporizadores, y sin scroll horizontal a 390/320 px. En escritorio no aparecen ni el botón extra ni la píldora.
- Capturas: `.e2e-screenshots/recipe-view-a/cocina-<proyecto>-<ancho>.png`.
- Decisión: los botones de la barra usan el token compartido de 44 px y no 52 px, por la regla de uniformidad geométrica.

### Unidad 3 · Modo cocina A en PC y móvil (`A-cocina-movil`)

- [x] Barra superior compacta: salir, nombre de la receta, «Paso n de N» y botón «Ingredientes» (`aria-pressed`). Debajo, la barra de progreso.
- [x] Sin pestañas «Paso / Temporizadores». Se muestra solo el paso enfocado, con el texto grande como protagonista.
- [x] Píldora de temporizadores siempre visible: el temporizador activo o «Temporizadores» y el total. Abre una hoja modal (`role="dialog"`). El foco entra al abrirla, Escape la cierra y el foco vuelve a la píldora.
- [x] El selector de nivel (Principiante / Intermedio / Experto) está en el modo cocina y emite `detailLevelChange` hacia el detalle.
- [x] Las raciones y la lista de ingredientes van en el panel «Ingredientes».
- [x] Barra inferior en PC y móvil: «‹», «Paso listo» y «›» primario. El botón del asistente sube por encima de la barra.
- [x] La misma maquetación en PC y móvil, centrada con 760 px de ancho máximo.
- [ ] E2E y unit tests: los specs están adaptados y los ejecuta CI, por indicación del usuario.

### Unidad 4 · Detalle A en escritorio (`A-escritorio`)

- [x] Tiempos como tarjetas en cuadrícula y número de paso en círculo naranja (sin superar el presupuesto CSS de 20 kB).
- [x] Desde 1200 px, cabecera en dos columnas: foto, o un marcador si no hay, a la izquierda; datos, tiempos, raciones y nivel a la derecha. Debajo, pestañas, pasos e ingredientes laterales. Presupuesto CSS por componente subido a 32 kB.
- [x] CTA «Empezar a cocinar» dentro de la cabecera (mismo `data-test`, oculto en ≤1024 px como antes).
- [ ] Cabecera en dos columnas (foto | chips, título, descripción, tiempos, raciones y nivel, CTA) y lista de pasos con ingredientes laterales fijos.

## Fallos E2E preexistentes (no causados por este refactor)

- `recipe-full-detail.spec.ts:162` (mobile-chrome) espera `.recipe-detail__timing-label--compact`, pero el template de `HEAD` (commit 960234c5) ya no las pinta.
- `recipe-full-detail.spec.ts:446` (mobile-safari) espera el paso 2 visible y la vista previa móvil lo oculta.
- `recipe-book.spec.ts:569` (mobile-safari): alternar cuadrícula/listado no conserva `aria-pressed`. Pertenece al listado, que este cambio no toca.

- `recipe-manual-timers.spec.ts:58` (todos los proyectos) crea un temporizador de 0 min y 180 s, pero la validación del formulario (commit 7deae9b8) solo admite de 0 a 59 segundos. El test y el código chocan desde `HEAD`.

## Discrepancias registradas

- `RECIPE-COOKING-MODE-SPEC.md` describe las pestañas Paso / Temporizadores fijas abajo. La dirección A reserva la zona inferior para las acciones del pulgar, así que las pestañas suben. El resto de criterios de esa spec se mantiene.

## Verificación requerida

- Unit tests (Vitest/Jasmine según el paquete) de los cambios de comportamiento.
- Playwright real contra la app y el servidor con DB aislada (`pnpm test:e2e`), en escritorio y móvil.
- Capturas comparables de escritorio y móvil, guardadas en artefactos ignorados por Git.
- Lint y typecheck del cliente.

## Pendiente (fuera de esta iteración)

- Ingredientes «para este paso» en el modo cocina: requiere relacionar los pasos con los ingredientes en el modelo. Hasta entonces el panel muestra la lista completa.
- Unificar un componente de tabs compartido.
- Revisar el contraste del botón primario global.
