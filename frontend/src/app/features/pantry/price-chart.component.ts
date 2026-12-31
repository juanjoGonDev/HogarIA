import {
  AfterViewInit,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  signal,
  viewChild
} from '@angular/core';

import { I18nService } from '../../core/services/i18n.service';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { dateLocale, formatDay } from '../../core/time';
import { pricePerLabel } from '../../shared/pipes/unit-label.pipe';
import { formatMoney } from '../../shared/models/shopping.model';
import {
  caminoDe,
  etiquetasFinales,
  fechasDe,
  geometria,
  precioEn,
  type SerieTienda
} from './precio-chart.util';

const DIA_MS = 24 * 3600 * 1000;
const RANGOS = [
  { dias: 90, clave: 'pantry.chart_3_months' },
  { dias: 365, clave: 'pantry.chart_1_year' },
  { dias: null, clave: 'pantry.chart_all' }
] as const;

/**
 * La grafica de precios por tienda (HOGARIA-SPEC ## 12ai): una linea escalonada por tienda, porque
 * un precio vale hasta que se vuelve a comprar. El SVG mide lo que mide la pantalla: escalar un
 * dibujo fijo dejaba las letras a la mitad en el movil. Solo comparte eje lo que se mide igual.
 */
@Component({
  selector: 'app-price-chart',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    <div class="grafica" data-test="precios-grafica">
      @if (unidades().length > 1 || rangos().length > 0) {
        <div class="grafica__filtros">
          @if (unidades().length > 1) {
            <div class="grafica__grupo" role="group" [attr.aria-label]="'pantry.chart_unit' | t">
              @for (opcion of unidades(); track opcion) {
                <button
                  type="button"
                  class="grafica__opcion"
                  [attr.aria-pressed]="opcion === unidad()"
                  (click)="unidadElegida.set(opcion)"
                >
                  {{ porUnidad(opcion) }}
                </button>
              }
            </div>
          }
          @if (rangos().length > 0) {
            <div class="grafica__grupo" role="group" [attr.aria-label]="'pantry.chart_range' | t">
              @for (opcion of rangos(); track opcion.clave) {
                <button
                  type="button"
                  class="grafica__opcion"
                  [attr.aria-pressed]="opcion.dias === rango()"
                  (click)="rango.set(opcion.dias)"
                >
                  {{ opcion.clave | t }}
                </button>
              }
            </div>
          }
        </div>
      }

      <div class="grafica__lienzo" #lienzo>
        @if (geo(); as g) {
          <svg
            class="grafica__svg"
            [attr.width]="g.ancho"
            [attr.height]="g.alto"
            role="img"
            [attr.aria-label]="'pantry.item_grafica_aria' | t"
          >
            @for (marca of g.marcasY; track marca.valor) {
              <line
                class="grafica__rejilla"
                [attr.x1]="g.izq"
                [attr.x2]="g.ancho - g.der"
                [attr.y1]="marca.pos"
                [attr.y2]="marca.pos"
              />
              <text
                class="grafica__texto"
                [attr.x]="g.izq - 8"
                [attr.y]="marca.pos + 4"
                text-anchor="end"
              >
                {{ dinero(marca.valor) }}
              </text>
            }
            @for (marca of marcasXVisibles(); track marca.etiqueta) {
              <text
                class="grafica__texto grafica__texto--x"
                [attr.x]="marca.pos"
                [attr.y]="g.alto - 8"
                [attr.text-anchor]="marca.ancla"
              >
                {{ marca.etiqueta }}
              </text>
            }
            @if (activo(); as a) {
              <line
                class="grafica__guia"
                [attr.x1]="a.x"
                [attr.x2]="a.x"
                [attr.y1]="g.arriba"
                [attr.y2]="g.alto - g.abajo"
              />
            }
            @for (serie of visibles(); track clave(serie)) {
              @if (serie.puntos.length > 1) {
                <path
                  class="grafica__linea"
                  [attr.d]="caminoDe(serie)"
                  [style.stroke]="serie.color"
                />
              }
              @for (punto of serie.puntos; track $index) {
                <circle
                  class="grafica__punto"
                  [attr.cx]="g.x(punto.ms)"
                  [attr.cy]="g.y(punto.minor)"
                  [style.fill]="serie.color"
                  r="4"
                />
              }
            }
            @for (etiqueta of finales(); track etiqueta.texto) {
              <text
                class="grafica__final"
                [attr.x]="g.ancho - g.der + 10"
                [attr.y]="etiqueta.y + 4"
              >
                {{ etiqueta.texto }}
              </text>
            }
          </svg>
          <div
            class="grafica__cursor"
            role="slider"
            tabindex="0"
            data-test="precio-cursor"
            [attr.aria-label]="'pantry.chart_cursor' | t"
            aria-valuemin="0"
            [attr.aria-valuemax]="fechas().length - 1"
            [attr.aria-valuenow]="activo()?.indice ?? fechas().length - 1"
            [attr.aria-valuetext]="lectura()"
            (pointermove)="apuntar($event)"
            (pointerdown)="apuntar($event)"
            (pointerleave)="$event.pointerType === 'mouse' && indice.set(null)"
            (focus)="indice.set(activo()?.indice ?? fechas().length - 1)"
            (blur)="indice.set(null)"
            (keydown)="mover($event)"
          ></div>
          @if (activo(); as a) {
            <div
              class="grafica__globo"
              [style.--x]="a.x + 'px'"
              [class.grafica__globo--izquierda]="a.x > g.ancho / 2"
              aria-hidden="true"
              data-test="precio-globo"
            >
              <span class="grafica__globo-fecha">{{ fecha(a.ms) }}</span>
              @for (fila of a.filas; track clave(fila.serie)) {
                <span class="grafica__globo-fila">
                  <span class="grafica__muestra" [style.background]="fila.serie.color"></span>
                  <span class="grafica__globo-tienda">{{ nombreDe(fila.serie.tienda) }}</span>
                  <strong>{{ dinero(fila.minor) }} {{ porUnidad(fila.serie.unidad) }}</strong>
                </span>
              }
            </div>
          }
        }
      </div>

      <ul class="grafica__tiendas">
        @for (serie of deLaUnidad(); track clave(serie)) {
          <li>
            <button
              type="button"
              class="grafica__tienda"
              data-test="item-tienda"
              [attr.aria-pressed]="!ocultas().has(clave(serie))"
              [disabled]="deLaUnidad().length < 2"
              (click)="alternar(serie)"
            >
              <span class="grafica__muestra" [style.background]="serie.color"></span>
              <span class="grafica__nombre">{{ nombreDe(serie.tienda) }}</span>
              <span class="grafica__precio">
                {{ dinero(serie.ultimo) }} {{ porUnidad(serie.unidad) }}
                @if (cambio(serie); as delta) {
                  <span class="grafica__cambio" [class.grafica__cambio--sube]="delta > 0">
                    {{ delta > 0 ? '▲' : '▼' }} {{ porcentaje(delta) }}
                  </span>
                }
              </span>
              <span class="grafica__meta">
                {{ 'pantry.item_media' | t }} {{ dinero(serie.media) }} ·
                {{
                  (serie.observaciones === 1
                    ? 'pantry.chart_one_purchase'
                    : 'pantry.chart_purchases'
                  ) | t: { n: serie.observaciones }
                }}
              </span>
            </button>
          </li>
        }
      </ul>
    </div>
  `,
  styles: [
    `
      :host {
        --serie-1: #257de0;
        --serie-2: #f47230;
        --serie-3: #00b894;
        --serie-4: #f2a600;
        --serie-5: #ee7fac;
        --serie-6: #008a17;
        --serie-7: #6a4ce2;
        --serie-8: #ec4647;
      }
      :host-context([data-theme='dark']) {
        --serie-1: #338ced;
        --serie-2: #e76624;
        --serie-3: #00a888;
        --serie-4: #d28e05;
        --serie-5: #e24d8b;
        --serie-6: #0aac23;
        --serie-7: #9887ef;
        --serie-8: #eb6263;
      }
      .grafica {
        display: grid;
        gap: var(--space-3);
        min-width: 0;
      }
      .grafica__filtros {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        gap: var(--space-2);
      }
      .grafica__grupo {
        display: inline-flex;
        padding: 2px;
        border-radius: var(--radius-md);
        background: var(--bg-tertiary);
      }
      .grafica__opcion {
        min-height: 44px;
        padding: 0 var(--space-3);
        border: 0;
        border-radius: var(--radius-sm);
        background: transparent;
        color: var(--text-secondary);
        font: inherit;
        font-size: var(--text-sm);
        cursor: pointer;
      }
      .grafica__opcion:hover {
        color: var(--text-primary);
      }
      .grafica__opcion[aria-pressed='true'] {
        background: var(--bg-secondary);
        color: var(--text-primary);
        font-weight: var(--font-semibold);
        box-shadow: var(--shadow-sm);
      }
      .grafica__opcion:focus-visible,
      .grafica__cursor:focus-visible,
      .grafica__tienda:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }
      .grafica__lienzo {
        position: relative;
        min-width: 0;
        overflow: hidden;
      }
      .grafica__svg {
        display: block;
      }
      .grafica__rejilla {
        stroke: var(--border-default);
        stroke-width: 1;
      }
      .grafica__guia {
        stroke: var(--border-strong);
        stroke-width: 1;
      }
      .grafica__texto,
      .grafica__final {
        fill: var(--text-secondary);
        font-size: 12px;
        font-variant-numeric: tabular-nums;
      }
      .grafica__final {
        fill: var(--text-primary);
      }
      .grafica__linea {
        fill: none;
        stroke-width: 2;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .grafica__punto {
        stroke: var(--bg-secondary);
        stroke-width: 2;
        paint-order: stroke;
      }
      .grafica__cursor {
        position: absolute;
        inset: 0;
        border-radius: var(--radius-sm);
        cursor: crosshair;
        touch-action: pan-y;
        outline-offset: -2px;
      }
      .grafica__globo {
        position: absolute;
        top: var(--space-1);
        --globo: 192px;
        --sitio: calc(var(--x) + var(--space-3));
        left: clamp(0px, var(--sitio), calc(100% - var(--globo)));
        display: grid;
        gap: 2px;
        box-sizing: border-box;
        width: var(--globo);
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-md);
        background: var(--bg-secondary);
        box-shadow: var(--shadow-md);
        color: var(--text-primary);
        font-size: var(--text-xs);
        pointer-events: none;
      }
      .grafica__globo--izquierda {
        --sitio: calc(var(--x) - var(--globo) - var(--space-3));
      }
      .grafica__globo-fecha {
        color: var(--text-secondary);
      }
      .grafica__globo-fila {
        display: flex;
        align-items: center;
        gap: var(--space-2);
      }
      .grafica__globo-tienda {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .grafica__globo-fila strong {
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
      }
      .grafica__tiendas {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
        gap: var(--space-2);
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .grafica__tienda {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) auto;
        align-items: center;
        gap: 2px var(--space-2);
        width: 100%;
        min-height: 44px;
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-md);
        background: transparent;
        color: var(--text-primary);
        font: inherit;
        font-size: var(--text-sm);
        text-align: start;
        cursor: pointer;
      }
      .grafica__tienda:disabled {
        cursor: default;
      }
      .grafica__tienda:hover:not(:disabled) {
        border-color: var(--border-strong);
      }
      .grafica__tienda[aria-pressed='false'] {
        border-style: dashed;
        color: var(--text-secondary);
      }
      .grafica__tienda[aria-pressed='false'] .grafica__muestra {
        opacity: 0.3;
      }
      .grafica__muestra {
        flex: none;
        width: 10px;
        height: 10px;
        border-radius: var(--radius-full);
      }
      .grafica__nombre {
        overflow: hidden;
        font-weight: var(--font-semibold);
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .grafica__precio {
        font-weight: var(--font-semibold);
        font-variant-numeric: tabular-nums;
      }
      .grafica__cambio {
        color: var(--text-secondary);
        font-size: var(--text-xs);
        font-weight: var(--font-normal);
      }
      .grafica__cambio--sube {
        color: var(--error);
      }
      .grafica__meta {
        grid-column: 2 / -1;
        color: var(--text-secondary);
        font-size: var(--text-xs);
      }
    `
  ]
})
export class PriceChartComponent implements AfterViewInit {
  readonly series = input.required<SerieTienda[]>();

  private readonly i18n = inject(I18nService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly lienzo = viewChild.required<ElementRef<HTMLElement>>('lienzo');

  private readonly ancho = signal(720);
  protected readonly unidadElegida = signal<string | null>(null);
  protected readonly rango = signal<number | null>(null);
  protected readonly ocultas = signal<ReadonlySet<string>>(new Set());
  protected readonly indice = signal<number | null>(null);

  /** La medida con mas compras primero: es la que casi siempre se quiere ver. */
  readonly unidades = computed(() => {
    const compras = new Map<string, number>();
    for (const { unidad, observaciones } of this.series()) {
      compras.set(unidad, (compras.get(unidad) ?? 0) + observaciones);
    }
    return [...compras].sort((a, b) => b[1] - a[1]).map(([unidad]) => unidad);
  });
  readonly unidad = computed(() => {
    const elegida = this.unidadElegida();
    return elegida !== null && this.unidades().includes(elegida) ? elegida : this.unidades()[0];
  });
  readonly deLaUnidad = computed(() =>
    this.series().filter((serie) => serie.unidad === this.unidad())
  );
  private readonly limites = computed(() => {
    const fechas = fechasDe(this.deLaUnidad());
    return { primera: fechas[0] ?? 0, ultima: fechas.at(-1) ?? 0 };
  });
  readonly rangos = computed(() => {
    const { primera, ultima } = this.limites();
    const dias = (ultima - primera) / DIA_MS;
    const utiles = RANGOS.filter((opcion) => opcion.dias === null || opcion.dias < dias);
    return utiles.length > 1 ? utiles : [];
  });
  readonly visibles = computed(() => {
    const dias = this.rango();
    const desde =
      dias === null || this.rangos().length === 0 ? 0 : this.limites().ultima - dias * DIA_MS;
    return this.deLaUnidad()
      .filter((serie) => !this.ocultas().has(this.clave(serie)))
      .map((serie) => ({ ...serie, puntos: serie.puntos.filter(({ ms }) => ms >= desde) }))
      .filter((serie) => serie.puntos.length > 0);
  });
  readonly fechas = computed(() => fechasDe(this.visibles()));

  private readonly conNombres = computed(
    () => this.ancho() >= 560 && this.visibles().length > 1 && this.visibles().length <= 4
  );
  readonly geo = computed(() =>
    geometria(
      this.visibles(),
      this.ancho(),
      this.ancho() < 480 ? 220 : 280,
      this.conNombres() ? 120 : 14
    )
  );
  readonly finales = computed(() => {
    const g = this.geo();
    if (!g || !this.conNombres()) return [];
    return etiquetasFinales(
      this.visibles().map((serie) => ({
        texto: recortar(this.nombreDe(serie.tienda)),
        y: g.y(serie.puntos.at(-1)!.minor)
      }))
    );
  });

  readonly activo = computed(() => {
    const g = this.geo();
    const indice = this.indice();
    if (!g || indice === null) return null;
    const ms = this.fechas()[Math.min(indice, this.fechas().length - 1)];
    const filas = this.visibles()
      .map((serie) => ({ serie, minor: precioEn(serie, ms) }))
      .filter((fila): fila is { serie: SerieTienda; minor: number } => fila.minor !== null)
      .sort((a, b) => a.minor - b.minor);
    return { indice: this.fechas().indexOf(ms), ms, x: g.x(ms), filas };
  });
  protected readonly lectura = computed(() => {
    const activo = this.activo();
    if (!activo) return null;
    const precios = activo.filas.map(
      ({ serie, minor }) =>
        `${this.nombreDe(serie.tienda)} ${formatMoney(minor)} ${this.porUnidad(serie.unidad)}`
    );
    return `${formatDay(activo.ms)}: ${precios.join(', ')}`;
  });

  readonly marcasXVisibles = computed(() => {
    const g = this.geo();
    if (!g) return [];
    const largo = g.msMax - g.msMin > 300 * DIA_MS;
    const formato = new Intl.DateTimeFormat(
      dateLocale(),
      largo ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }
    );
    const vistas = new Set<string>();
    return g.marcasX.flatMap(({ valor, pos }, orden) => {
      const etiqueta = formato.format(valor);
      if (vistas.has(etiqueta)) return [];
      vistas.add(etiqueta);
      const ancla = orden === 0 ? 'start' : orden === g.marcasX.length - 1 ? 'end' : 'middle';
      return [{ pos, etiqueta, ancla }];
    });
  });

  ngAfterViewInit(): void {
    const observador = new ResizeObserver(([entrada]) => {
      const ancho = Math.round(entrada.contentRect.width);
      if (ancho > 0) this.ancho.set(ancho);
    });
    observador.observe(this.lienzo().nativeElement);
    this.destroyRef.onDestroy(() => observador.disconnect());
  }

  protected clave(serie: SerieTienda): string {
    return serie.tienda ?? '';
  }

  protected alternar(serie: SerieTienda): void {
    const ocultas = new Set(this.ocultas());
    const clave = this.clave(serie);
    if (!ocultas.delete(clave)) ocultas.add(clave);
    const quedaAlguna = this.deLaUnidad().some((otra) => !ocultas.has(this.clave(otra)));
    this.ocultas.set(quedaAlguna ? ocultas : new Set());
  }

  protected apuntar(evento: PointerEvent): void {
    const g = this.geo();
    if (!g) return;
    const x = evento.clientX - this.lienzo().nativeElement.getBoundingClientRect().left;
    const distancias = this.fechas().map((ms) => Math.abs(g.x(ms) - x));
    this.indice.set(distancias.indexOf(Math.min(...distancias)));
  }

  protected mover(evento: KeyboardEvent): void {
    const ultimo = this.fechas().length - 1;
    const actual = this.activo()?.indice ?? ultimo;
    const destino = {
      ArrowLeft: Math.max(0, actual - 1),
      ArrowDown: Math.max(0, actual - 1),
      ArrowRight: Math.min(ultimo, actual + 1),
      ArrowUp: Math.min(ultimo, actual + 1),
      Home: 0,
      End: ultimo,
      Escape: null
    }[evento.key];
    if (destino === undefined) return;
    evento.preventDefault();
    this.indice.set(destino);
  }

  nombreDe(tienda: string | null): string {
    return tienda ?? this.i18n.t('pantry.item_sin_tienda');
  }

  dinero(minor: number): string {
    return formatMoney(minor);
  }

  protected porUnidad(unidad: string): string {
    return pricePerLabel(unidad, (key) => this.i18n.t(key));
  }

  protected fecha(ms: number): string {
    return formatDay(ms);
  }

  /** Lo que ha cambiado desde la compra anterior en esa tienda; null si no hay con que comparar. */
  protected cambio(serie: SerieTienda): number | null {
    const anterior = serie.puntos.at(-2)?.minor;
    if (!anterior) return null;
    const delta = (serie.ultimo - anterior) / anterior;
    return Math.abs(delta) < 0.005 ? null : delta;
  }

  protected porcentaje(delta: number): string {
    return new Intl.NumberFormat(dateLocale(), {
      style: 'percent',
      maximumFractionDigits: 0
    }).format(Math.abs(delta));
  }

  protected caminoDe(serie: SerieTienda): string {
    const g = this.geo();
    return g ? caminoDe(serie, g) : '';
  }
}

function recortar(nombre: string): string {
  return nombre.length > 15 ? `${nombre.slice(0, 14)}…` : nombre;
}
