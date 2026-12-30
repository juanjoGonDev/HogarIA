# Catálogo de productos, acciones pendientes y logs por hogar

## Problema

Cada tienda imprime un nombre distinto en el ticket y los precios se agrupan por ese nombre. En los datos reales hay
145 productos en 6 tiendas y ninguno con precio en dos. Además, un mismo producto se vende en varios formatos
(0,5 L, 1 L, 6 × 1,5 L) con distinto precio por litro, y hoy el formato no se guarda en ninguna parte.

## Modelo

Cuatro niveles. Cada dato vive en uno solo.

| Nivel            | Tabla                         | Ejemplo                           | Qué guarda                                            |
| ---------------- | ----------------------------- | --------------------------------- | ----------------------------------------------------- |
| Producto         | `products`                    | Agua mineral                      | Nombre genérico                                       |
| Formato          | `product_formats`             | Marca X, 6 × 1,5 L                | Marca, unidades por paquete y contenido de cada una   |
| Nombre en tienda | `product_names`               | «AGUA MIN X 6X1,5» en la tienda A | Cómo lo llama cada ticket y a qué formato corresponde |
| Precio pagado    | `price_observations` (existe) | 2 paquetes, 5,40 €, 3 de enero    | Importe, cantidad, unidad, tienda y fecha             |

```text
products 1 ── n product_formats 1 ── n product_names ··· clave del nombre ··· n price_observations
                                                    └··· clave del nombre ··· n ingredients (existencias)
```

- `products`: `id`, ámbito, `name`, `name_key`. Única por ámbito y `name_key`.
- `product_formats`: `id`, `product_id`, `brand`, `pack_count` (≥ 1), `content_amount` y `content_unit` (`g`, `ml`,
  `unit`). Contenido nulo significa «a granel o sin confirmar». Única por producto, marca, paquete y contenido.
- `product_names`: `id`, ámbito, `name_key`, `store_key` (vacía = cualquier tienda), `label`, `format_id`. Única por
  ámbito, nombre y tienda.
- Ámbito: `household_id` o `user_id`, nunca los dos.
- El contenido se guarda en la unidad base (`g`, `ml`, `unit`), nunca en texto. Kilos y litros son presentación.
- El precio por medida **no se guarda**: se calcula del importe, la cantidad y el formato. Corregir un formato
  corrige todo su histórico.

## Reglas de comparación

1. Contenido comprado = cantidad pagada × paquete × contenido. Si el ticket ya va por peso o volumen, la cantidad
   es el contenido y el formato no interviene.
2. Precio comparable = importe ÷ contenido comprado, en €/kg, €/l o €/unidad según cómo se mide lo comprado; el producto no fija una magnitud.
3. Cada combinación de tienda y formato es una oferta, con su último precio. Se ordenan por precio comparable, y
   cada una enseña también lo que cuesta el paquete: 6 × 1,5 L puede ganar por litro y costar más al pagar.
4. Una oferta sin contenido confirmado sale aparte, con la acción de completar el tamaño. Nunca gana ni pierde.
5. Solo hay «más barato» con al menos dos ofertas comparables.
6. Peso, volumen y unidades no se convierten entre sí.

## Quién decide

- La IA propone producto, marca, paquete y contenido leyendo el ticket. El contenido solo si está impreso: no lo
  deduce. Reutiliza los productos que ya existen.
- Al confirmar el ticket, cada propuesta pasa a Acciones pendientes. No se une nada en silencio. Sustituye a la idea
  inicial de confirmarlo dentro de la revisión del ticket.
- En la ficha del artículo se corrige el producto y el tamaño, o se separa un nombre, sin pasar por la IA.
- Un nombre ya decidido usa lo decidido, no lo que diga la IA. Primero se busca el nombre en esa tienda y después
  en cualquiera.
- Los artículos y sus existencias no se fusionan. Separar un nombre no cambia existencias ni precios.

## Acciones pendientes

Bandeja genérica de cambios sugeridos por la IA. Hoy tiene un tipo, `product_link`; uno nuevo es una entrada más en
`ACTION_KINDS` (qué forma tiene, qué lo hace igual a otro y qué hace al aceptarse) y su editor en la pantalla.

- Tabla `pending_actions`: ámbito, `kind`, `payload`, `source`, `status` (`pending`, `accepted`, `reviewed`),
  `dedupe_key`, fecha de aviso y quién y cuándo la resolvió.
- Se puede editar, aceptar, marcar como revisada (no cambia nada y no se vuelve a proponer), devolver a pendientes y
  resolver varias a la vez. Cada una se resuelve una sola vez aunque la abran dos personas.
- Una versión que no conoce un tipo lo lista y permite marcarlo como revisado, pero no aceptarlo.
- «Buscar con IA» repasa los nombres con precio que nadie ha clasificado, por lotes.

## Logs por hogar

Cualquier persona con sesión leía y borraba los logs de todos los hogares.

- Cada línea guarda su hogar: el de la petición, una vez conocida la sesión, o el del trabajo en segundo plano.
- Leer, seguir en directo y borrar exige ser administrador del hogar activo y solo alcanza a sus líneas. El directo
  comprueba el permiso cada 15 s y se corta si se pierde.
- Las líneas sin hogar (arranque, peticiones sin sesión) no se enseñan en la app; siguen en la salida del servidor.
- Los errores del navegador se envían con la sesión. Sin ella no se atribuyen a nadie.

## Criterios de aceptación

- [x] Dos nombres de tiendas distintas unidos al mismo producto enseñan los precios de ambas.
- [x] Una botella y un paquete de 6 se ordenan por €/l y enseñan también el precio del paquete.
- [x] Un formato sin tamaño se avisa, se completa desde la pantalla y entonces entra en la comparación.
- [x] Corregir un formato recalcula los precios anteriores.
- [x] La ficha y la lista de la compra dicen dónde está más barato.
- [x] Al confirmar un ticket, lo propuesto llega a la bandeja una sola vez y sin aplicarse.
- [x] Los productos ya guardados se repasan de una vez: se propone, se elige y se aplica.
- [x] Las acciones se editan, aceptan, revisan, reabren y resuelven en grupo.
- [x] Separar un nombre no cambia existencias ni precios.
- [x] Otro hogar no ve ni altera el catálogo ni las acciones.
- [x] Un miembro sin rol de administrador no ve, sigue ni borra logs; un administrador solo alcanza los de su hogar.
- [x] Validado en móvil y escritorio.

## Evidencia

- `server/src/routes/pending-actions.routes.spec.ts` y `logs.routes.spec.ts`: comparación, bandeja y aislamiento.
- `tests/e2e/pending-actions.spec.ts`, en `chromium` y `mobile-chrome`: bandeja, ficha, lista y acceso a los logs.
- Límite encontrado al probar: las instrucciones del ticket tienen un tope de 4000 caracteres; las reglas de producto
  van en el mensaje de usuario y una prueba vigila el tope.
- Sin verificar: la calidad de las propuestas con un proveedor de IA real.
