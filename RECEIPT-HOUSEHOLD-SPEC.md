# Tickets compartidos en el hogar

## Problema

1. Un ticket subido antes de tener casa se guarda sin hogar. Al confirmarlo ya dentro de una casa, las categorías
   propias de esa casa no se reconocen y sus productos caen en «Otros». Además, el stock y los precios quedan como
   personales y el resto de la casa no los ve.
2. Si otra persona de la casa corrige la tienda de un ticket confirmado, el ticket cambia pero el historial de
   precios conserva la tienda anterior.

## Decisiones

- Confirmar un ticket sin hogar lo pasa a la casa activa, con sus trabajos de lectura. La casa pasa a ver el
  ticket, igual que ve sus productos y precios.
- Sin casa activa, el ticket sigue siendo personal. Un ticket de otra casa no se mueve nunca.
- La tienda de los precios sigue a la de su ticket, sin importar quién la corrija.
- Al arrancar se corrigen los precios de tickets confirmados cuya tienda no coincide con la de su ticket.
- Los tickets personales ya confirmados no se mueven a ninguna casa: no se puede saber a cuál corresponden.

## Criterios

- [x] Un ticket sin hogar confirmado desde una casa conserva las categorías propias de esa casa.
- [x] Su stock se suma al de la casa, y sus precios y el propio ticket quedan en ella.
- [x] Sin casa activa, confirmar funciona como antes.
- [x] Otra persona de la casa corrige la tienda y cambia en los precios de ese ticket, y en ningún otro.
- [x] Los precios desfasados se corrigen al arrancar, sin tocar los manuales ni repetir cambios.
- [x] Ambos flujos funcionan en móvil y escritorio.

## Evidencia (2026-12-30)

- Servidor: 2365 tests correctos y 1 omitido. Los tests nuevos fallaban antes del cambio.
- E2E aislado en `chromium` y `mobile-chrome`, repetido 3 veces: ticket subido antes y después de tener casa, y
  corrección de la tienda por otra persona.
- `receipt-line-note.spec.ts` falla de forma intermitente en este equipo en `chromium` (un control se mueve 4 px).
  Este cambio no toca la interfaz.
