# Perfil, sesión, IA y tickets que fallaban en silencio

## Criterios

- [x] Cambiar una preferencia de pantalla no borra alergias, gustos, módulos, horarios ni la configuración inicial.
- [x] Si el perfil no se puede cargar, Preferencias y la configuración inicial ofrecen reintentar y nunca guardan encima.
- [x] Al cambiar de cuenta en la misma pestaña no se ve ni se usa el perfil de la anterior.
- [x] La sesión sigue abierta mientras su renovación sea válida. Un corte de red o un reinicio del servidor no la cierran.
- [x] El aviso de sesión caducada solo sale si la sesión no se pudo renovar, y una sola vez.
- [x] Cada pantalla puede leer el código de error del servidor y mostrar su mensaje concreto.
- [x] Sin proveedor de IA, el aviso no deja ninguna pantalla cargando para siempre.
- [x] La ficha de un ticket no enseña otro ticket, ofrece reintentar si falla y no anuncia un borrado que no ocurrió.
- [x] Las notas del ticket se guardan con el resto de sus datos, no en cada tecla.
- [x] Un ticket ya confirmado no se puede volver a leer, porque confirmarlo otra vez duplicaría el inventario.
- [x] Marcar una receta como favorita se ve al momento en su ficha.
- [x] Si falla unirse a un hogar tras iniciar sesión, la invitación sigue disponible.
- [x] La portada cuenta las recetas cocinadas de verdad.

## Decisiones

- El error que reciben las pantallas es la propia respuesta del servidor con el mensaje traducido. Antes era un objeto
  distinto y doce sitios no reconocían el código.
- «Reintentar» es un componente compartido: `load-error`.

## Evidencia

- Servidor: `auth`, `receipts` y `recipes` (95 pruebas) y cliente completo (1990) en verde.
- App real con base temporal, escritorio y móvil: 122 pruebas en verde, incluidas las 4 de `profile-session.spec.ts`.
- Sin comprobar: la lectura con un proveedor de IA real; la suite usa uno simulado.
