# Fecha de compra en el historial de precios

## Problema

Al confirmar un ticket, cada precio se guardaba con la hora de la confirmación. Un ticket del día 5
escaneado el día 30 aparecía en el historial como del día 30. Corregir la fecha del ticket tampoco
cambiaba el historial, y desde el propio historial solo se podía borrar.

## Decisiones

- La fecha pertenece al ticket: todas sus líneas la comparten. Cambiarla desde el historial cambia la
  del ticket entero, y la pantalla lo avisa antes de guardar.
- `observed_at` guarda el día civil (`AAAA-MM-DD`) cuando se conoce la fecha de compra. No se inventa una
  hora ni se desplaza el día según la zona horaria.
- Sin fecha legible se usa el momento de la confirmación, y la revisión lo avisa.
- No se admiten fechas futuras. Se acepta hasta mañana en UTC para no rechazar el «hoy» de zonas
  adelantadas. Si la IA lee una fecha futura, se trata como no detectada.
- Los precios de tickets ya confirmados se corrigen al arrancar, a partir de la fecha del ticket.

## Criterios de aceptación

- [x] Confirmar guarda en cada precio la fecha del ticket.
- [x] Un ticket antiguo no sustituye como «último precio» a uno más reciente.
- [x] Cambiar o vaciar la fecha de un ticket confirmado actualiza todos sus precios y ningún otro.
- [x] Un miembro del hogar puede corregir el ticket compartido; alguien de fuera, no.
- [x] El historial permite cambiar la fecha de un precio de ticket o apuntado a mano.
- [x] Se rechazan fechas futuras, inexistentes o con mal formato, sin cambios parciales.
- [x] Confirmar guarda antes la fecha que se acaba de escribir; si no se puede, no confirma.
- [x] Los datos existentes se corrigen una sola vez y repetir el arranque no los altera.
- [x] Validado en móvil y escritorio, con teclado, error de red y textos en español e inglés.

## Evidencia (2026-12-30)

- Servidor: 2359 tests correctos y 1 omitido; líneas 92 %, ramas 82 %.
- Cliente: 1965 tests correctos; líneas 93 %, ramas 80 %.
- E2E aislado en `chromium` y `mobile-chrome`: 100 correctos y 8 omitidos por su propia configuración
  (tickets, inventario, geometría y auditoría móvil).
- Los textos en inglés están en el diccionario; el E2E de esta función recorre la interfaz en español.
- Los precios de tickets anteriores a que se guardara `receipt_id` no se pueden corregir solos: se
  cambian uno a uno desde el historial.
