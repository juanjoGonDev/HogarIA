# Rediseño móvil unificado

- Estado: en curso (2026-12-29).
- Objetivo: que HogarIA se use en el teléfono como una app nativa, con un único patrón por tipo de pantalla. El escritorio conserva su disposición y hereda los mismos componentes.
- Decisión del usuario: se mantiene el menú lateral, sin barra inferior. Se conservan paleta, tipografía, tokens y componentes compartidos.

## Punto de partida medido

`tests/e2e/ui-mobile-audit.spec.ts` recorre 28 pantallas con datos sintéticos a 390×844 y 1440×900. A 390 px:

| Pantalla           | Pantallas de scroll | Controles menores de 44 px |
| ------------------ | ------------------- | -------------------------- |
| Productos          | 9,1                 | 57                         |
| Catálogo           | 6,2                 | 24                         |
| Inventario         | 5,0                 | 17                         |
| Categorías         | 4,8                 | 36                         |
| Ficha de artículo  | 3,3                 | 4                          |
| Planificación      | 2,3                 | 2                          |
| Calendario         | 2,1                 | 59                         |
| Lista de la compra | 1,4                 | 22                         |

Fallos transversales: el botón flotante de IA tapa «Guardar» y las acciones de fila; dos cabeceras apiladas; tablas convertidas en fichas de casi 300 px; textos sin traducir (`profile.module.*`, `easy`, `unit`).

## Patrones únicos

1. **Barra superior**: menú en las pantallas raíz y flecha de volver en las interiores, título de la pantalla y acciones globales, incluida la IA. El contenido no repite título ni enlace de volver en móvil.
2. **Una tarea por pantalla**: lo secundario va en pestañas, en una hoja o en una pantalla propia. Una sola acción primaria visible.
3. **Listas**: fila compacta con título, detalle y acciones; nunca una ficha «etiqueta: valor».
4. **Hojas**: los diálogos suben desde abajo en móvil, con asa, y se cierran arrastrando.
5. **Formularios**: acciones fijas abajo, siempre en el mismo orden; lo destructivo, separado.
6. **Gestos**: deslizar abre el menú, cierra hojas, actúa sobre filas y cambia de periodo. Todo gesto tiene un control equivalente.
7. **Táctil**: controles de 44 px como mínimo.

## Criterios de aceptación

### Tanda 1 · Base

- [x] La barra superior muestra el título de cada ruta y la flecha de volver en las interiores.
- [x] La IA está en la barra superior en móvil y no tapa contenido en ninguna ruta.
- [x] Los diálogos son hojas inferiores en móvil y se cierran arrastrando, salvo los no cancelables.
- [x] Las tablas compartidas muestran filas compactas en móvil, de 96 px como máximo sin contenido extra.
- [x] No aparecen claves de traducción ni valores internos en Ajustes, Inicio e Inventario.

Evidencia: `mobile-app-shell.spec.ts` (barra, filas y hojas), `main-layout-drawer`, `safe-area-layout`, `modal-shell-geometry`, `pantry-*`, `recipe-*` y `ui-*` en escritorio y móvil. Con la auditoría repetida, Productos pasa de 9,1 a 2,6 pantallas, Catálogo de 6,2 a 2,5, Inventario de 5,0 a 2,5 y Categorías de 4,8 a 2,0.

### Tanda 2 · Inicio, calendario y hogar

- [x] Inicio prioriza lo de hoy: comidas y caducidades antes que las cifras.
- [x] El calendario muestra en móvil una sola vista, con barra de una fila, filtros en hoja y deslizamiento entre periodos.
- [x] Los criterios de planificación se reparten en pasos cortos.
- [x] Hogar separa crear o unirse a otro hogar de la información del hogar.

Evidencia: `run-isolated-playwright.mjs` en `chromium` y `mobile-chrome` (calendario, planificación, hogar, geometría y `mobile-app-shell`): los fallos de la pasada amplia se corrigieron y se repitieron en verde. A 390 px la barra del calendario ocupa como mucho 130 px y a 320 px se permite una fila más.

### Tanda 3 · Recetas, inventario y compra

- [x] Inventario separa existencias y gestión, con las cifras en una fila. Es un solo control hacia
      Caducidades: comparte tipografía con las tarjetas de Inicio, no su relleno.
- [x] Caducidades muestra una lista, sin gráfico y tabla duplicados.
- [x] La ficha de artículo agrupa los datos y lleva la imagen a su pestaña.
- [x] Los formularios de inventario y recetas comparten barra de acciones fija.
- [x] La lista de la compra lleva orden y agrupación a una hoja.

Evidencia: E2E aislada de inventario, recetas y compra en `chromium` y `mobile-chrome`; `ng lint`,
`check-ui`, `ngc` y `typecheck:e2e` sin incidencias; capturas de `ui-mobile-audit` a 390 y 1440 px.

### Tanda 4 · Tickets, cuenta, ajustes y acceso

- [x] Ajustes separa apariencia, avisos y módulos.
- [x] La configuración de IA separa proveedores y funciones.
- [x] Cuenta, preferencias, tickets, registros y acceso siguen los patrones únicos.

Evidencia: E2E de ajustes, IA, registros, cuenta, preferencias y acceso en `chromium` y
`mobile-chrome`; textos en español revisados (tildes) en los diccionarios.

### Cierre

- [x] Ninguna pantalla auditada tiene controles principales menores de 44 px ni desborda a 320, 390, 768 y 1440 px.
- [x] Tema claro y oscuro, teclado, foco y movimiento reducido comprobados.
- [x] Unitarias, E2E, coverage ≥ 70 %, build y lint en verde.
- [x] Capturas comparables de antes y después en móvil y PC.

Evidencia: `ui-mobile-audit.spec.ts` recorre todas las pantallas a 320 (claro), 390 (oscuro) y 768 px
(claro) y falla si algo desborda, se corta, se solapa, baja de 3:1 de contraste o, en teléfono, ofrece
menos de 44 px táctiles. A 1440 px comprueba el desborde. Cobertura del cliente: sentencias 90,11 %,
ramas 80,48 %, funciones 91,85 % y líneas 92,85 % (1957 pruebas).

Decisión de color: los rellenos usan el tono 600 y los textos el 700 de la misma paleta naranja y verde;
en oscuro los tintes y los textos se invierten desde los tokens. El movimiento reducido es global.

E2E: batería completa en `mobile-chrome` con 511 pasadas y 7 fallidas. Seis se corrigieron (tonos
esperados, breakpoint sin registrar y desborde del calendario a 393 px) y pasan en ambos proyectos. La
séptima, `recipe-favorites.spec.ts:59`, no se reprodujo en 8 repeticiones: era una carrera del propio test, corregida (60 de 60 repeticiones). La batería completa de `chromium` y la full-stack las ejecuta el CI.
