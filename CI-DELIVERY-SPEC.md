# CI para PR y entrega GHCR

**Estado:** remediación correctiva GHCR en curso; PR #57 se fusionó en `master` el 2026-10-20 y falló el paso de verificación del manifest (run `39440320698`).
**Rama:** PR #58 correctiva Draft contra `master`; preservar sin cambios la rama/worktree local existente.
**Idioma:** español (España).

## Objetivo y autorización

El usuario autorizó el 2026-10-19 que cada PR ejecute CI y construya/pruebe la imagen de contenedor, que la imagen se publique en GHCR al integrar en la rama principal y que se fusione el PR #47 existente cuando las comprobaciones sean satisfactorias. Tras el fallo original, se abrió la PR #55 para quitar QEMU y usar runners nativos. El 2026-10-20, tras fallar la verificación del manifest en el push del PR #57, el usuario autorizó una PR correctiva nueva, push y merge solo tras CI verde. No saltar branch protection ni usar bypass; si un gate requerido no está disponible, no fusionar.

La rama principal verificada del repositorio es `master`. El PR #47 estaba abierto y Draft contra `arena/01a0a6c2-micocinai`; el 2026-10-19 se retargeteó el PR existente a `master`, sin crear rama ni PR. En ese momento, la comparación pasó de 473 archivos (133.178 altas / 6.461 bajas) a 995 (323.183 / 7.430), por 976 commits existentes desde `master` hasta `arena` más 418 commits del PR. El diff ampliado se revisó en rutas, alcance y patrones de credenciales antes del cambio; no ocultar ni descartar ese alcance.

## Evidencia de partida

- `.github/workflows/ci.yml` filtra `pull_request.branches` a `master` y `main`; por eso el PR que apunta a `arena/...` no recibe esos checks. No incluye `edited`, evento necesario para revalidar un cambio de base.
- La raíz declara `pnpm@10.15.0`, `pnpm-lock.yaml` y dos paquetes workspace (`frontend`, `server`); el Dockerfile actual usa `npm ci` con `package*.json` y no hay lockfiles npm.
- La imagen ejecuta el servidor Node y SQLite (`better-sqlite3`), sirve `frontend/dist`, y define `/health` como healthcheck.
- El repositorio es público y su imagen debe incluir `linux/amd64` y `linux/arm64`; validar ambas arquitecturas antes de publicar.

## Hallazgo posterior a la integración — 2026-10-19

- El PR #47 se fusionó por squash en `master` como `184784b170698f06e047bd8ff985c6f562b69700`. CI de `push` terminó verde: run `39249240520`, 11/11 jobs, incluidos los smokes de imagen amd64 y arm64.
- El publicador GHCR (`39249240518`) expiró y fue cancelado al límite de 50 minutos. El log reproducible muestra `qemu: uncaught target signal 4 (Illegal instruction)` en `linux/arm64 runtime-deps`, durante `pnpm install ... better-sqlite3`; la imagen/tag SHA no llegó a publicarse. Los builds separados amd64/arm64 del CI sí pasan.
- Remediación elegida: construir/publicar cada arquitectura en su runner nativo (`ubuntu-24.04` y `ubuntu-24.04-arm`), sin QEMU; después ensamblar el índice OCI SHA/`latest`, comprobar plataformas/digest y hacer pull + smoke de cada miembro en su runner nativo. Así se elimina la emulación arm64 donde se observó el `SIGILL`. El workflow usa `COMMIT_SHA` en vez de redefinir el entorno reservado `GITHUB_SHA`.

## Hallazgo tras integrar PR #57 — 2026-10-20

- El push de merge `a260abde75f7c09acd690f2b9511bb2256db078d` construyó y publicó correctamente ambos manifests nativos; `imagetools create` terminó con éxito y publicó el índice `sha256:ac7e1c9f032cbb42ef74591757f5dab60e588064df964618e2d27b1d150d0ad9` para tags SHA y `latest`.
- Run `39440320698`, job `118689249438`, falló inmediatamente después con exit 255 en la captura `docker buildx imagetools inspect ... | awk ... { print $2; exit }`, mientras `set -o pipefail` estaba activo. La inspección local del tag confirma que el índice OCI sí contiene digest y plataformas amd64/arm64. El patrón de salida temprana de `awk` puede cerrar el pipe antes de que Buildx termine; la corrección debe consumir y parsear la salida estructurada completa para evitar SIGPIPE y validar el digest explícitamente.
- El usuario autorizó corregir, hacer push y fusionar esta remediación solo tras CI verde. No omitir reglas de branch protection ni usar bypass; si un gate requerido no está disponible, dejar el PR sin fusionar e informar el bloqueo.

### Checklist de esta remediación

- [x] Abrir PR #58 correctiva Draft contra `master` con esta spec antes de implementar.
- [x] Añadir pruebas deterministas para extraer un digest OCI válido y rechazar JSON/digest inválido.
- [x] Cambiar la extracción y comparación de digests del workflow a JSON estructurado consumido por completo; quitar el pipe `awk` con salida temprana.
- [x] Verificar pruebas del helper y contrato del workflow (9/9), `pnpm run test:config` (109/109), `node scripts/check-workflows.mjs` (6 workflows), `actionlint` en CI/publicación, parser contra el tag público de GHCR y `git diff --check`.
- [x] CI de la PR #58 verde (run `39443692279`, 11/11 jobs); CodeQL y sus dos análisis pasan; PR lista y `mergeStateStatus=CLEAN`.
- [ ] Fusionar por squash normal, sin bypass.
- [ ] Observar el run post-merge de publicación GHCR: tags SHA/`latest` con digest común, plataformas amd64/arm64 y smokes nativos verdes.
- [ ] Dejar limpios los cambios locales propios y retirar solo el worktree temporal de esta remediación.

## Remediación correctiva autorizada

- (Histórico, supersedido por la autorización del 2026-10-20 arriba) La PR correctiva #55 se abrió en Draft contra `master`; implementación publicada como `2908b1a`. Se fusionó el 2026-10-19; CI de implementación pasó 11/11 en el run #838 (`b0631f8`).
- Incidencia de entrega: el commit spec-only `ca93ca1` llegó a `master` porque la rama nueva heredó `origin/master` como upstream y el push sin refspec explícito resolvió ese destino. Ese commit modifica solo este archivo; el fix de workflow/código no se incluyó. No se reescribirá historia; el código restante se publicará únicamente en la PR correctiva.
- Criterios de aceptación de esta corrección:
  - [ ] La compilación de cada arquitectura publicada corre en runner nativo, sin QEMU.
  - [ ] El manifest OCI SHA y `latest` incluyen `linux/amd64` y `linux/arm64`, comparten digest verificado y pasan la comprobación de plataformas.
  - [ ] Se ejecuta smoke de pull, arranque y health/API en cada runner nativo contra la imagen publicada.
  - [x] Las pruebas deterministas cubren runners, montaje/verificación del manifest, tags y smokes; no se publica desde pull requests. `node --test scripts/ci-delivery-workflows.test.mjs` (4/4) y `pnpm run test:config` (104/104).
  - [x] CI de la PR correctiva pasa todos los jobs requeridos: run #838, 11/11 jobs; smokes arm64/amd64 y los cuatro shards E2E pasaron.
  - [ ] Image publish en `master` se verifica tras integrar la PR correctiva.

## Decisiones de seguridad y entrega

- Para cada PR, incluidos forks y cualquier rama base, ejecutar los checks existentes y compilar la imagen sin publicar a ningún registry. Build y smoke no reciben permisos de escritura de packages, credenciales de WebAPI/proveedor IA ni tokens privados.
- La exportación de cache BuildKit es best-effort: los builds no fallan si un evento de bajo privilegio no puede guardar cache. No ampliar permisos de cache para forks.
- El smoke del contenedor usa solo datos sintéticos/DB efímera; comprueba arranque, health/API HTTP y contenido estático servido por la imagen. No llama proveedores externos.
- La publicación se limita a un `push` en `master`, con permisos mínimos (`contents: read`, `packages: write` solo en el job publicador), y crea tags inmutables por SHA más `latest`. El nombre GHCR se normaliza a minúsculas.
- Tras publicar, consultar el manifest y hacer pull/arranque/health smoke de la imagen GHCR real. Comprobar ambas plataformas declaradas; no afirmar una verificación que no se ejecutó.
- Mantener el PR Draft hasta que los gates y el diff hacia `master` se hayan validado. Luego convertir en ready y usar squash, el único método habilitado por el repositorio. No mergear con checks pendientes/rojos.

## Checklist de aceptación

- [x] Publicar este contrato (`6c313df`) y enlazarlo en el cuerpo del PR #47 Draft antes de implementar.
- [x] Hacer que `pull_request` ejecute CI para cualquier base y ante `opened`, `reopened`, `synchronize`, `ready_for_review` y `edited`; se verificó el evento `edited` al retargetear a `master` y el run 807 completó verde.
- [x] Añadir una prueba determinista del contrato del workflow: triggers sin filtro de base, build de PR sin push/credenciales, publisher solo en `master`, y permisos GHCR mínimos. `pnpm run test:config`: 104/104.
- [x] Reemplazar `npm ci` por una instalación/build reproducible con workspace y lockfile pnpm; incluir `.dockerignore` y dependencias de compilación necesarias sin cargarlas a producción. Docker build `linux/amd64` y `linux/arm64` pasaron localmente.
- [x] Para cada PR, compilar y ejecutar smoke de la imagen en `linux/amd64` y `linux/arm64`; usar runtime efímero y validar health, API y app estática. Run #807 pasó ambas arquitecturas en el PR #47.
- [ ] Publicar cada plataforma en un runner nativo, ensamblar los tags GHCR SHA y `latest`, comprobar el índice OCI y ejecutar smoke contra la imagen publicada en ambas arquitecturas nativas.
- [x] Pasan `make ci-yaml`, `make ci-ui`, `make ci-e2e-types`, `pnpm run test:config` (104/104), `actionlint` y `git diff --check`.
- [x] Docker build y runtime smoke local en `linux/amd64` y `linux/arm64`: `/health`, `/api/health`, HTML, ruta protegida del asistente (401 sin token) y `HEALTHCHECK=healthy`.
- [x] Pre-push completo verde en `5ba77b4`: formato, UI, build, E2E typecheck, configuración, cliente y servidor.
- [x] El run real de CI del PR termina verde en la base `master`: run #807, 11/11 jobs verdes, incluidas 4 shards E2E y full-stack.
- [x] Revisar el diff ampliado y retargetear el PR existente a `master`; conservar explícito el alcance adicional en el cuerpo del PR.
- [x] Fusionar el PR #47 existente a `master` tras CI verde: merge `184784b170698f06e047bd8ff985c6f562b69700`; CI de push `39249240520`, 11/11 jobs.
- [ ] Verificar en vivo el manifest, tags, digest y arranque de la imagen GHCR publicada; el primer intento falló antes de publicar.
- [ ] Registrar resultados finales, limitaciones, commits y estado del working tree.

## Fuera de alcance

No habilitar IA real ni enviar prompts desde CI. No crear cuentas/secretos de proveedores. No tocar bases de datos habituales, cambiar dependencias de la app, hacer push directo a `master`, omitir branch protection, forzar pushes ni modificar gates funcionales ajenos.

## Evidencia local — 2026-10-19

- `node scripts/check-workflows.mjs` valida los 6 workflows; `actionlint` valida `.github/workflows/ci.yml` y `.github/workflows/publish-ghcr.yml` sin incidencias.
- `pnpm run test:config`: 104/104. Incluye 12 pruebas de smoke/plataformas/contrato de entrega.
- PR #55: `node --test scripts/ci-delivery-workflows.test.mjs` (4/4), `pnpm run test:config` (104/104), `node scripts/check-workflows.mjs` (6 workflows), `actionlint` para CI/publicación y `git diff --check` pasan. Hook pre-push completo para `2908b1a` pasó: formato, UI, build, E2E typecheck y suites. CI remoto #838 pasó 11/11 jobs; publicación nativa y smoke contra GHCR siguen pendientes de integración en `master`.
- Remediación del publicador validada localmente: `node --test scripts/ci-delivery-workflows.test.mjs` (4/4), `pnpm run test:config` (104/104), `node scripts/check-workflows.mjs` (6 workflows) y `go run github.com/rhysd/actionlint/cmd/actionlint@v1.7.12 .github/workflows/ci.yml .github/workflows/publish-ghcr.yml` pasan. El nuevo flujo aún requiere verificación real de GHCR tras push.
- `make ci-yaml`, `make ci-ui` (266 ficheros, 21 reglas) y `make ci-e2e-types` pasan. El commit `05c8dd3` sustituyó targets no invocables con dos puntos (`ci:yaml`, `ci:ui`, `ci:e2e-types`) por targets con guion.
- `docker build --platform linux/amd64 --tag hogaria-ci:pr47-final-amd64 .` y equivalente `linux/arm64` completan; ambas imágenes ejecutan el smoke anterior y llegan a `HEALTHCHECK=healthy`. DB está en tmpfs y JWT es aleatorio; ambos contenedores se eliminaron.
- Pre-push completo en `5ba77b4`: `node scripts/check-push-format.mjs` (3 rutas), `pnpm run check:ui` (266/21), `pnpm run build` (éxito, advertencias existentes), `pnpm run typecheck:e2e`, y `pnpm run test` (config 104/104, cliente 1709/1709 con 90,62/80,96/91,73/93,18 % S/B/F/L; servidor 2082 pasados, 1 omitido). Duración del hook: 102 s.
- Retarget y revisión del diff a `master` completados. Run #807 (`5ba77b4`) terminó verde con 11/11 jobs: instalación, amd64/arm64 build+smoke, typecheck, server coverage, producción, 4 shards E2E y full-stack. Falta publicar/pullar GHCR y validar el artefacto publicado. `ing.json` es una respuesta de datos seed genéricos (20/69 ingredientes; un ID opaco de usuario/hogar, sin notas, imágenes, email ni credenciales) y no tiene referencias en el código. No se ha llamado a WebAPI ni a un proveedor IA en CI/local smoke.

## Incidencia vigente — CI del PR #72 (2026-11-04)

El run [#1141](https://github.com/juanjoGonDev/HogarIA/actions/runs/41877339875) falló en `Install & warm caches` y en ambos smokes de contenedor. El merge temporal del PR combinó la actualización de `hono` a `4.13.16` en la base `master` con `4.13.14` en `server/package.json` y `pnpm-lock.yaml` de la rama. La instalación congelada rechazó el desacuerdo; los dos fallos Docker repiten la misma causa. No es un fallo de tests ni de runtime.

### Criterios de corrección

- [x] Alinear `server/package.json` y `pnpm-lock.yaml` con la versión de `hono` de la base actual; no desactivar `--frozen-lockfile` ni bajar la versión de la base.
- [x] Verificar instalación local con lockfile congelado y revisar que el diff de lockfile solo contiene cambios necesarios para esa alineación.
- [x] Ejecutar CI nuevo del PR #72 y comprobar que instalación, smokes `amd64`/`arm64` y el resto de gates dejan de fallar por `ERR_PNPM_OUTDATED_LOCKFILE` (run `41909284726`: instalador y smokes verdes; el fallo E2E posterior está descrito abajo).

**Evidencia local:** `pnpm install --lockfile-only --frozen-lockfile --ignore-scripts` pasó; el diff queda limitado a Hono `4.13.14` → `4.13.16` en manifiesto, importers, resolución y snapshots. No se modificó `node_modules`.

### Hallazgo del run #1146 — 2026-11-04

Run #1146 (`41894912465`, commit `1589a83d`) pasó instalación congelada, smokes de contenedor `amd64`/`arm64` y resto de gates salvo shard E2E 2. Fallaron cinco pruebas por `getByRole('tab', { name: 'Ajustes' })`, que coincidía tanto con «Ajustes» como con «Ajustes IA»; no era una regresión funcional. Se cambió el locator a `exact: true` en `confirm-dialog.spec.ts`, `household-action-ack.spec.ts`, `household-icon-consistency.spec.ts` y `household.spec.ts`.

- [x] Reproducir los cinco strict-locator failures y validar corrección en las cuatro suites afectadas: `node scripts/run-isolated-playwright.mjs --project=chromium --forbid-only tests/e2e/confirm-dialog.spec.ts tests/e2e/household-action-ack.spec.ts tests/e2e/household-icon-consistency.spec.ts tests/e2e/household.spec.ts` — 20/20 pasan.
- [x] Confirmar run remoto completo verde tras publicar los fixes: run `41916635303`, head `6015d7a2`, 11/11 jobs; smokes amd64/arm64 y cuatro shards E2E verdes. CodeQL `41916547240` también pasó ambos análisis. PR #72 sigue Draft.

### Hallazgo del run #41909284726 — 2026-11-04

El run terminó con fallo en los shards E2E 1 y 4; instalación, smokes `amd64`/`arm64`, full-stack, servidor, typecheck y build pasaron. Ocho pruebas fallaban porque, después de marcar un producto como comprado, la nueva pregunta de ubicación queda correctamente modal y bloquea interacciones posteriores. Una era `account.spec.ts`; siete eran de lista, ciclo de vida, orden o sugerencias. No es un fallo del flujo de compra: las pruebas omitían contestar la pregunta.

Corrección publicada en `7990cd35`: helper E2E `skipOptionalShoppingLocationPrompt`, que exige el aviso y elige «Ahora no» en pruebas ajenas a ubicación; las pruebas de ubicación conservan sus aserciones. Verificado localmente: suites Chromium focales (42 pasaron, 3 omitidas), full-stack dinero/presupuesto (4 pasaron), Prettier, `typecheck:e2e` y hook pre-push completo (configuración 146, cliente 1837, servidor 2260; 1 omitido). El run final `41916635303`, head `6015d7a2`, pasó los 11 jobs; CodeQL `41916547240` pasó ambos análisis.

## Hallazgo del CI del PR #72 — 2026-11-26

Los runs `45875190646` y `45875336322` fallaron por la misma causa en dos áreas distintas. El job `Install & warm caches` rechazó `pnpm install --frozen-lockfile`; ambos builds de contenedor fallaron en el mismo paso congelado del Dockerfile. El manifiesto de `server/package.json` del merge temporal (base `e88336a5`) pide siete versiones distintas de las declaradas por el importador `server` de `pnpm-lock.yaml`: `@hono/node-server`, `better-sqlite3`, `hono`, `@typescript-eslint/eslint-plugin`, `@typescript-eslint/parser`, `@vitest/coverage-v8` y `vitest`. No es un fallo de runtime ni de los tests E2E. No desactivar el lockfile congelado.

### Criterios de corrección vigentes

- [x] Alinear `server/package.json` de la rama y `pnpm-lock.yaml` con el manifiesto de la base `master` que usa CI; conservar `--frozen-lockfile`.
- [x] Ejecutar `pnpm install --frozen-lockfile` localmente y confirmar que el diff del lockfile solo resuelve las discrepancias reportadas.
- [x] Confirmar que las imágenes `amd64` y `arm64` completan build y smoke con la instalación congelada.
- [x] Obtener un run remoto nuevo del PR #72 con instalación, ambos smokes y todos los demás jobs requeridos verdes.

**Evidencia local (2026-11-26):** `server/package.json` coincide con `origin/master` (`git diff origin/master -- server/package.json` vacío); se reprodujo el `ERR_PNPM_OUTDATED_LOCKFILE` exacto al aplicar los pins del merge de CI, y el lockfile se regeneró sin scripts. `pnpm install --frozen-lockfile --lockfile-only --ignore-scripts` pasó. Instalación real aislada: workspace temporal con los tres manifests y lockfile, `pnpm install --frozen-lockfile --ignore-scripts` instaló 1043 paquetes con pnpm 10.15.0; el directorio temporal se eliminó. El diff queda limitado a los siete pins de server y resoluciones transitivas de esos paquetes (Hono, better-sqlite3, typescript-eslint y Vitest); no cambia el importador del frontend.

**Evidencia remota (2026-11-26):** run [45878848795 (#1352)](https://github.com/juanjoGonDev/HogarIA/actions/runs/45878848795), commit `3c5432e4`, completado con éxito (11/11 jobs): instalación frozen, builds y smokes de contenedor amd64/arm64, pruebas de servidor, typecheck, build de producción, full-stack y los cuatro shards E2E.

### Hallazgo del run #1354 — 2026-11-26

El run [45882536558 (#1354)](https://github.com/juanjoGonDev/HogarIA/actions/runs/45882536558), en `6d07c681`, completó instalación, smokes de contenedor y los demás jobs, pero falló `E2E Tests (shard 1)`. El resumen del job atribuye fallos a `ai-provider-queue.spec.ts` (el orden esperado tras el movimiento con teclado no se reflejó y la aserción de foco falló) y a `auth-onboarding-icons.spec.ts` (el selector del icono SVG de onboarding obtuvo cero elementos).

### Criterios correctivos

- [x] Contrastar el run fallido con Playwright aislado: el icono existe en el template; el test lo detectó 3/3 veces tras cambiar el conteo instantáneo por `toHaveCount(1)` con autoespera. La pérdida de foco de cola se reprodujo en 2/3 repeticiones al comprobarlo explícitamente. El orden ya aparecía en SQLite y `document.activeElement` era el botón de diagnóstico del mismo producto; el código confirma que, tras el PATCH, `saveOrder()` programa `restoreFocus()` en `requestAnimationFrame`, que prioriza el primer botón habilitado del job. Esto apunta a que el test iniciaba el segundo movimiento antes de que acabara la restauración de foco del arrastre.
- [x] Mantener la aserción del icono SVG (cantidad exacta 1) y hacer que espere el render; E2E Chromium repetido: 3/3 pasan, sin relajar cobertura.
- [x] Sincronizar el E2E de cola con la finalización del foco restaurado por el arrastre antes de enfocar el botón «subir»; conservar la comprobación de habilitado, foco, movimiento por Enter, orden persistido y foco final. E2E Chromium aislado con `--repeat-each=3`: la prueba de cola pasa 3/3.
- [x] Ejecutar las pruebas afectadas en aislamiento: 6/6 repeticiones focales (cola 3/3, icono 3/3). CI [45890876833 (#1359)](https://github.com/juanjoGonDev/HogarIA/actions/runs/45890876833) pasó 11/11 jobs en `764067a9`; conservar el PR en Draft.
- [x] Verificar el commit documental `eab195fa`: CI [45893533271 (#1361)](https://github.com/juanjoGonDev/HogarIA/actions/runs/45893533271) pasó 11/11 jobs.

**Evidencia local aislada (2026-11-26):** la suite `auth-onboarding-icons.spec.ts` pasó 3/3 antes del cambio y el test del icono pasó 3/3 con `toHaveCount(1)` tras el cambio. El test de cola pasó una vez antes de cambiarlo; al forzar la comprobación de foco, tres repeticiones devolvieron 1 pasada y 2 fallidas después de `focus()`. En ambas, `document.activeElement` era `copy-diagnostic` del job: el test leía SQLite antes de terminar la respuesta del PATCH y el `requestAnimationFrame` de restauración. El test ahora espera el anuncio accesible del reordenado, el siguiente frame y el foco en el mismo job antes de activar «subir». Repetición conjunta final: 6/6 (cola 3/3, icono 3/3), 32,3 s. El runner usó SQLite bajo `%TEMP%`, confirmó cierre de sus puertos y eliminó artefactos; no se tocó DevBar ni proveedor externo.

### Fallo reciente del hook pre-push — 2026-11-26

El primer pre-push del commit local `ced191f8` falló solo en `server/src/config/database.spec.ts`: el test «elige al admin elegible más antiguo en hogares legacy de forma estable e idempotente» excedió el timeout predeterminado de 5 s (5,711 ms) dentro de la suite paralela. No falló ninguna aserción ni se detectó acceso a datos persistentes. El test ejecuta dos inicializaciones completas con migraciones históricas; un test vecino de la misma inicialización ya fija 30 s por el coste de migraciones bajo carga paralela.

#### Criterios correctivos

- [x] Dar un timeout explícito de 30 s al test de migración/reinicio, coherente con el test vecino, y explicar la carga que cubre. El test focal pasó 1/1 (0,878 s); tras el cambio, la suite completa de servidor pasó 127 ficheros / 2.260 tests, 1 omitido.
- [x] Enmendar el commit local como `fb7e536a` e intentar el hook pre-push completo antes de push, sin saltar hooks. PASS · 98,56 s; formato (7 rutas), UI (278 ficheros/21 reglas), build, E2E typecheck y `test:config`/cliente/servidor; servidor 2.260 pass, 1 skip.
- [ ] Gate remoto del commit `fb7e536a`: run #1362 [45896836456](https://github.com/juanjoGonDev/HogarIA/actions/runs/45896836456) fue cancelado; el run [45897463409 (#1363)](https://github.com/juanjoGonDev/HogarIA/actions/runs/45897463409) está en curso. Esperar 11/11 jobs y conservar Draft.

## Lint obligatorio en CI — 2026-12-26

El lint solo se ejecutaba a mano: el script del servidor dejó de funcionar con ESLint 9 y ningún check lo detectó.

- [x] El job `Type Check` ejecuta `pnpm run lint` (servidor y web) tras las reglas de UI.
- [x] `pnpm run lint` pasa en local sobre `master` (32 s); `check-workflows` y `test:config` pasan.

## Dependabot no rompe `master` — 2026-12-26

Los PR de dependabot creados desde `/server` cambian `server/package.json` sin `pnpm-lock.yaml` (#86–#96), mientras que los creados desde `/` sí lo actualizan (#38, #54). Como las reglas de `master` no exigen checks, `gh pr merge --auto` los fusionó con `Install & warm caches` en rojo y todos los PR posteriores fallaron al instalar.

- [x] Hay una sola entrada npm, en `/`, que cubre el workspace completo y conserva los grupos existentes.
- [x] El workflow espera al CI del commit exacto antes de aprobar y fusionar; si no termina en `success`, falla sin hacer ninguna de las dos cosas.
- [x] Las actualizaciones mayores siguen siendo manuales.
- [ ] Un PR real de dependabot posterior al merge incluye `pnpm-lock.yaml` y se fusiona solo con el CI en verde.

Evidencia: `node --test scripts/ci-delivery-workflows.test.mjs` (8/8; las dos nuevas fallaban antes), bucle de espera ejecutado con respuestas simuladas (éxito, fallo y cancelado), `actionlint` y `check-workflows` sin incidencias.
