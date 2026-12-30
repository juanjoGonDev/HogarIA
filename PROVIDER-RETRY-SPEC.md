# Reintentar una lectura fallida pide una respuesta nueva

## Problema

Un ticket falló y todos los reintentos, automáticos y manuales, terminaron igual en unos 150 ms con el mismo `providerResponseId`. La clave que evita peticiones duplicadas se calculaba solo con el trabajo y su contenido, así que el proveedor devolvía el fallo ya guardado. Afecta a todas las funciones de IA que pasan por la cola. Además, el motivo del fallo que manda el proveedor se descartaba.

## Criterios de aceptación

- [x] Si el proveedor ya contestó, el siguiente intento automático es una petición nueva.
- [x] Un reintento pedido por la persona es siempre una petición nueva.
- [x] Si la conexión se corta antes de recibir respuesta, o el servidor se reinicia de golpe, se repite la misma petición para no duplicar el coste.
- [x] El diagnóstico de un fallo incluye el código del proveedor cuando es uno conocido, sin guardar textos libres.

## Fuera de alcance

- Espaciar los reintentos automáticos: hoy se lanzan seguidos.

## Evidencia

- Los registros del proveedor marcan cada reintento como `idempotent_reuse` y devuelven la respuesta cancelada. La primera lectura se canceló al llegar al límite de 120 segundos, mientras el proveedor corregía una respuesta que no cumplía el formato.
- Con un proveedor simulado que recuerda sus respuestas, dos pruebas fallaban antes del cambio y pasan después. Se añade el caso de tiempo agotado y el de conexión cortada.
- Suite completa del servidor: 2420 pasan, 1 omitida, 0 fallan.
- Sin verificar: una lectura real tras el cambio.
