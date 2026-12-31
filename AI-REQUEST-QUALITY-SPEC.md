# Calidad de las peticiones a la IA

**Estado:** en curso (2026-12-31). Se entrega como pila de PR; cada unidad es una rama.

## Evidencia de partida

Pruebas con el proveedor real (WebAPI local, `gpt-5`), servidor aislado, SQLite temporal y datos sintéticos, más una lectura de solo consulta de la instalación en uso.

| Petición                                          | Resultado observado                                                                                  |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| «Buscar tamaños» en la instalación en uso         | `504` del proxy a los 90 s; el trabajo terminó bien a los 153 s y el resultado se perdió             |
| Planificar una semana                             | Correcto, pero tarda 98-171 s: supera el mismo corte                                                 |
| «Añade 2 litros de leche a la despensa»           | No propone nada: «Ya existe una entrada», aunque el inventario ya suma existencias al mismo producto |
| «Compra pan, huevos y tomates»                    | Pregunta a qué lista y cuánto pan en lugar de proponer                                               |
| «Apunta papel higiénico en la lista de la compra» | Propone una lista que no existe; al aceptar falla con `ASSISTANT_SHOPPING_LIST_NOT_UNIQUE`           |
| «He gastado 3 huevos»                             | Pregunta cuántos quedan, aunque la app lo sabe                                                       |
| «Recuérdame sacar la basura cada martes»          | Crea una sola tarea, aunque el calendario admite repetición                                          |
| Fallo definitivo con concurrencia limitada        | La petición sigue abierta cinco minutos más y el asistente responde `ASSISTANT_BUSY`                 |

## Unidad 1 — Peticiones largas que no se pierden

Decisión: el cliente identifica cada petición de IA (`x-ai-request-id`). El servidor la ejecuta una sola vez y, si no ha terminado en 25 s, responde `202 AI_REQUEST_PENDING`; el cliente recoge la respuesta en `GET /api/ai/requests/:id`. Las pantallas no cambian. Las respuestas viven en memoria diez minutos y solo las ve quien las pidió.

Sustituye la decisión de `AI-QUEUE-STALE-JOB-RECOVERY-SPEC.md` de conservar la ventana manual para fallos transitorios y `BAD_JSON`: la espera solo se mantiene en las búsquedas de fotos, que guardan su propio resultado.

- [x] Una petición más larga que la espera devuelve `202` y después la respuesta original, con su estado y su cuerpo.
- [x] Repetir la misma petición (red móvil, renovación de sesión) no lanza un segundo trabajo.
- [x] Otra persona no puede leer la respuesta; un identificador mal formado se rechaza.
- [x] Un corte del proxy o de la red mientras se espera no pierde el resultado.
- [x] Un fallo definitivo de la IA llega a la pantalla sin esperar cinco minutos y se puede reintentar.
- [x] La propuesta semanal y la receta desde el calendario avisan si no hay proveedor, como el resto.

## Unidad 2 — Asistente general

- [x] Añadir un producto que ya existe suma existencias por el mismo flujo que el resto de la app.
- [x] «He gastado / quita / añade N» usa la cantidad guardada y convierte unidades compatibles; nunca baja de cero.
- [x] Sin nombrar lista se usa la única activa; si no hay, se propone crearla; si hay varias, se pregunta.
- [x] No pregunta por cantidades que no hacen falta.
- [x] Los recordatorios que se repiten se proponen como evento recurrente del calendario.
- [x] Descartar un borrador en curso libera el asistente al momento; perder la conexión no lo cancela.
- [x] La batería E2E del asistente, que no corría en ninguna configuración de CI, pasa en escritorio y móvil y entra en `playwright.full-stack.config.ts`.

## Unidad 3 — Planificación semanal

- [x] Una propuesta incompleta, con fechas de fuera del rango o repetidas, o sin JSON válido se corrige o se vuelve a pedir, también sin alergias.
- [x] «Esa noche cenamos fuera» deja el hueco vacío en vez de crear una comida.

## Verificación

- [x] Suites de servidor y cliente, lint, tipos y `check:ui`.
- [x] E2E aislados en escritorio y móvil.
- [x] Batería real repetida tras los cambios.

### Resultado de la batería real

- Asistente: 18 peticiones repetidas; todas acaban en una propuesta aplicable o en una respuesta clara.
- Plan semanal: 4 variantes (completa, celíaca, cena fuera, solo cenas) con todos los días pedidos.
- También probadas: receta suelta y múltiple, mejorar receta, receta de una comida del calendario, cambiar comida, caducidades, clasificación de productos, foto de tique y ajuste de una propuesta.
- Un plan que sigue incompleto tras el segundo intento se entrega con los días disponibles.

### Fuera de este trabajo

- `POST /api/ai/recommendations` no lo usa ninguna pantalla.
- Las búsquedas de fotos fallidas siguen ocupando el turno del proveedor.
