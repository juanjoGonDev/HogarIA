# Permisos de las APIs

## Problema

Los permisos que un administrador marca en Hogar se guardaban, pero casi ninguna API los comprobaba: ocultar un botón
no impide hacer la petición. Además, quien salía de un hogar conservaba acceso a parte de sus datos.

## Reglas

- Un único comprobador, `utils/household-permissions.ts`. Lo que el hogar no ha marcado sigue lo que toca por el rol.
  Sin hogar no hay restricción: todo es personal.
- Un rechazo responde 403 con `PERMISSION_DENIED`, y la app avisa de que no hay permiso.
- `pantry.view` y `pantry.edit` cubren inventario, tickets, productos, acciones pendientes y sugerencias de compra.
  Terminar una compra exige `pantry.edit`, porque suma existencias.
- `recipes.view`, `recipes.create` y `recipes.generateAI` cubren ver, crear y generar recetas o planes con IA.
- `recipes.edit` y `recipes.delete` cubren las recetas propias: las ajenas y las del catálogo no las toca nadie.
  Vienen activados para miembros. Marcar favoritas y tomar notas no es editar.
- `pantry.manage` y `members.manageRoles` dejan de existir. El primero repetía `pantry.edit`; el segundo permitiría
  hacerse administrador, y para eso está el rol.
- `calendar.view` y `calendar.edit` afectan a lo compartido. Lo privado de cada persona no se restringe.
- Escribir en algo de un hogar exige seguir perteneciendo a él, aunque lo creara esa persona.

## Criterios de aceptación

- [x] Una cuenta infantil mira pero no cambia inventario, tickets, productos ni acciones pendientes.
- [x] Sin permiso de ver no se obtienen existencias, tickets, recetas ni eventos compartidos.
- [x] Miembros y administradores conservan lo que podían hacer.
- [x] Quien sale de un hogar deja de leer, recibir en directo y modificar sus datos.
- [x] Solo quien puede invitar ve y cambia el código. Desactivar a alguien lo renueva.
- [x] No se pueden borrar los permisos de otra persona con un cambio de estado.
- [x] Cambiar la dirección de la IA exige escribir su clave: la guardada no viaja a otro servidor.
- [x] Cambiar la contraseña cierra las demás sesiones y mantiene la actual.
- [x] Nadie puede quedarse, ni borrar, la foto de otra persona.
- [x] Los ficheros de un ticket solo se abren con un enlace que caduca y se borran con el ticket.
- [x] El límite de intentos usa la dirección que ve el proxy, no la que dice quien llama.
- [x] El envío anónimo de logs tiene límite de tamaño y de frecuencia.
- [x] En producción el servidor no arranca con una clave de firma publicada en este repositorio.

- [x] Sin `recipes.edit` o `recipes.delete` no se cambia o borra ni una receta propia, tampoco con el asistente.
- [x] La pantalla de permisos solo enseña interruptores que tienen efecto.
- [x] Al actualizar, los miembros actuales conservan la edición y el borrado de sus recetas.
- [x] La actualización ocurre una vez: reiniciar no vuelve a activar lo que se haya apagado después.

## Migración

Las filas guardadas antes se reconocen porque aún llevan `pantry.manage`. A esas se les retiran los dos permisos y, si
son de un miembro, se les activan `recipes.edit` y `recipes.delete`: estaban apagados de serie sin tener efecto, así que
no se puede saber si alguien los apagó a propósito. Las cuentas infantiles y las administradoras no cambian.

## Decisiones pendientes de producto

- Una receta pública la ve cualquier cuenta del servidor, no solo el hogar.
- Marcar una comida del hogar como consumida descuenta existencias sin exigir `pantry.edit`.
- La IA puede apuntar a direcciones de la red local, necesario para modelos propios. Ya no sigue redirecciones.

## Evidencia

`server/src/routes/api-permissions.spec.ts`: 20 de sus 21 casos fallan sin los arreglos; el restante comprueba que se
conserva lo permitido.
