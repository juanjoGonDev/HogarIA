# Acceso y cambio de perfiles demo

**Estado:** Draft — contrato acordado antes de implementar.
**Rama/PR:** `feat/calendar-recipe-cooking` / #72 Draft.

## Objetivo

En `/auth/demo`, listar las cuentas sintéticas presentes en la base demo, mostrar sus características guardadas y permitir entrar en cualquiera de ellas sin pedir ni mostrar contraseñas. Elegir otro perfil debe sustituir la sesión actual y cargar el hogar de ese perfil.

## Fuente vigente

- `scripts/ai-persona-seeds.mjs`: diez personas sintéticas en cuatro hogares, con nombres, roles, niveles de cocina, objetivos, alergias, gustos y módulos.
- `server/src/utils/taste-profile.ts`: la API conserva nivel, módulos, gustos, alergias, notas y objetivos en el perfil. Dieta, picante y ración de los fixtures están en notas libres, no son campos estructurados.
- `server/src/routes/auth.routes.ts`: login existente valida correo/contraseña y emite access/refresh tokens; `sanitizeUser` excluye `password_hash`.
- `server/src/config/demo-mode.ts`: modo demo limitado a `.tmp/ai-persona-demo/hogaria.sqlite`.
- `scripts/run-ai-persona-demo-app.mjs`: el launcher de la app demo crea API/UI loopback y debe propagar la marca explícita de ejecución demo al servidor.
- `frontend/src/app/features/auth/auth.routes.ts`, `frontend/src/app/core/services/auth.service.ts` y `frontend/src/app/core/services/household.service.ts`: rutas públicas de autenticación, almacenamiento de sesión y carga/validación del hogar activo.

## Decisiones

- La selección automática reemplaza el listado de contraseñas: no exponer emails, hashes, claves WebAPI ni contraseñas en esta pantalla o en la API.
- La API solo reconoce cuentas `ai-*` de `hogaria.test`; nunca ofrece bypass genérico de login.
- El acceso está disponible únicamente en la ejecución demo con las dos marcas `HOGARIA_DEMO_MODE=1` y `HOGARIA_DEMO_RUN=1`, la ruta exacta de DB gestionada y entorno distinto de producción. La prueba Playwright usa un permiso de prueba explícito y una SQLite temporal aislada; no se usa ni se resetea la DB demo persistente.
- Iniciar perfil sin sesión y cambiar desde otro perfil usan el mismo método de sesión. El token nuevo sustituye al anterior; antes de navegar se revalidan memberships y hogar activo para no conservar contexto del usuario anterior.
- La tabla muestra valores que realmente devuelve el perfil persistido: hogar, tamaño, rol, nivel, objetivos, alergias, gustos, módulos y notas. No se parsean las notas libres para fingir campos tipados.
- Escritorio usa tabla; en móvil cada fila se adapta sin scroll horizontal de página. Se conserva el shell y los tokens visuales existentes.

## Criterios de aceptación

- [ ] `GET /api/auth/demo/profiles` lista las cuentas sintéticas del DB demo y solo devuelve datos de presentación seguros; fuera del modo demo responde como recurso no disponible.
- [ ] `POST /api/auth/demo/profiles/:id/login` emite la sesión normal para un perfil listado; rechaza usuarios ajenos, IDs inexistentes y llamadas fuera del modo permitido.
- [ ] `/auth/demo` carga lista, hogar/rol y características sin mostrar credenciales; ofrece estado de carga, vacío, error y acceso normal al login si la demo no está habilitada.
- [ ] Elegir otro perfil reemplaza el usuario/tokens en memoria y almacenamiento, refresca memberships/hogar y termina en el dashboard; el perfil actual se identifica y no provoca una sesión duplicada.
- [ ] Controles accesibles con teclado, foco y nombres; botones no repiten acción durante la carga; textos y valores traducidos ES/EN.
- [ ] Playwright real con DB temporal comprueba listado, datos de perfil y cambio de sesión entre dos hogares, tanto si se empieza desconectado como desde un perfil ya autenticado.
- [ ] Validación responsive PC/móvil, 320 px mínimo y breakpoints usados; documentar dimensiones/scroll y capturas sintéticas comparables en `.e2e-screenshots/demo-profiles/`.
- [ ] Tests API/unitarios, build, `check:ui` y gates requeridos por la spec pasan; cobertura del alcance ≥70 % statements, ramas, funciones y líneas.

## Evidencia

- Registrar comandos y resultados al completar cada casilla. Mantener esta spec y el PR en Draft mientras queden criterios sin verificar; no mergear.
