# Categorías al revisar un ticket

## Problema

- El catálogo de fábrica no tenía Panadería y sembraba «Pan» y «Pan de molde» en Cereales. La IA respeta la
  categoría de los productos registrados, así que el pan seguía entrando ahí.
- Al revisar un ticket solo se podía elegir una categoría existente. La IA podía crearlas; la persona, no.

## Decisiones

- `bakery` («Panadería») pasa a ser una categoría de fábrica. Es la clave que la compra ya reconoce.
- Los hogares existentes la reciben una sola vez, y su pan pasa de Cereales a Panadería. No se toca el pan que
  esté en otra categoría. Si alguien borra después Panadería, no vuelve a aparecer.
- El selector del ticket permite escribir un nombre nuevo y crearlo. Si ya existe con otras mayúsculas o
  acentos, se usa el existente.
- Pulsar Intro elige la primera coincidencia; solo crea cuando no hay ninguna.

## Criterios de aceptación

- [x] Un hogar nuevo tiene Panadería con su pan; la harina y el arroz siguen en Cereales.
- [x] Un hogar existente la recibe una vez, sin duplicarla ni tocar otras decisiones.
- [x] Una línea de pan que la IA deja en Cereales u Otros va a Panadería.
- [x] La revisión del ticket permite crear una categoría y la asigna a la línea.
- [x] Un nombre repetido usa la categoría existente, y un fallo conserva la anterior y avisa.
- [x] Validado en móvil y escritorio, con teclado.

## Evidencia (2026-12-30)

- Servidor: 2362 tests correctos y 1 omitido. Cliente: 1967 tests correctos.
- E2E aislado en `chromium` y `mobile-chrome`: crear y asignar una categoría, repetido 3 veces, y las suites de
  tickets e inventario.
- `pantry-touch-targets.spec.ts` falla de forma intermitente en este equipo en `chromium`, también sin este
  cambio. En la CI de la rama anterior pasa.
- La clasificación de la IA se prueba con un proveedor simulado, no con uno real.
