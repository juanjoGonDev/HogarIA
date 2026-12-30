import { ProductOffersComponent } from '../../shared/components/product-offers.component';
import { UnitLabelPipe, pricePerLabel } from '../../shared/pipes/unit-label.pipe';
import { MEAL_LABEL_KEYS, pantryCategoryLabel } from '../../core/i18n/labels';
import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { PantryService } from '../../core/services/pantry.service';
import { ShoppingService } from '../../core/services/shopping.service';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { I18nService } from '../../core/services/i18n.service';
import type { TranslationKey } from '../../core/i18n';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { IconComponent } from '../../shared/components/ui/icon/icon.component';
import { BadgeComponent } from '../../shared/components/ui/badge/badge.component';
import { TagComponent } from '../../shared/components/ui/tag/tag.component';
import { ButtonComponent } from '../../shared/components/ui/button/button.component';
import { InputComponent } from '../../shared/components/ui/input/input.component';
import { ModalComponent } from '../../shared/components/ui/modal/modal.component';
import { TooltipComponent } from '../../shared/components/ui/tooltip/tooltip.component';
import { CatalogLabelPipe } from '../../shared/pipes/catalog-label.pipe';
import { syncTabWithUrl } from '../../core/utils/tab-url';
import { dateLocale, daysUntil, formatDateTime, formatDay, toDayKey } from '../../core/time';
import {
  productKeyOf,
  formatMoney,
  type PriceObservation
} from '../../shared/models/shopping.model';
import type { PantryProduct } from '../../shared/models/pantry.model';
import { colorDeCategoria } from './pantry-gestor.util';
import { seriesPorTienda, type SerieTienda } from './precio-chart.util';
import { PriceChartComponent } from './price-chart.component';
import { PantryProductImageEditorComponent } from './pantry-product-image-editor.component';

type ItemTab = 'detalles' | 'precios' | 'imagen';

/**
 * La ficha del articulo de inventario (HOGARIA-SPEC ## 12ai).
 *
 * La tabla de la despensa dice QUE hay; aqui se dice QUE ES: sus caracteristicas, su caducidad,
 * sus alias, su huella en la cesta —y su historia de precios por tienda, con grafica. Todo en
 * una URL propia (`/pantry/inventario/:id`) porque un F5 a media lectura no puede tirar la
 * pantalla, y con la pestana en la query (`?tab=precios`) porque enlazar «lo que cuesta alla»
 * es la mitad de la gracia de tener la historia.
 *
 * Lo que esta pantalla NO hace: mover el stock (eso vive en la despensa, con sus motivos) ni
 * editar la ficha (eso vive en su propia pantalla, `inventario/:id/editar`).
 */
@Component({
  selector: 'app-pantry-item',
  standalone: true,
  imports: [
    ProductOffersComponent,
    UnitLabelPipe,
    CommonModule,
    RouterLink,
    TranslatePipe,
    IconComponent,
    BadgeComponent,
    TagComponent,
    TooltipComponent,
    FormsModule,
    ButtonComponent,
    InputComponent,
    ModalComponent,
    PriceChartComponent,
    CatalogLabelPipe,
    PantryProductImageEditorComponent
  ],
  template: `
    <div class="item">
      <a routerLink="/pantry" class="item__volver" data-app-bar="back" data-test="item-volver">
        <app-icon name="chevron_left" [size]="16" [label]="null" />
        <span>{{ 'pantry.item_volver' | t }}</span>
      </a>

      @if (item(); as art) {
        <header class="item__cabecera">
          <div class="item__identidad">
            <span class="item__punto" [style.background]="colorDe(art)" aria-hidden="true"></span>
            <div class="item__titular">
              <h1 class="item__nombre">{{ art.name | catalog }}</h1>
              <p class="item__clase">{{ etiquetaCategoria(art) }}</p>
            </div>
          </div>
          <div class="item__estado">
            <app-badge [variant]="art.inPantry ? 'success' : 'neutral'" size="md">
              {{ art.quantity }} {{ art.unit | unit }}
            </app-badge>
            <app-badge variant="secondary" size="md">{{
              etiquetaUbicacion(art.location)
            }}</app-badge>
            @if (estado(art); as e) {
              <app-badge [variant]="e.variant" size="md">{{ e.label }}</app-badge>
            }
          </div>
          <div class="item__acciones">
            <a
              class="item__editar"
              [routerLink]="['/pantry', 'inventario', art.id, 'editar']"
              data-test="item-editar"
            >
              <app-icon name="edit" [size]="16" [label]="null" />
              <span>{{ 'pantry.item_editar' | t }}</span>
            </a>
          </div>
        </header>

        @if (!art.inPantry) {
          <p class="item__aviso" data-test="item-basico">{{ 'pantry.item_basico' | t }}</p>
        }

        <nav class="item__tabs" role="tablist" [attr.aria-label]="'pantry.item_tabs_aria' | t">
          <button
            type="button"
            class="item__tab"
            role="tab"
            [class.item__tab--on]="tab() === 'detalles'"
            [attr.aria-selected]="tab() === 'detalles'"
            data-test="item-tab-detalles"
            (click)="tab.set('detalles')"
          >
            {{ 'pantry.item_tab_detalles' | t }}
          </button>
          <button
            type="button"
            class="item__tab"
            role="tab"
            [class.item__tab--on]="tab() === 'precios'"
            [attr.aria-selected]="tab() === 'precios'"
            data-test="item-tab-precios"
            (click)="tab.set('precios')"
          >
            {{ 'pantry.item_tab_precios' | t }}
            @if (series().length > 0) {
              <span class="item__tab-n">{{ precios().length }}</span>
            }
          </button>
          <button
            type="button"
            class="item__tab"
            role="tab"
            [class.item__tab--on]="tab() === 'imagen'"
            [attr.aria-selected]="tab() === 'imagen'"
            data-test="item-tab-imagen"
            (click)="tab.set('imagen')"
          >
            {{ 'pantry.item_tab_imagen' | t }}
          </button>
        </nav>

        @if (tab() === 'detalles') {
          <section class="item__ficha" data-test="item-detalles">
            <dl class="item__rasgos">
              <div class="item__rasgo">
                <dt class="item__rasgo-etq">{{ 'pantry.categoria' | t }}</dt>
                <dd class="item__rasgo-val">
                  <span
                    class="item__punto item__punto--sm"
                    [style.background]="colorDe(art)"
                  ></span>
                  {{ etiquetaCategoria(art) }}
                </dd>
              </div>
              @if (art.extraCategories.length > 0) {
                <div class="item__rasgo">
                  <dt class="item__rasgo-etq">{{ 'pantry.categorias_adicionales' | t }}</dt>
                  <dd class="item__rasgo-val">
                    <span class="item__alias" data-test="item-categorias-adicionales">
                      @for (nombre of adicionales(art); track nombre) {
                        <app-tag>{{ nombre }}</app-tag>
                      }
                    </span>
                  </dd>
                </div>
              }
              @if (art.mealTypes.length > 0) {
                <div class="item__rasgo">
                  <dt class="item__rasgo-etq">{{ 'pantry.momentos_del_dia' | t }}</dt>
                  <dd class="item__rasgo-val" data-test="item-momentos">{{ momentos(art) }}</dd>
                </div>
              }
              <div class="item__rasgo">
                <dt class="item__rasgo-etq">{{ 'pantry.unidad' | t }}</dt>
                <dd class="item__rasgo-val">{{ art.unit | unit }}</dd>
              </div>
              <div class="item__rasgo">
                <dt class="item__rasgo-etq">{{ 'pantry.ubicacion' | t }}</dt>
                <dd class="item__rasgo-val">{{ etiquetaUbicacion(art.location) }}</dd>
              </div>
              <div class="item__rasgo">
                <dt class="item__rasgo-etq">{{ 'pantry.item_caducidad' | t }}</dt>
                <dd class="item__rasgo-val">
                  @if (art.expirationDate) {
                    {{ art.expirationDate | date: 'dd/MM/yyyy' }}
                  } @else {
                    <span class="item__rasgo-mudo">{{ 'pantry.item_sin_caducidad' | t }}</span>
                  }
                </dd>
              </div>
              <div class="item__rasgo">
                <dt class="item__rasgo-etq">{{ 'pantry.item_codigo_barras' | t }}</dt>
                <dd class="item__rasgo-val item__rasgo-val--mono">
                  @if (art.barcode) {
                    {{ art.barcode }}
                  } @else {
                    <span class="item__rasgo-mudo">—</span>
                  }
                </dd>
              </div>
              <div class="item__rasgo">
                <dt class="item__rasgo-etq">{{ 'pantry.item_registrado' | t }}</dt>
                <dd class="item__rasgo-val">{{ cuando(art.createdAt) }}</dd>
              </div>
              <div class="item__rasgo">
                <dt class="item__rasgo-etq">{{ 'pantry.item_actualizado' | t }}</dt>
                <dd class="item__rasgo-val">{{ cuando(art.updatedAt) }}</dd>
              </div>
              <div class="item__rasgo">
                <dt class="item__rasgo-etq">{{ 'pantry.aliases' | t }}</dt>
                <dd class="item__rasgo-val">
                  @if (art.aliases.length === 0) {
                    <span class="item__rasgo-mudo">—</span>
                  } @else {
                    <span class="item__alias">
                      @for (alias of art.aliases; track alias) {
                        <app-tag>{{ alias }}</app-tag>
                      }
                    </span>
                  }
                </dd>
              </div>
            </dl>

            @if (art.notes) {
              <div class="item__nota">
                <span class="item__rasgo-etq">{{ 'pantry.notas_producto' | t }}</span>
                <p class="item__nota-texto">{{ art.notes }}</p>
              </div>
            }

            <p class="item__huella" data-test="item-huella">
              <span>{{ 'pantry.lineas_de_cesta' | t: { n: art.impact.listLines } }}</span>
              <span class="item__huella-sep" aria-hidden="true">·</span>
              <span>{{
                'pantry.observaciones_precio' | t: { n: art.impact.priceObservations }
              }}</span>
            </p>
          </section>
        } @else if (tab() === 'imagen') {
          <app-pantry-product-image-editor
            [producto]="art"
            (imageChange)="actualizarImagen($event)"
          />
        } @else {
          <section class="item__precios" data-test="item-precios">
            <app-product-offers #offers [name]="art.name" />
            @if (preciosCargando()) {
              <p class="item__cargando">{{ 'pantry.item_cargando_precios' | t }}</p>
            } @else if (series().length === 0) {
              @if (!offers.comparison()?.offers?.length) {
                <div class="item__vacio" data-test="item-precios-vacio">
                  <app-icon name="receipt_long" [size]="28" [label]="null" />
                  <p class="item__vacio-titulo">{{ 'pantry.item_precios_vacio' | t }}</p>
                  <p class="item__vacio-texto">{{ 'pantry.item_precios_vacio_texto' | t }}</p>
                </div>
              }
            } @else {
              <ul class="item__tiendas">
                @for (serie of series(); track $index) {
                  <li class="item__tienda" data-test="item-tienda">
                    <span class="item__tienda-muestra" [style.background]="serie.color"></span>
                    <div class="item__tienda-cuerpo">
                      <p class="item__tienda-nombre">{{ nombreTienda(serie.tienda) }}</p>
                      <p class="item__tienda-cifras">
                        <span class="item__tienda-precio">{{ dinero(serie.ultimo) }}</span>
                        <span class="item__tienda-por">{{ porCada(serie.unidad) }}</span>
                      </p>
                      <p class="item__tienda-meta">
                        {{ 'pantry.item_media' | t }} {{ dinero(serie.media) }} ·
                        {{ serie.observaciones }} {{ 'pantry.item_observaciones' | t }}
                      </p>
                    </div>
                  </li>
                }
              </ul>

              <div class="item__grafica">
                <h2 class="item__grafica-titulo">{{ 'pantry.item_grafica' | t }}</h2>
                <app-price-chart [series]="series()" />
              </div>

              <div class="item__historial">
                <h2 class="item__grafica-titulo">{{ 'pantry.item_historial' | t }}</h2>
                <ul class="item__tabla">
                  <li class="item__fila item__fila--cab">
                    <span>{{ 'pantry.item_fecha' | t }}</span>
                    <span>{{ 'pantry.item_tienda' | t }}</span>
                    <span class="item__fila--fin">{{ 'pantry.item_pagado' | t }}</span>
                    <span class="item__fila--fin"></span>
                  </li>
                  @for (obs of precios(); track obs.id) {
                    <li class="item__fila" [attr.data-test]="'item-precio-' + obs.id">
                      <span class="item__fila-fecha">{{ cuando(obs.observed_at) }}</span>
                      <span class="item__fila-tienda">{{
                        nombreTienda(obs.store_name?.trim() || null)
                      }}</span>
                      <span class="item__fila--fin item__fila-pago">
                        {{ dinero(obs.price_minor) }}
                        @if (obs.unit_price_minor !== obs.price_minor) {
                          <span class="item__fila-pack"
                            >{{ cantidad(obs.quantity) }} {{ obs.unit | unit }} ·
                            {{ dinero(obs.unit_price_minor) }} {{ porCada(obs.price_unit) }}</span
                          >
                        }
                      </span>
                      <span class="item__fila--fin item__fila-acciones">
                        <app-tooltip position="left" [text]="'pantry.item_cambiar_fecha' | t">
                          <button
                            type="button"
                            class="item__cambiar"
                            [attr.aria-label]="'pantry.item_cambiar_fecha' | t"
                            (click)="abrirFecha(obs)"
                          >
                            <app-icon name="edit" [size]="15" [label]="null" />
                          </button>
                        </app-tooltip>
                        <app-tooltip position="left" [text]="'pantry.item_quitar_precio' | t">
                          <button
                            type="button"
                            class="item__quitar"
                            [attr.aria-label]="'pantry.item_quitar_precio' | t"
                            (click)="quitarPrecio(obs)"
                          >
                            <app-icon name="delete" [size]="15" [label]="null" />
                          </button>
                        </app-tooltip>
                      </span>
                    </li>
                  }
                </ul>
              </div>
            }
          </section>
        }
      } @else if (fallo()) {
        <div class="item__vacio" data-test="item-no-encontrado">
          <app-icon name="search" [size]="28" [label]="null" />
          <p class="item__vacio-titulo">{{ 'pantry.item_no_encontrado' | t }}</p>
          <p class="item__vacio-texto">{{ 'pantry.item_no_encontrado_texto' | t }}</p>
          <a routerLink="/pantry" class="item__editar">{{ 'pantry.item_volver' | t }}</a>
        </div>
      } @else {
        <p class="item__cargando">{{ 'pantry.item_cargando' | t }}</p>
      }
    </div>

    <app-modal
      [isOpen]="precioEditado() !== null"
      (isOpenChange)="cerrarFecha()"
      [title]="'pantry.item_cambiar_fecha' | t"
      [safeAreaAware]="true"
      size="sm"
    >
      @if (precioEditado(); as obs) {
        <form class="item__fecha-form" data-test="item-fecha-form" (ngSubmit)="guardarFecha()">
          <app-input
            id="item-fecha-precio"
            name="purchaseDate"
            type="date"
            [label]="'pantry.item_fecha' | t"
            [required]="true"
            [max]="hoy"
            [helper]="obs.receipt_id ? ('pantry.item_cambiar_fecha_ticket' | t) : ''"
            [error]="fechaFutura() ? ('pantry.item_fecha_futura' | t) : ''"
            [ngModel]="fechaDraft()"
            (ngModelChange)="fechaDraft.set($event)"
          />
          <div class="item__fecha-acciones">
            <app-button variant="ghost" type="button" (onClick)="cerrarFecha()">
              {{ 'common.cancel' | t }}
            </app-button>
            <app-button
              variant="primary"
              type="submit"
              [disabled]="!fechaGuardable()"
              [loading]="fechaGuardando()"
            >
              {{ 'common.save' | t }}
            </app-button>
          </div>
        </form>
      }
    </app-modal>
  `,
  styles: [
    `
      .item {
        display: flex;
        flex-direction: column;
        gap: var(--space-5);
        max-width: 880px;
        margin: 0 auto;
        padding-block: var(--container-padding);
      }
      .item__volver {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
        align-self: flex-start;
        font-size: var(--text-sm);
        font-weight: var(--font-semibold);
        color: var(--text-secondary);
        text-decoration: none;
        padding: var(--space-1) var(--space-2) var(--space-1) var(--space-1);
        border-radius: var(--radius-md);
        transition: var(--transition-fast);
      }
      .item__volver:hover {
        color: var(--primary-dark);
        background: var(--bg-tertiary);
      }

      /* ── cabecera ── */
      .item__cabecera {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-4);
        background: var(--bg-secondary);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-xl);
        box-shadow: var(--shadow-sm);
        padding: var(--space-5) var(--space-6);
      }
      .item__identidad {
        display: flex;
        align-items: center;
        gap: var(--space-3);
        flex: 1 1 260px;
        min-width: 0;
      }
      .item__punto {
        width: 14px;
        height: 14px;
        border-radius: var(--radius-full);
        flex: none;
      }
      .item__punto--sm {
        width: 10px;
        height: 10px;
      }
      .item__titular {
        min-width: 0;
      }
      .item__nombre {
        margin: 0;
        font-family: var(--font-display);
        font-size: var(--text-2xl);
        font-weight: var(--font-bold);
        color: var(--text-primary);
        line-height: 1.15;
        overflow-wrap: anywhere;
      }
      .item__clase {
        margin: var(--space-1) 0 0;
        font-size: var(--text-sm);
        color: var(--text-secondary);
      }
      .item__estado {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
      }
      .item__acciones {
        display: flex;
        justify-content: flex-end;
      }
      .item__editar {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
        font-size: var(--text-sm);
        font-weight: var(--font-semibold);
        color: var(--white);
        background: var(--primary-fill);
        border-radius: var(--radius-md);
        padding: var(--space-2) var(--space-4);
        text-decoration: none;
        transition: var(--transition-fast);
      }
      .item__editar:hover {
        background: var(--primary-hover);
        color: var(--bg-secondary);
      }

      .item__aviso {
        margin: 0;
        font-size: var(--text-sm);
        color: var(--text-secondary);
        background: var(--bg-tertiary);
        border: 1px dashed var(--border-strong);
        border-radius: var(--radius-md);
        padding: var(--space-3) var(--space-4);
      }

      /* ── pestanas ── */
      .item__tabs {
        display: flex;
        gap: var(--space-2);
        border-bottom: 1px solid var(--border-default);
      }
      .item__tab {
        display: inline-flex;
        align-items: center;
        min-height: 44px;
        gap: var(--space-2);
        font-size: var(--text-sm);
        font-weight: var(--font-semibold);
        color: var(--text-secondary);
        background: none;
        border: none;
        border-bottom: 2px solid transparent;
        padding: var(--space-2) var(--space-3) var(--space-3);
        cursor: pointer;
        transition: var(--transition-fast);
      }
      .item__tab:hover {
        color: var(--text-primary);
      }
      .item__tab--on {
        color: var(--primary-dark);
        border-bottom-color: var(--primary);
      }
      .item__tab-n {
        font-size: var(--text-xs);
        font-variant-numeric: tabular-nums;
        background: var(--bg-tertiary);
        border-radius: var(--radius-full);
        padding: 0 var(--space-2);
      }

      /* ── detalles ── */
      .item__ficha {
        display: flex;
        flex-direction: column;
        gap: var(--space-4);
      }
      .item__rasgos {
        margin: 0;
        padding: 0 var(--space-4);
        background: var(--bg-secondary);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
      }
      .item__rasgo {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-4);
        min-height: 48px;
        padding-block: var(--space-2);
      }
      .item__rasgo + .item__rasgo {
        border-top: 1px solid var(--border-default);
      }
      .item__rasgo > .item__rasgo-etq {
        flex: none;
        font-size: var(--text-sm);
        font-weight: var(--font-normal);
        color: var(--text-secondary);
        text-transform: none;
        letter-spacing: 0;
      }
      .item__rasgo-etq {
        font-size: var(--text-xs);
        font-weight: var(--font-semibold);
        color: var(--text-tertiary);
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }
      .item__rasgo-val {
        justify-content: flex-end;
        margin: 0;
        text-align: right;
        font-size: var(--text-sm);
        color: var(--text-primary);
        display: flex;
        align-items: center;
        gap: var(--space-2);
        overflow-wrap: anywhere;
      }
      .item__rasgo-val--mono {
        font-family: var(--font-mono);
      }
      .item__rasgo-mudo {
        color: var(--text-tertiary);
      }
      .item__alias {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-1);
      }
      .item__nota {
        background: var(--bg-secondary);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        padding: var(--space-3) var(--space-4);
      }
      .item__nota-texto {
        margin: var(--space-1) 0 0;
        font-size: var(--text-sm);
        color: var(--text-primary);
        line-height: 1.5;
      }
      .item__huella {
        margin: 0;
        font-size: var(--text-sm);
        color: var(--text-secondary);
        display: flex;
        gap: var(--space-2);
        flex-wrap: wrap;
      }
      .item__huella-sep {
        color: var(--text-tertiary);
      }

      /* ── precios ── */
      .item__cargando {
        margin: 0;
        font-size: var(--text-sm);
        color: var(--text-secondary);
        padding: var(--space-6) 0;
        text-align: center;
      }
      .item__vacio {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: var(--space-2);
        text-align: center;
        color: var(--text-tertiary);
        background: var(--bg-secondary);
        border: 1px dashed var(--border-default);
        border-radius: var(--radius-xl);
        padding: var(--space-8) var(--space-4);
      }
      .item__vacio-titulo {
        margin: 0;
        font-size: var(--text-base);
        font-weight: var(--font-semibold);
        color: var(--text-primary);
      }
      .item__vacio-texto {
        margin: 0;
        font-size: var(--text-sm);
        max-width: 46ch;
        line-height: 1.5;
      }
      .item__tiendas {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
        gap: var(--space-3);
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .item__tienda {
        display: flex;
        gap: var(--space-3);
        background: var(--bg-secondary);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        padding: var(--space-4);
      }
      .item__tienda-muestra {
        width: 4px;
        border-radius: var(--radius-full);
        flex: none;
      }
      .item__tienda-cuerpo {
        min-width: 0;
      }
      .item__tienda-nombre {
        margin: 0;
        font-size: var(--text-sm);
        font-weight: var(--font-semibold);
        color: var(--text-primary);
        overflow-wrap: anywhere;
      }
      .item__tienda-cifras {
        margin: var(--space-1) 0 0;
        display: flex;
        align-items: baseline;
        gap: var(--space-1);
      }
      .item__tienda-precio {
        font-family: var(--font-display);
        font-size: var(--text-xl);
        font-weight: var(--font-bold);
        color: var(--text-primary);
        font-variant-numeric: tabular-nums;
      }
      .item__tienda-por {
        font-size: var(--text-xs);
        color: var(--text-tertiary);
      }
      .item__tienda-meta {
        margin: var(--space-1) 0 0;
        font-size: var(--text-xs);
        color: var(--text-secondary);
      }
      .item__grafica,
      .item__historial {
        background: var(--bg-secondary);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-xl);
        padding: var(--space-5);
      }
      .item__grafica-titulo {
        margin: 0 0 var(--space-4);
        font-size: var(--text-base);
        font-weight: var(--font-semibold);
        color: var(--text-primary);
      }

      /* ── historial ── */
      .item__tabla {
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .item__fila {
        display: grid;
        grid-template-columns: minmax(120px, 1fr) minmax(90px, 1fr) auto 64px;
        gap: var(--space-3);
        align-items: center;
        font-size: var(--text-sm);
        color: var(--text-primary);
        padding: var(--space-2) var(--space-1);
        border-bottom: 1px solid var(--border-default);
      }
      .item__fila:last-child {
        border-bottom: none;
      }
      .item__fila--cab {
        font-size: var(--text-xs);
        font-weight: var(--font-semibold);
        color: var(--text-tertiary);
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }
      .item__fila--fin {
        text-align: right;
        justify-self: end;
      }
      .item__fila-fecha,
      .item__fila-tienda {
        color: var(--text-secondary);
        font-variant-numeric: tabular-nums;
      }
      .item__fila-tienda {
        color: var(--text-primary);
        font-weight: var(--font-semibold);
        overflow-wrap: anywhere;
      }
      .item__fila-pago {
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .item__fila-pack {
        color: var(--text-tertiary);
        font-size: var(--text-xs);
        margin-left: var(--space-1);
      }
      .item__fila-acciones {
        display: inline-flex;
        gap: var(--space-1);
      }
      .item__cambiar,
      .item__quitar {
        display: inline-grid;
        place-items: center;
        width: 28px;
        height: 28px;
        color: var(--text-tertiary);
        background: none;
        border: none;
        border-radius: var(--radius-md);
        cursor: pointer;
        transition: var(--transition-fast);
      }
      .item__cambiar:hover {
        color: var(--primary-dark);
        background: var(--bg-tertiary);
      }
      .item__quitar:hover {
        color: var(--error);
        background: var(--bg-tertiary);
      }

      .item__fecha-form {
        display: flex;
        flex-direction: column;
        gap: var(--space-5);
      }
      .item__fecha-acciones {
        display: flex;
        justify-content: flex-end;
        gap: var(--space-3);
      }

      /* ── movil: la cabecera se apila y el historial respira ── */
      @media (max-width: 640px) {
        .item__cabecera {
          padding: var(--space-4);
        }
        .item__acciones {
          justify-content: flex-start;
        }
        .item__fila {
          grid-template-columns: 1fr auto;
          gap: 0 var(--space-3);
        }
        .item__fila-acciones {
          order: 1;
          margin-right: calc(-1 * var(--space-3));
        }
        .item__fila-tienda,
        .item__fila-pago {
          order: 2;
        }
        .item__cambiar,
        .item__quitar {
          width: 44px;
          height: 44px;
        }
        .item__fila--cab {
          display: none;
        }
      }
    `
  ]
})
export class PantryItemComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly pantry = inject(PantryService);
  private readonly shopping = inject(ShoppingService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(I18nService);

  readonly item = signal<PantryProduct | null>(null);
  readonly fallo = signal(false);
  readonly tab = signal<ItemTab>('detalles');
  readonly precios = signal<PriceObservation[]>([]);
  readonly preciosCargando = signal(false);
  private preciosPedidos = false;
  readonly precioEditado = signal<PriceObservation | null>(null);
  readonly fechaDraft = signal('');
  readonly fechaGuardando = signal(false);
  hoy = toDayKey(new Date());
  readonly fechaFutura = computed(() => this.fechaDraft() > this.hoy);
  readonly fechaGuardable = computed(() => {
    const observacion = this.precioEditado();
    const fecha = this.fechaDraft();
    return (
      !!observacion && !!fecha && !this.fechaFutura() && fecha !== toDayKey(observacion.observed_at)
    );
  });

  readonly series = computed<SerieTienda[]>(() => seriesPorTienda(this.precios()));
  private readonly categoriasPorClave = computed(
    () => new Map(this.pantry.categories().map((categoria) => [categoria.key, categoria]))
  );

  constructor() {
    // La pestana viaja en la URL (?tab=precios) desde el constructor, no desde ngOnInit:
    // `syncTabWithUrl` monta un `effect` y eso solo vive en contexto de inyeccion (el patron
    // del visor de la despensa).
    syncTabWithUrl<ItemTab>({
      param: 'tab',
      values: ['detalles', 'precios'],
      fallback: 'detalles',
      current: () => this.tab(),
      onChange: (tab) => this.tab.set(tab)
    });
    // Los precios se piden la primera vez que hacen falta —la pestana existe aunque la historia
    // no—, y no otra vez: moverse entre pestanas no re-consulta nada.
    effect(() => {
      if (this.tab() === 'precios' && this.item() && !this.preciosPedidos) {
        this.preciosPedidos = true;
        void this.cargarPrecios();
      }
    });
  }

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id') ?? '';
    void this.cargar(id);
  }

  private async cargar(id: string): Promise<void> {
    this.pantry.loadCategories();
    const producto = await this.pantry.getProduct(id);
    if (!producto) {
      this.fallo.set(true);
      return;
    }
    this.item.set(producto);
  }

  actualizarImagen(image: string): void {
    this.item.update((current) => (current ? { ...current, image } : current));
  }

  private async cargarPrecios(): Promise<void> {
    const articulo = this.item();
    if (!articulo) return;
    this.preciosCargando.set(true);
    const filas = await this.shopping.preciosDeProducto(productKeyOf(articulo.name));
    this.precios.set(filas);
    this.preciosCargando.set(false);
  }

  // ── etiquetas ──

  colorDe(articulo: PantryProduct): string {
    return colorDeCategoria(this.categoriasPorClave().get(articulo.category));
  }

  etiquetaCategoria(articulo: PantryProduct): string {
    return articulo.categoryName || articulo.category;
  }

  etiquetaUbicacion(ubicacion: string | null): string {
    const claves: Record<string, TranslationKey> = {
      fridge: 'pantry.nevera',
      freezer: 'pantry.congelador',
      pantry: 'pantry.title',
      counter: 'pantry.encimera'
    };
    const clave: TranslationKey = claves[ubicacion ?? 'pantry'] ?? 'pantry.title';
    return this.i18n.t(clave);
  }

  nombreTienda(tienda: string | null): string {
    return tienda ?? this.i18n.t('pantry.item_sin_tienda');
  }

  cuando(valor: string): string {
    return toDayKey(valor) === valor ? formatDay(valor) : formatDateTime(valor);
  }

  dinero(minor: number): string {
    return formatMoney(minor);
  }

  cantidad(valor: number): string {
    return valor.toLocaleString(dateLocale(), { maximumFractionDigits: 3 });
  }

  porCada(unidad: string): string {
    return pricePerLabel(unidad, (key) => this.i18n.t(key));
  }

  adicionales(articulo: PantryProduct): string[] {
    return articulo.extraCategories.map((clave) => {
      const categoria = this.categoriasPorClave().get(clave);
      return categoria ? pantryCategoryLabel(categoria, (key) => this.i18n.t(key)) : clave;
    });
  }

  momentos(articulo: PantryProduct): string {
    return articulo.mealTypes.map((momento) => this.i18n.t(MEAL_LABEL_KEYS[momento])).join(', ');
  }

  /** El mismo semaforo de la tabla de la despensa, contado aqui una sola vez. */
  estado(articulo: PantryProduct): { variant: 'error' | 'warning'; label: string } | null {
    if (!articulo.expirationDate) return null;
    const dias = daysUntil(articulo.expirationDate);
    if (dias === null) return null;
    if (dias < 0) return { variant: 'error', label: this.i18n.t('pantry.caducado') };
    if (dias === 0) return { variant: 'warning', label: this.i18n.t('pantry.caduca_hoy') };
    if (dias <= 3) {
      return { variant: 'warning', label: this.i18n.t('pantry.caduca_en_dias', { days: dias }) };
    }
    return null;
  }

  // ── acciones ──

  abrirFecha(observacion: PriceObservation): void {
    this.hoy = toDayKey(new Date());
    this.fechaDraft.set(toDayKey(observacion.observed_at));
    this.precioEditado.set(observacion);
  }

  cerrarFecha(): void {
    if (!this.fechaGuardando()) this.precioEditado.set(null);
  }

  async guardarFecha(): Promise<void> {
    const observacion = this.precioEditado();
    if (!observacion || !this.fechaGuardable() || this.fechaGuardando()) return;
    this.fechaGuardando.set(true);
    const guardada = await this.shopping.updatePriceDate(observacion.id, this.fechaDraft());
    this.fechaGuardando.set(false);
    if (!guardada) return;
    this.precios.update((lista) =>
      lista
        .map((precio) =>
          precio.id === guardada.id ||
          (guardada.receipt_id && precio.receipt_id === guardada.receipt_id)
            ? { ...precio, observed_at: guardada.observed_at }
            : precio
        )
        .sort((a, b) => b.observed_at.localeCompare(a.observed_at))
    );
    this.precioEditado.set(null);
    this.toast.success(this.i18n.t('pantry.item_fecha_cambiada'));
  }

  async quitarPrecio(observacion: PriceObservation): Promise<void> {
    const aceptado = await this.confirm.confirm({
      title: this.i18n.t('pantry.item_quitar_precio_titulo'),
      message: this.i18n.t('pantry.item_quitar_precio_mensaje', {
        tienda: this.nombreTienda(observacion.store_name?.trim() || null),
        fecha: this.cuando(observacion.observed_at)
      }),
      confirmText: this.i18n.t('shopping_list_detail.quitar'),
      variant: 'danger'
    });
    if (!aceptado) return;
    if ((await this.shopping.deletePrice(observacion.id)) === null) return;
    this.precios.update((lista) => lista.filter((precio) => precio.id !== observacion.id));
    this.toast.success(this.i18n.t('pantry.item_precio_quitado'));
  }
}
