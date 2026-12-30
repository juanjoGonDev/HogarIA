# Flujos que perdían o estropeaban datos

## Criterios

- [x] El precio propuesto al pagar es el total de la línea y se trata como total: 3 × 1,30 € son 3,90 €, no 11,70 €.
- [x] Cerrar otra vez una lista reabierta solo registra lo nuevo: más cantidad, otro precio o una línea que se desmarcó
      y se volvió a comprar.
- [x] Las listas terminadas antes de esta versión no vuelven a sumar su stock.
- [x] Un borrado o guardado fallido nunca se anuncia como hecho; la receta de la IA sigue en pantalla para reintentar.
- [x] Sin conexión, los cambios de la compra se conservan y se envían al volver; un conflicto recarga la lista.
- [x] Al editar una línea se ve su propia oferta.
- [x] En una despensa compartida, cualquier miembro puede ver, editar y borrar un producto desde cualquier pantalla.

## Decisiones

- Cada línea recuerda la cantidad y el precio ya registrados. Reabrir no retira stock, porque puede haberse gastado.
- Desmarcar una línea borra ese recuerdo: marcarla después es una compra nueva.

## Evidencia

- Servidor: 2394 pruebas pasan, 1 omitida. `pantry-stock-flow.spec.ts` falla sin el arreglo en los casos de cierre
  repetido y de despensa compartida.
- Cliente: 1974 pruebas pasan. `shopping.service.offline.spec.ts` usa el interceptor real.
- Navegador, escritorio y móvil: `shopping-data-loss.spec.ts` (total de 3,90 €, segundo cierre sin duplicar y oferta
  propia de cada línea), más las suites de compra e inventario.
- Lint, `check-ui` y tipos de las pruebas E2E sin errores.
