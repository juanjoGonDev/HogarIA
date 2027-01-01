# Las listas largas cargan solas al bajar

En la actividad de la IA había que pulsar «Cargar más» al llegar abajo. Ahora la siguiente tanda se pide sola cuando falta una pantalla para el final.

Se aplica a las tres listas que tenían ese botón: actividad de la IA, historial de tickets y acciones pendientes. Las dos primeras ya comparten componente.

## Decisiones

- El botón se queda al final de la lista: indica que está cargando y sirve para continuar si falla la red.
- Cada tanda se pide una vez. Si falla, no se reintenta en bucle.
- No se cargan todas las tandas de golpe: solo la siguiente, al acercarse al final.

## Criterios

- [x] Al bajar, la siguiente tanda aparece sin pulsar nada en las tres listas.
- [x] Sin bajar, no se pide nada más.
- [x] Un fallo no provoca peticiones repetidas y se puede continuar.
- [x] Funciona en móvil y escritorio, sin desbordes.

## Evidencia

- Unitarias: `near-end.directive.spec.ts` y las suites de acciones pendientes, historial, tickets y actividad de la IA.
- Playwright en `chromium` y `mobile-chrome`: `history.spec.ts` (actividad de la IA, con fallo de red y reintento), `receipts.spec.ts` (105 tickets) y `pending-actions.spec.ts` (54 acciones).
