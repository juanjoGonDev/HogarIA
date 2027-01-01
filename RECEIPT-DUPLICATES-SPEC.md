# Tickets duplicados

Si alguien sube dos veces el mismo ticket y confirma ambos, el inventario y los precios se duplican. Hoy solo se juntan las líneas repetidas dentro de un mismo ticket.

Lo decide el servidor comparando datos, sin preguntar a la IA.

## Cuándo avisa

| Momento         | Qué compara                                     | Qué pasa                                                                         |
| --------------- | ----------------------------------------------- | -------------------------------------------------------------------------------- |
| Al subirlo      | Los bytes de los archivos, contra los del hogar | No se guarda ni se lee. Se pregunta si es el mismo o se sube de todas formas     |
| Tras la lectura | Fecha, total, tienda y productos                | La ficha enseña el parecido en % y el ticket anterior: «Es el mismo» o «Es otro» |

## Parecido

| Dato             | Peso |
| ---------------- | ---- |
| Mismo día        | 35   |
| Mismos productos | 35   |
| Mismo total      | 20   |
| Misma tienda     | 10   |

- Avisa desde el 80 %. Un dato que falta en uno de los dos no cuenta y el resto se reparte su peso.
- Productos: la parte que coincide por nombre o por precio, lo que sea mayor. La IA puede escribir el mismo producto de dos maneras.
- Una compra idéntica otro día no avisa: nunca pasa del 65 %.
- Se compara con tickets confirmados y con los que se subieron antes y siguen por revisar, siempre del mismo hogar.

## Qué se puede hacer

- «Es el mismo»: se archiva. No llega al inventario, a los precios ni a las estadísticas. Sale en el historial como «Duplicado» y se puede recuperar.
- «Es otro»: no vuelve a avisar y se confirma con normalidad.
- El servidor no deja confirmar un ticket con el aviso sin contestar, aunque la petición no venga de la pantalla.
- Un archivo que falló o se paró se puede volver a subir sin aviso.

## Fuera de alcance

- Detectar un duplicado cuando la IA lee mal la fecha: una compra repetida otro día sería indistinguible.
- Revisar los tickets ya confirmados.

## Criterios

- [x] Subir el mismo archivo dos veces avisa antes de usar la IA y deja elegir.
- [x] Otra foto del mismo ticket se detecta tras leerla; otra compra del mismo día o de otro día, no.
- [x] Archivar no toca inventario, precios ni estadísticas, y se puede deshacer.
- [x] No se confirma un posible duplicado sin contestar al aviso.
- [x] Un ticket de otro hogar nunca se compara ni se menciona.
- [x] Usable en móvil y escritorio, en español e inglés.
