# Más tipos de acciones pendientes

La bandeja solo proponía a qué producto pertenece un nombre. Ahora también avisa de lo que el inventario ya sabe, sin IA.

| Tipo              | Cuándo aparece                                                                 | Qué hace aceptar                |
| ----------------- | ------------------------------------------------------------------------------ | ------------------------------- |
| Producto caducado | Hay existencias y su fecha registrada ya pasó. Las fechas estimadas no cuentan | Lo deja a cero y borra la fecha |
| Sin clasificar    | Está en «Otros» y el catálogo sabe su categoría                                | Lo mueve a esa categoría        |
| Falta el tamaño   | Un producto con varios nombres no se puede comparar por kilo o litro           | Guarda el tamaño que se escriba |

## Reglas

- Se recalculan al abrir la bandeja: si el motivo desaparece, la propuesta también.
- «Revisada» no vuelve a preguntar por lo mismo. Una fecha nueva es una pregunta nueva.
- Si el hogar no comparte despensa, cada persona ve solo las suyas.
- Aceptar comprueba otra vez el motivo; si ya no se cumple, no cambia nada.
- Un tamaño vacío no se puede aceptar, tampoco en lote.
- Con varios tipos, unos chips filtran la lista.

## Fuera de alcance

- «Se está acabando»: ya existe en las sugerencias de la compra.
- Unir fichas duplicadas: exige decidir qué fecha y qué lugar se conservan.

## Criterios

- [x] Cada tipo aparece, se aplica una sola vez y desaparece si se resuelve por otro lado.
- [x] Nadie ve ni toca la despensa no compartida de otra persona.
- [x] Los chips filtran y su número es correcto.
- [x] Usable a 320 y 393 px y en escritorio.
