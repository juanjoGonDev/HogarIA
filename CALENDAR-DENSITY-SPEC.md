# Calendario aprovechado en móvil

Referencia: Google Calendar. En un móvil de 393 px la semana enseñaba tres días y medio, y casi media pantalla era cabecera.

## Conducta (hasta 760 px de ancho)

- El calendario ocupa todo el ancho, sin márgenes laterales.
- **Semana:** los siete días caben sin desplazarse en horizontal, también a 320 px. La rejilla llega hasta el final de la
  pantalla. Sigue recorriendo las 24 horas y se abre en la hora actual.
- **Mes:** el mes entero cabe en la pantalla. Cada día enseña tantas líneas como caben, y «+N» cuenta todo lo que no se ve:
  eventos, tareas y comidas.
- Tocar un día del mes, o su número en la semana, abre el día. Ahí están añadir y editar comidas, que en columnas de 50 px
  no tienen sitio.
- Las categorías pasan de una fila propia a «Más opciones». Si hay alguna oculta, el botón lo indica.
- El resumen ocupa una línea.

En pantallas mayores no cambia la distribución.

Los eventos de todo el día dejan de salir tachados en la vista de mes: no estaban hechos.

## Zona táctil

Siete columnas en 320 px dejan 40 px por día, por debajo de los 44 habituales. Se acepta solo para el número del día y los bloques
de la rejilla, porque la alternativa es volver al desplazamiento horizontal. La altura sigue siendo de 44 px.

## Decisión que sustituye

`QA-LAYOUT-CALENDAR-CTA-PARITY.md` daba por esperado el desplazamiento horizontal de la semana. Ya no lo es en móvil.

## Criterios

- [x] Semana sin desplazamiento horizontal a 320, 390 y 393 px, con la rejilla hasta el borde inferior.
- [x] Mes completo visible sin desplazar la página a 393 px, y «+N» correcto.
- [x] Las categorías se cambian desde «Más opciones» y se nota si falta alguna.
- [x] Escritorio sin cambios.
