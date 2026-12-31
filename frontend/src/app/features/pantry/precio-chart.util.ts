/**
 * La logica de la grafica de precios (HOGARIA-SPEC ## 12ai), fuera del componente.
 *
 * Agrupar por tienda, decidir escalas y dibujar un path son las tres cosas que se rompen
 * en silencio (una tienda que desaparece, un eje que empieza en cero y aplasta todo, un
 * solo punto que dibuja «nada»), y un template de Angular no es sitio para probarlas.
 * Aqui son funciones puras con su spec al lado —el patron de `pantry-gestor.util.ts`— y
 * el componente solo pinta lo que estas devuelven.
 */

import { parseInstant } from '../../core/time';
import type { PriceObservation } from '../../shared/models/shopping.model';

/** Un precio por unidad, en el instante en que se apunto. */
export interface PuntoPrecio {
  ms: number;
  minor: number;
}

/** Una tienda y su historia de precios: lo que pinta una linea de la grafica. */
export interface SerieTienda {
  tienda: string | null;
  /** De que es el precio: kilos y unidades sueltas no comparten linea. */
  unidad: string;
  color: string;
  puntos: PuntoPrecio[];
  /** Lo ultimo que costo alla, por unidad. */
  ultimo: number;
  /** La media de lo que ha costado, por unidad. */
  media: number;
  observaciones: number;
}

const COLORES = [
  'var(--serie-1)',
  'var(--serie-2)',
  'var(--serie-3)',
  'var(--serie-4)',
  'var(--serie-5)',
  'var(--serie-6)',
  'var(--serie-7)',
  'var(--serie-8)'
];

/**
 * Las observaciones de una clave de producto, repartidas por tienda. El precio que se compara
 * es el de POR UNIDAD (lo calcula el server): un ticket de «2x 3,40 €» no es mas caro que
 * uno de «1x 1,70 €», y pintarlos tal cual dibujaria montanas que no existen.
 */
export function seriesPorTienda(observaciones: PriceObservation[]): SerieTienda[] {
  const porTienda = new Map<
    string,
    { tienda: string | null; unidad: string; filas: PriceObservation[] }
  >();
  for (const observacion of observaciones) {
    const tienda = observacion.store_name?.trim() || null;
    const unidad = observacion.price_unit;
    const clave = JSON.stringify([tienda, unidad]);
    const cubo = porTienda.get(clave) ?? { tienda, unidad, filas: [] };
    cubo.filas.push(observacion);
    porTienda.set(clave, cubo);
  }
  // Orden estable y legible: las tiendas con nombre por alfabeto, y «sin tienda» al final —
  // que el color de una tienda no dependa de en que orden llegaron las filas del server.
  const tiendas = [...porTienda.values()].sort((a, b) => {
    if (a.tienda === b.tienda) return a.unidad.localeCompare(b.unidad);
    if (a.tienda === null) return 1;
    if (b.tienda === null) return -1;
    return a.tienda.localeCompare(b.tienda, 'es', { sensitivity: 'base' });
  });
  // El color es de la tienda, no de la linea: el mismo por kilo que por unidad. A partir de la
  // novena todas comparten el gris, porque inventar mas tonos los haria indistinguibles.
  const nombres = [...new Set(tiendas.map(({ tienda }) => tienda))];
  return tiendas
    .map(({ tienda, unidad, filas }) => {
      const puntos = filas
        .map((fila, orden) => ({
          ms: parseInstant(fila.observed_at)?.getTime() ?? NaN,
          minor: Number(fila.unit_price_minor),
          orden
        }))
        .filter((punto) => Number.isFinite(punto.ms) && Number.isFinite(punto.minor))
        // El tiempo hacia arriba; y en el empate a instante, gana el que el API conto primero:
        // `/prices` llega de nuevo a viejo, asi que «el ultimo de ese dia» es el PRIMERO que
        // llego en la respuesta, no el que cae al final tras un sort estable.
        .sort((a, b) => a.ms - b.ms || b.orden - a.orden)
        .map(({ ms, minor }) => ({ ms, minor }));
      return {
        tienda,
        unidad,
        color: COLORES[nombres.indexOf(tienda)] ?? 'var(--text-tertiary)',
        puntos,
        ultimo: puntos.length ? puntos[puntos.length - 1].minor : 0,
        media: puntos.length
          ? Math.round(puntos.reduce((suma, punto) => suma + punto.minor, 0) / puntos.length)
          : 0,
        observaciones: puntos.length
      };
    })
    .filter((serie) => serie.puntos.length > 0);
}

/** Las marcas de un eje: donde caen y que numero llevan. */
export interface MarcaEje {
  valor: number;
  pos: number;
}

/** La geometria de la grafica: escalas, margenes y marcas, ya resueltas. */
export interface Geometria {
  ancho: number;
  alto: number;
  izq: number;
  der: number;
  arriba: number;
  abajo: number;
  msMin: number;
  msMax: number;
  minorMin: number;
  minorMax: number;
  marcasY: MarcaEje[];
  marcasX: MarcaEje[];
  x(ms: number): number;
  y(minor: number): number;
}

/**
 * Escalas de la grafica. Cuatro reglas que no son negociables:
 *
 *  - el eje Y no empieza en cero si todos los precios viven lejos de cero: una linea que
 *    solo baja «un poco» en un eje de 0 a 100 € miente por omision; el aire es del 8%;
 *  - un solo dia de historia no colapsa el eje X: se le da un dia de aire a cada lado;
 *  - un solo precio no colapsa el eje Y: ±10 centimos de aire;
 *  - `null` cuando no hay nada que dibujar —la pantalla pone su vacio, no la geometria.
 */
export function geometria(
  series: SerieTienda[],
  ancho = 720,
  alto = 280,
  der = 14
): Geometria | null {
  const puntos = series.flatMap((serie) => serie.puntos);
  if (puntos.length === 0) return null;

  let msMin = Infinity;
  let msMax = -Infinity;
  let minorMin = Infinity;
  let minorMax = -Infinity;
  for (const punto of puntos) {
    msMin = Math.min(msMin, punto.ms);
    msMax = Math.max(msMax, punto.ms);
    minorMin = Math.min(minorMin, punto.minor);
    minorMax = Math.max(minorMax, punto.minor);
  }
  if (msMax === msMin) {
    msMin -= 12 * 3600 * 1000;
    msMax += 12 * 3600 * 1000;
  }
  if (minorMax === minorMin) {
    minorMin = Math.max(0, minorMin - 10);
    minorMax = minorMax + 10;
  } else {
    const aire = (minorMax - minorMin) * 0.08;
    minorMin = Math.max(0, Math.round(minorMin - aire));
    minorMax = Math.round(minorMax + aire);
  }

  const izq = 56;
  const arriba = 14;
  const abajo = 30;
  const x = (ms: number): number => izq + ((ms - msMin) / (msMax - msMin)) * (ancho - izq - der);
  const y = (minor: number): number =>
    arriba + (1 - (minor - minorMin) / (minorMax - minorMin)) * (alto - arriba - abajo);

  const marcasY = marcasRedondas(minorMin, minorMax).map((valor) => ({ valor, pos: y(valor) }));
  const tramos = ancho < 480 ? 2 : 4;
  const marcasX: MarcaEje[] = Array.from({ length: tramos + 1 }, (_, paso) => {
    const valor = Math.round(msMin + ((msMax - msMin) * paso) / tramos);
    return { valor, pos: x(valor) };
  });

  return {
    ancho,
    alto,
    izq,
    der,
    arriba,
    abajo,
    msMin,
    msMax,
    minorMin,
    minorMax,
    marcasY,
    marcasX,
    x,
    y
  };
}

/** Precios redondos dentro del eje: 1,20 €, 1,40 €… y no 1,37 €. */
function marcasRedondas(min: number, max: number): number[] {
  const bruto = Math.max(1, (max - min) / 5);
  const base = 10 ** Math.floor(Math.log10(bruto));
  const paso = Math.max(
    1,
    [1, 2, 5, 10].map((n) => n * base).find((n) => n >= bruto)!
  );
  const marcas: number[] = [];
  for (let valor = Math.ceil(min / paso) * paso; valor <= max; valor += paso) marcas.push(valor);
  return marcas;
}

/** El `d` de una serie: escalones, porque un precio vale hasta la compra siguiente. */
export function caminoDe(serie: SerieTienda, g: Geometria): string {
  return serie.puntos
    .map((punto, indice) => {
      const x = g.x(punto.ms).toFixed(1);
      const y = g.y(punto.minor).toFixed(1);
      return indice === 0 ? `M${x},${y}` : `H${x} V${y}`;
    })
    .join(' ');
}

/** Los instantes en los que alguna tienda apunto un precio, sin repetir y en orden. */
export function fechasDe(series: SerieTienda[]): number[] {
  return [...new Set(series.flatMap((serie) => serie.puntos.map(({ ms }) => ms)))].sort(
    (a, b) => a - b
  );
}

/** Lo que costaba en esa tienda en un momento dado: su ultima compra hasta entonces. */
export function precioEn(serie: SerieTienda, ms: number): number | null {
  return serie.puntos.filter((punto) => punto.ms <= ms).at(-1)?.minor ?? null;
}

/** Separa los nombres del final de linea para que dos precios parecidos no se pisen. */
export function etiquetasFinales(
  etiquetas: { texto: string; y: number }[]
): { texto: string; y: number }[] {
  const ordenadas = [...etiquetas].sort((a, b) => a.y - b.y);
  for (let i = 1; i < ordenadas.length; i++) {
    ordenadas[i] = { ...ordenadas[i], y: Math.max(ordenadas[i].y, ordenadas[i - 1].y + 15) };
  }
  return ordenadas;
}
