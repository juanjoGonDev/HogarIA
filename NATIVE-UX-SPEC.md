# La app se maneja como una app de Android

Auditoría de las 30 secciones en móvil (390 × 844) y escritorio (1440 × 900), con 34 productos en el inventario y 20 artículos en la lista.

## Lo que falla

| Sección                                              | En móvil, antes                                                                  |
| ---------------------------------------------------- | -------------------------------------------------------------------------------- |
| Todas                                                | Mantener pulsado un botón o una fila selecciona su texto                         |
| Inventario                                           | La primera fila empieza al 75 % de la pantalla; la paginación está a 3 pantallas |
| Catálogo, categorías y productos                     | Ayuda de tres líneas y botones apilados; la paginación está a 2 pantallas        |
| Caducidades                                          | Ayuda de tres líneas, botón y resumen en dos filas antes de la lista             |
| Historial y actividad de IA                          | Cuatro filas de filtros antes del primer resultado                               |
| Lista de la compra, recetas, calendario, formularios | Correcto: acciones fijas abajo y formularios ya repartidos en pestañas o pasos   |

## Qué cambia

- **Tacto:** en pantallas táctiles el texto de la interfaz no se selecciona. Sí se puede copiar lo que se lee o se escribe: párrafos, campos, peticiones a la IA y código. Al pulsar se nota, sin el destello azul del navegador.
- **Tablas:** buscar y filtrar se quedan fijos arriba y la paginación, el total y los resultados por página, abajo. Solo se mueven las filas. Se hace en la tabla compartida, sin scroll anidado: el dedo siempre mueve la misma página.
- **Cabeceras:** una sola fila de acciones por pantalla. En móvil, lo secundario se queda en icono con nombre accesible y se oculta la ayuda larga; en escritorio sigue visible.
- **Historiales:** buscar y un botón «Filtros» en una fila; el resto se despliega. El botón dice cuántos hay puestos.

## Decisiones

- Se mantiene el menú lateral; no hay navegación inferior.
- No se añaden menús de tres puntos donde queda una sola acción secundaria: un icono cuesta un toque menos.

## Criterios

- [ ] En táctil, pulsar o mantener pulsado un botón, pestaña o fila no selecciona texto; los campos y los textos largos sí.
- [ ] Con la lista a medias, buscar, filtrar, página siguiente, total y resultados por página están a la vista en inventario, catálogo, categorías y productos, en móvil y escritorio.
- [ ] La primera fila del inventario empieza antes de la mitad de la pantalla del móvil.
- [ ] Los historiales enseñan resultados sin desplazar y sus filtros siguen funcionando.
- [ ] El tabulador recorre cada pantalla en el orden en que se lee.
- [ ] Nada desborda a 320 px y los controles táctiles miden 44 px.
