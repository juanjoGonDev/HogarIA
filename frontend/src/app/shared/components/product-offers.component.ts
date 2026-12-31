import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { I18nService } from '../../core/services/i18n.service';
import { ProductCatalogService } from '../../core/services/product-catalog.service';
import {
  isCompleteLink,
  readableContent,
  type PriceComparison,
  type ProductLink,
  type ProductOffer
} from '../models/product-catalog.model';
import { formatMoney } from '../models/shopping.model';
import { ComparablePricePipe, ProductSizePipe } from '../pipes/product-size.pipe';
import { UnitLabelPipe } from '../pipes/unit-label.pipe';
import { ProductLinkFormComponent } from './product-link-form.component';
import { BadgeComponent } from './ui/badge/badge.component';
import { ButtonComponent } from './ui/button/button.component';
import { IconComponent } from './ui/icon/icon.component';
import { ModalComponent } from './ui/modal/modal.component';
import { ToastService } from '../../core/services/toast.service';

/** The last price of one product in every store and size, cheapest first. */
@Component({
  selector: 'app-product-offers',
  standalone: true,
  imports: [
    TranslatePipe,
    ComparablePricePipe,
    ProductSizePipe,
    UnitLabelPipe,
    ProductLinkFormComponent,
    BadgeComponent,
    ButtonComponent,
    IconComponent,
    ModalComponent
  ],
  template: `
    @if (comparison(); as data) {
      @if (data.offers.length > 0) {
        <section class="offers" data-test="product-offers">
          <h2 class="offers__title">
            {{
              data.product
                ? ('product_catalog.comparar_de' | t: { product: data.product.name })
                : ('product_catalog.comparar' | t)
            }}
          </h2>
          <ul class="offers__list">
            @for (offer of data.offers; track $index) {
              <li class="offers__row" data-test="product-offer">
                <div class="offers__what">
                  <p class="offers__store">
                    {{ offer.store ?? ('product_catalog.sin_tienda' | t) }}
                    @if (isCheapest(offer)) {
                      <app-badge variant="success" size="sm">{{
                        'product_catalog.mas_barato' | t
                      }}</app-badge>
                    }
                  </p>
                  <p class="offers__detail">
                    {{ offer.name }}
                    @if (offer.format | packsize; as size) {
                      · {{ size }}
                    }
                  </p>
                </div>
                <div class="offers__price">
                  @if (offer.comparable) {
                    <strong>{{ offer.comparable | unitprice }}</strong>
                  } @else {
                    <span class="offers__missing">{{ 'product_catalog.falta_tamano' | t }}</span>
                  }
                  @if (offer.comparable?.minor !== offer.paidMinor || offer.format) {
                    <span class="offers__detail"
                      >{{ money(offer.paidMinor) }} / {{ offer.soldBy | unit }}</span
                    >
                  }
                </div>
                <button
                  type="button"
                  class="offers__edit"
                  [attr.aria-label]="'product_catalog.editar_formato' | t: { name: offer.name }"
                  (click)="edit(offer)"
                >
                  <app-icon name="edit" [size]="16" [label]="null" />
                </button>
              </li>
            }
          </ul>
        </section>
      }
    }

    <app-modal
      [isOpen]="draft() !== null"
      (isOpenChange)="close()"
      [title]="'product_catalog.titulo_formato' | t"
      [safeAreaAware]="true"
      size="sm"
    >
      @if (draft(); as link) {
        <div class="offers__form">
          <p class="offers__detail">{{ link.name }}{{ link.store ? ' · ' + link.store : '' }}</p>
          <app-product-link-form [value]="link" (valueChange)="draft.set($event)" />
          <div class="offers__actions">
            @if (linked()) {
              <app-button
                variant="ghost"
                type="button"
                [touchTarget]="true"
                [disabled]="saving()"
                (onClick)="separate(link)"
                >{{ 'product_catalog.separar' | t }}</app-button
              >
            }
            <app-button
              variant="primary"
              type="button"
              [touchTarget]="true"
              [disabled]="!complete(link)"
              [loading]="saving()"
              (onClick)="save(link)"
              >{{ 'common.save' | t }}</app-button
            >
          </div>
        </div>
      }
    </app-modal>
  `,
  styles: [
    `
      .offers {
        margin-bottom: var(--space-5);
      }
      .offers,
      .offers__form {
        display: grid;
        gap: var(--space-3);
      }
      .offers__form {
        gap: var(--space-4);
      }
      .offers__title {
        margin: 0;
        font-size: var(--text-base);
        font-weight: var(--font-semibold);
        color: var(--text-primary);
      }
      .offers__list {
        margin: 0;
        padding: 0;
        list-style: none;
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        background: var(--bg-secondary);
      }
      .offers__row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto auto;
        align-items: center;
        gap: var(--space-3);
        padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4);
      }
      .offers__row + .offers__row {
        border-top: 1px solid var(--border-default);
      }
      .offers__store,
      .offers__detail {
        margin: 0;
        overflow-wrap: anywhere;
      }
      .offers__store {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2);
        font-size: var(--text-sm);
        font-weight: var(--font-semibold);
        color: var(--text-primary);
      }
      .offers__detail {
        font-size: var(--text-xs);
        color: var(--text-secondary);
      }
      .offers__price {
        display: grid;
        justify-items: end;
        font-size: var(--text-sm);
        font-variant-numeric: tabular-nums;
        color: var(--text-primary);
      }
      .offers__missing {
        color: var(--color-warning-700);
      }
      .offers__edit {
        display: grid;
        place-items: center;
        width: 44px;
        height: 44px;
        border: none;
        border-radius: var(--radius-md);
        background: none;
        color: var(--text-secondary);
        cursor: pointer;
      }
      .offers__edit:hover {
        background: var(--bg-tertiary);
        color: var(--primary-dark);
      }
      .offers__edit:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: -2px;
      }
      .offers__actions {
        display: flex;
        justify-content: flex-end;
        gap: var(--space-3);
      }
    `
  ]
})
export class ProductOffersComponent {
  private readonly catalog = inject(ProductCatalogService);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(I18nService);

  readonly name = input.required<string>();

  readonly comparison = signal<PriceComparison | null>(null);
  readonly draft = signal<ProductLink | null>(null);
  readonly linked = signal(false);
  readonly saving = signal(false);
  readonly money = formatMoney;
  readonly complete = isCompleteLink;

  constructor() {
    effect(() => {
      const name = this.name();
      untracked(() => void this.load(name));
    });
  }

  isCheapest(offer: ProductOffer): boolean {
    const cheapest = this.comparison()?.cheapest;
    return (
      cheapest?.store === offer.store &&
      cheapest.name === offer.name &&
      cheapest.soldBy === offer.soldBy &&
      cheapest.format?.id === offer.format?.id
    );
  }

  edit(offer: ProductOffer): void {
    const { amount, unit } = readableContent(
      offer.format?.contentAmount ?? null,
      offer.format?.contentUnit ?? null
    );
    this.linked.set(offer.format !== null);
    this.draft.set({
      name: offer.name,
      store: offer.store,
      product: this.comparison()?.product?.name ?? offer.name,
      brand: offer.format?.brand || null,
      packCount: offer.format?.packCount ?? 1,
      contentAmount: amount,
      contentUnit: unit
    });
  }

  close(): void {
    if (!this.saving()) this.draft.set(null);
  }

  async save(link: ProductLink): Promise<void> {
    this.saving.set(true);
    const saved = await this.catalog.link(link);
    await this.finish(saved !== null);
  }

  async separate(link: ProductLink): Promise<void> {
    this.saving.set(true);
    const done = await this.catalog.unlink(link.name, link.store);
    if (done) this.toast.success(this.i18n.t('product_catalog.separado'));
    await this.finish(done);
  }

  private async finish(done: boolean): Promise<void> {
    this.saving.set(false);
    if (!done) {
      this.toast.error(this.i18n.t('product_catalog.error'));
      return;
    }
    this.draft.set(null);
    await this.load(this.name());
  }

  private async load(name: string): Promise<void> {
    const comparison = await this.catalog.compare(name);
    if (name === this.name()) this.comparison.set(comparison);
  }
}
