# Asistente, tareas y automatización: reintentos y pantallas al día

## Criterios

- [x] Reintentar la edición de una receta que ya se aplicó termina bien, en vez de quedar «sin confirmar».
- [x] Al aplicar una acción del asistente, el calendario, el inventario y las tareas abiertas se actualizan solos. Unas tareas sin guardar no se pisan.
- [x] Si la semana de tareas no carga o ha cambiado en otro dispositivo, hay un botón para cargarla. Una semana que no ha cargado no se puede editar ni guardar, ni enseña las tareas de otra.
- [x] La automatización espera lo que permita el proveedor configurado: una respuesta lenta pero válida no se descarta.
- [x] Una planificación automática que termina con la semana ya empezada no se publica.
- [x] Al cambiar de hogar, la configuración de IA y su cola enseñan los proveedores del hogar nuevo.
- [x] Una receta creada al confirmar el menú del hogar lleva los momentos del día en los que se planificó.

## Fuera de alcance

- Las recetas que la IA crea sueltas siguen sin momento del día: el contrato con el proveedor no lo devuelve. Se elige al editarlas.

## Evidencia

- Recorridos en `tests/e2e/assistant-refresh.spec.ts`: el inventario abierto enseña lo que añade el asistente y una semana de tareas que no carga se puede reintentar.
- La espera del proveedor lento, el cambio de proveedores al cambiar de hogar, la repetición de una edición de receta y el calendario se cubren con pruebas de servidor y cliente.
- Sin verificar: un proveedor de IA real.
- Regresión E2E previa de compra, inventario, tickets, recetas, hogar, planificación e IA: 412 pasan, 26 omitidas por la propia suite, 0 fallan.
- Primera pasada de los dos últimos bloques: 161 pasan y 7 fallan. Causas: un botón de 40 px en móvil (corregido), dos supuestos erróneos de las pruebas (corregidos) y un arranque de página en móvil que no volvió a ocurrir.
- Repetición, tres veces cada recorrido en escritorio y móvil: 102 pasan, 12 omitidas, 0 fallan.
- Capturas sintéticas revisadas en móvil, fuera de Git.
