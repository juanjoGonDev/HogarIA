# Búsqueda de fotos de producto fiable y fuera de la cola de IA

## Problema

Medido en la instalación real: 27 búsquedas terminadas y 119 fallidas; 22 de las 27 terminadas, sin fotos.

- Wikimedia responde `{"batchcomplete":true}` cuando no hay resultados. Se trataba como un fallo y se repetía
  cuatro veces.
- Wikimedia avisa de saturación con un 429 y `Retry-After` (unos 30 s), o con un 200 que contiene
  `cirrussearch-too-busy-error`. Se reintentaba al instante, así que los cuatro intentos se gastaban en segundos.
- La búsqueda ocupaba el turno del proveedor de IA aunque nunca llama a la IA. Un ticket largo la retrasaba y
  consumía el límite de 100 trabajos por persona.
- Se buscaba «<nombre> food product»: los nombres en español casi nunca coinciden y la consulta suele rechazarse.
- Los resultados llegaban ordenados por identificador de página, no por relevancia.
- Reiniciar el servidor perdía las búsquedas pendientes.
- La ficha dejaba de consultar a los 20 segundos y se quedaba en «Buscando imágenes…».

## Decisiones

- Se usa el mismo despachador, en el carril sin proveedor: una búsqueda a la vez y nunca delante de un ticket.
- Si Wikimedia pide esperar, esperan todas las búsquedas de producto. Entre búsquedas seguidas hay una pausa corta.
- Se busca el nombre del catálogo si el producto está clasificado, sin cantidades ni tamaños. Sin resultados, se
  prueba con las dos primeras palabras y después con la primera.
- Solo se piden fotos (`filetype:bitmap`), ordenadas por relevancia.
- Al arrancar se retoman las búsquedas pendientes y las fallidas de productos sin imagen.
- Una búsqueda de fotos no aparece como actividad de IA.

## Criterios de aceptación

- [x] Una búsqueda sin resultados termina bien a la primera, con lista vacía.
- [x] Un 429 o una saturación respeta la espera indicada antes del siguiente intento.
- [x] La IA atiende otras peticiones mientras hay búsquedas de fotos en cola, y estas no gastan su límite.
- [x] Un ticket sin proveedor no espera detrás de las fotos.
- [x] «LECHE ENTERA 1L» se busca sin el tamaño y, sin resultados, con menos palabras.
- [x] Las fotos se ofrecen por orden de relevancia.
- [x] Un reinicio retoma lo pendiente y lo fallido, sin tocar productos que ya tienen imagen.
- [x] La ficha enseña el resultado aunque tarde más de 20 segundos y deja de consultar al cerrarse.
- [x] Buscar, reintentar, cancelar y elegir siguen funcionando.
- [x] Búsqueda real en Wikimedia con nombres sintéticos.

## Evidencia

- Servidor: 1665 y 883 pruebas pasan (1 omitida). Las nuevas cubren resultado vacío, orden, saturación, espera
  pedida, búsqueda por menos palabras, turno de la IA libre, prioridad y reinicio.
- Navegador: 7 pruebas de la ficha pasan, incluida una búsqueda de más de tres minutos y el cierre de la ficha.
- E2E de fotos de producto en escritorio y móvil con base temporal.
- Wikimedia real con nombres sintéticos: «Leche entera», «Pan de molde» y «Tomate» devuelven 10 fotos cada una.
  Con Wikimedia saturado se recibe la espera pedida, no un fallo.

## Límites

- Wikimedia tiene pocas fotos de productos envasados; con nombres genéricos aparecen fotos poco relacionadas.
