# La app se maneja como una app de Android

Auditoría de las 30 secciones en móvil (390 × 844) y escritorio (1440 × 900), con 34 productos en el inventario y 20 artículos en la lista.

## Lo que falla

| Sección                                              | En móvil, antes                                                                                   |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Todas                                                | Mantener pulsado un botón o una fila selecciona su texto                                          |
| Inventario                                           | La primera fila empieza al 75 % de la pantalla; la paginación está a 3 pantallas                  |
| Catálogo, categorías y productos                     | Ayuda de tres líneas y botones apilados; la paginación está a 2 pantallas                         |
| Caducidades                                          | Ayuda de tres líneas, botón y resumen en dos filas antes de la lista                              |
| Historial y actividad de IA                          | Cuatro filas de filtros antes del primer resultado                                                |
| Todas                                                | 41 parejas de controles vecinos con distinto alto, esquina o centro; margen superior de 8 a 36 px |
| Calendario, lista y planificación (escritorio)       | El botón del asistente tapa «Terminar compra» y «Continuar»; las kcal tapan el número del día     |
| Lista de la compra, recetas, calendario, formularios | Correcto: acciones fijas abajo y formularios ya repartidos en pestañas o pasos                    |

## Qué cambia

- **Tacto:** en pantallas táctiles el texto de la interfaz no se selecciona. Sí se puede copiar lo que se lee o se escribe: párrafos, campos, peticiones a la IA y código. Al pulsar se nota, sin el destello azul del navegador.
- **Tablas:** buscar y filtrar se quedan fijos arriba y la paginación, el total y los resultados por página, abajo. Solo se mueven las filas. Se hace en la tabla compartida, sin scroll anidado: el dedo siempre mueve la misma página.
- **Cabeceras:** una sola fila de acciones por pantalla. En móvil, lo secundario se queda en icono con nombre accesible y se oculta la ayuda larga; en escritorio sigue visible.
- **Historiales:** buscar y un botón «Filtros» en una fila; el resto se despliega. El botón dice cuántos hay puestos.

- **Medidas:** todo control con caja mide 44 px de alto y tiene la esquina `--radius-lg`. En móvil el contenido empieza a 16 px de la barra y de los lados. Las barras fijas dejan hueco al botón del asistente con `--assistant-clearance`.

## Decisiones

- Se mantiene el menú lateral; no hay navegación inferior.
- El calendario del móvil sigue a sangre: la rejilla necesita el ancho entero.
- Las kcal del día se ocultan en columnas de menos de 130 px; la vista de día las mantiene.
- Si las columnas no caben (inventario y productos a 1280 px), la tabla conserva su desplazamiento horizontal y ofrece ordenar y filtrar en un botón junto al buscador.
- No se añaden menús de tres puntos donde queda una sola acción secundaria: un icono cuesta un toque menos.

## Criterios

- [x] En táctil, pulsar o mantener pulsado un botón, pestaña o fila no selecciona texto; los campos y los textos largos sí.
- [x] Con la lista a medias, buscar, filtrar, página siguiente, total y resultados por página están a la vista en inventario, catálogo, categorías y productos, en móvil y escritorio.
- [x] La primera fila del inventario empieza antes del 55 % de la pantalla del móvil.
- [x] Los historiales enseñan resultados sin desplazar y sus filtros siguen funcionando.
- [x] El tabulador recorre cada pantalla en el orden en que se lee.
- [x] Nada desborda a 320 px y los controles táctiles miden 44 px.
- [x] Dos controles vecinos con caja miden lo mismo de alto, están centrados y comparten esquina (tolerancia de 1 px) en todas las secciones, en móvil y escritorio.
- [x] En móvil todas las secciones salvo el calendario empiezan a 16 px de la barra, y nada fijo queda debajo del asistente.

## Evidencia

- `tests/e2e/ui-mobile-audit.spec.ts`: tablas, selección táctil, tabulador y medidas, en móvil y escritorio.
- `tests/e2e/history.spec.ts` y `history-list.component.spec.ts`: filtros plegados y su contador.
