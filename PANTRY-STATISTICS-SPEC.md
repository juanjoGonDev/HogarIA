# Estadísticas del inventario

Una pestaña más en Despensa: en qué se va el dinero y qué hay en casa.

## Conducta

- **Compras** (3, 6 o 12 meses, con el actual incluido): gasto de este mes, media de los meses con compras, número de
  tickets y ticket medio; gasto por mes, por tienda, por categoría y productos en los que más se gasta.
- **Inventario**: artículos en casa, caducados y a punto de caducar; reparto por lugar y por categoría.
- El gasto sale solo de tickets confirmados. El importe de una línea ya es lo pagado: no se resta el descuento otra vez.
- El total de un ticket es el impreso; si falta, la suma de sus líneas. Sin fecha de compra se usa la de confirmación.
- Solo euros: sumar monedas distintas daría un número falso.
- Un producto con varios nombres vinculados cuenta como uno.
- Sin tickets confirmados se explica cómo empezar. Un fallo de carga permite reintentar.
- Requiere permiso para ver la despensa. No se mezclan hogares.

## Fuera de alcance

Lo tirado y la evolución del stock: hoy no se guarda ese historial.

## Criterios

- [x] Totales por mes, tienda, categoría y producto correctos con tickets de prueba.
- [x] Tickets sin confirmar, de otra casa, de otra moneda o fuera del periodo no cuentan.
- [x] Las barras se leen con ratón, dedo y teclado, y su valor aparece escrito.
- [x] Cabe a 320 y 393 px y en escritorio, en claro y oscuro.
