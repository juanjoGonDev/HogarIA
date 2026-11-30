# Especificación activa: planificación semanal y detalle de comidas

## Estado y alcance

- Estado: aprobada como fuente de verdad para este cambio; implementación pendiente.
- Alcance: flujo de planificación desde Calendario, listado de comidas planificadas y detalle individual. Se conserva el calendario global existente.
- La salida de IA es un borrador. Solo se persiste tras una acción explícita de aplicar/guardar.
- Las restricciones alimentarias siguen siendo un bloqueo de seguridad; no se relajan para ocultar errores.

## Evidencia y diagnóstico

- `POST /api/ai/plan-week` devolvió HTTP 422 tras 50,799 ms (DevBar: `HogarAI / demo (DB existente)`, 2026-11-30 12:00:43 UTC).
- En el contenedor `web-api`, correlación `SQRd5`: compilación del esquema `weekly_plan` correcta; proveedor seleccionó `structured_output`; `validated-output.validation.succeeded` con `attemptCount: 1`; finalizó como `accepted`, `correctionCount: 0`. El contenedor seguía ejecutándose y `RestartCount=0`.
- La ruta local (`server/src/routes/ai.routes.ts`) puede devolver 422 después de recibir una respuesta válida si no puede verificar ingredientes frente a restricciones estrictas (`PARTICIPANT_RESTRICTIONS_UNVERIFIABLE`) o detecta conflicto (`PARTICIPANT_RESTRICTION_CONFLICT`). El endpoint actual no registra el código HTTP/negocio de respuesta en DevBar; por ello los logs disponibles no distinguen esos dos códigos. No se atribuye el fallo al contrato de WebAPI.
- La UI de Calendario convierte actualmente cualquier 422 en un aviso genérico, lo que hace parecer que falló el contrato.

## Decisiones de producto y contrato

- La ruta de planificación es una pantalla completa, con tabs claros para `Planificar` y `Planificaciones`; el calendario global actual permanece intacto.
- El flujo de nueva planificación presenta una sola etapa por pantalla: (1) criterios y participantes, (2) propuesta revisable, (3) confirmación/aplicación. Fecha, paso, criterios y borrador se recuperan al volver al mismo hogar durante la sesión. Se limpia el estado tras guardar o descartar explícitamente; nunca se registran esos datos.
- La pestaña de planificaciones lista comidas del rango elegido, permite seleccionar una o varias comidas no completadas y solicitar alternativas. El mismo campo de feedback alimenta el flujo compartido de replanificación individual y múltiple.
- Cada comida tiene una ruta de detalle independiente. Muestra fecha, tipo/hora, nombre, raciones, estado, notas/ingredientes, y detalles de receta/nutrición cuando estén disponibles. Permite edición manual y replanificación con IA.
- Ninguna respuesta IA modifica el calendario antes de que el usuario confirme. Aplicar cambios es atómico para los elementos seleccionados y no toca comidas no seleccionadas ni completadas.
- Mientras haya una generación de replanificación en curso, la ruta impide navegación interna y navegación atrás; el estado de retorno apunta al detalle afectado. Si se recarga o se alcanza otra ruta mientras persiste una generación pendiente, el router restituye el detalle sin animación/salto. Al finalizar en éxito o fallo se libera el bloqueo; un fallo conserva el detalle y permite reintentar.
- El servidor devuelve errores de negocio seguros y la UI traduce al menos `PARTICIPANT_RESTRICTION_CONFLICT` y `PARTICIPANT_RESTRICTIONS_UNVERIFIABLE` a explicaciones distintas y accionables. No se guardan prompts, respuestas, ingredientes personales ni tokens en logs.

## Criterios de aceptación

### Diagnóstico y seguridad

- [ ] Test de regresión: un 422 de restricciones se explica como restricción/conflicto o ingredientes no verificables, nunca como respuesta de WebAPI que viola contrato.
- [ ] Se registra un código/etapa de fallo no sensible para diferenciar errores de validación de dominio; no se debilitan validaciones ni se incluye contenido IA en logs.
- [ ] Test server comprueba que una propuesta que no pasa la validación de restricciones no se persiste.

### Planificación de pantalla completa

- [ ] Acceso desde Calendario a la ruta de planificación completa; `Planificar` y `Planificaciones` están separados en tabs accesibles.
- [ ] El wizard presenta una etapa cada vez, revisa y permite editar la propuesta y solo guarda tras confirmación explícita.
- [ ] Al salir/volver a la ruta se restauran paso, rango, criterios y borrador del hogar activo; al descartar/guardar se elimina el estado temporal.
- [ ] La lista permite seleccionar una o varias comidas planificadas, excluir completadas y pasar feedback para regenerarlas sin duplicar flujos.

### Detalle individual

- [ ] Ruta de detalle accesible desde lista/calendario; muestra todos los campos disponibles y los detalles de receta asociados.
- [ ] Edición manual valida campos, persiste y vuelve a mostrar los datos guardados.
- [ ] La replanificación IA individual y múltiple comparte el mismo contrato/servicio de feedback, muestra borrador editable y aplica solo tras confirmar.
- [ ] Una generación pendiente bloquea navegación interna/atrás hasta éxito o fallo; recuperación por router vuelve al detalle afectado sin salto brusco. El fallo conserva detalles y ofrece reintento.

### Calidad y responsive

- [ ] Tests unitarios/integración de rutas, persistencia/reanudación, selección, feedback, edición, cancelación, errores y limpieza; mínimo local/CI 70 % statements, branches, functions y lines para el alcance (sin rebajar gates existentes).
- [ ] E2E real con Playwright y servidor contra DB temporal aislada; proveedores externos simulados en suite repetible. No usar la DB demo/persistente para tests con escritura.
- [ ] Validar 320, 390, 768 y escritorio; rotación, teclado/foco, back, scroll, modal/controles táctiles y ausencia de overflow horizontal.
- [ ] Capturas sintéticas comparables de escritorio y móvil bajo `.e2e-screenshots/weekly-planning/`, ignoradas por Git.
- [ ] Ejecutar los gates locales requeridos y CI; dejar comandos, resultados y limitaciones en esta spec y en el Draft PR.

## Evidencia de implementación

- Pendiente: no iniciar implementación antes de publicar esta spec en la rama y actualizar el Draft PR #72.
