# Acceso al registro del servidor

`GET /api/logs`, `GET /api/logs/stream` y `DELETE /api/logs` respondían sin sesión. El registro incluye la URL de cada petición, y los códigos de invitación viajan en la URL: quien llegara al servidor podía leer uno y unirse a esa casa.

## Criterios

- [x] Leer, seguir en directo y vaciar el registro exige sesión; sin ella responde 401.
- [x] El directo acepta la sesión en la URL solo en `GET /api/logs/stream` (`EventSource` no admite cabeceras) y cada reconexión usa la sesión vigente.
- [x] Los códigos de invitación y las sesiones se guardan enmascarados en el registro, también en lo que envía el navegador.
- [x] El navegador puede seguir enviando sus errores sin sesión: los fallos de la pantalla de acceso también se registran.
- [x] La pantalla de registro sigue cargando, recibiendo líneas en directo y vaciando.

## Fuera de alcance

Cualquier persona con cuenta y casa ve el registro completo del servidor. Limitarlo a quien administra el servidor necesita un rol que hoy no existe.

## Evidencia

- Servidor: `logs.routes.spec.ts` falla con la ruta anterior (200 en vez de 401) y pasa con la nueva (3 pruebas).
- Cliente: `log.service.spec.ts` y `features/logs`, 24 pruebas en verde.
- App real con base temporal, escritorio y móvil: 34 pruebas en verde (`logs`, `logs-clear-filters`, `logs-sse-reconnect`, `confirm-dialog`, `household-clipboard-errors`).
- Las pruebas contra el servidor de producción (`full-stack`) las ejecuta CI.
