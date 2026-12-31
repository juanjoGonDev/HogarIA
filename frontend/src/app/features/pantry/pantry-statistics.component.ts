import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Subscription } from 'rxjs';

import type { TranslationKey } from '../../core/i18n';
import { pantryCategoryLabel } from '../../core/i18n/labels';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { I18nService } from '../../core/services/i18n.service';
import { PantryService } from '../../core/services/pantry.service';
import { dateLocale } from '../../core/time';
import { onPageDataChange } from '../../core/utils/household-context';
import { LoadErrorComponent } from '../../shared/components/ui/load-error/load-error.component';
import { LoadingComponent } from '../../shared/components/ui/loading/loading.component';
import type { SpendingShare, SpendingStatistics } from '../../shared/models/pantry.model';
import { formatMoney } from '../../shared/models/shopping.model';

interface Bar {
  label: string;
  value: number;
  text: string;
  note?: string;
}

const VISIBLE_BARS = 6;
const LOCATION_LABELS: Record<string, TranslationKey> = {
  fridge: 'pantry.nevera',
  freezer: 'pantry.congelador',
  pantry: 'pantry.title',
  counter: 'pantry.encimera'
};

@Component({
  selector: 'app-pantry-statistics',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, TranslatePipe, LoadErrorComponent, LoadingComponent],
  template: `
    <ng-template #bars let-items let-title="title">
      @if (items.length > 0) {
        <section class="stats__card">
          <h2 class="stats__title">{{ title }}</h2>
          <ul class="stats__bars">
            @for (bar of items; track $index) {
              <li class="stats__bar">
                <span class="stats__bar-label">{{ bar.label }}</span>
                <span class="stats__bar-value">
                  {{ bar.text }}
                  @if (bar.note) {
                    <small>{{ bar.note }}</small>
                  }
                </span>
                <span class="stats__track" aria-hidden="true">
                  <span class="stats__fill" [style.width.%]="share(bar, items)"></span>
                </span>
              </li>
            }
          </ul>
        </section>
      }
    </ng-template>

    <div class="stats" data-test="pantry-statistics">
      <div class="stats__filters">
        <div class="stats__group" role="group" [attr.aria-label]="'pantry.statistics' | t">
          @for (option of sections; track option.id) {
            <button
              type="button"
              class="stats__option"
              [attr.aria-pressed]="section() === option.id"
              [attr.data-test]="'statistics-' + option.id"
              (click)="section.set(option.id)"
            >
              {{ option.label | t }}
            </button>
          }
        </div>
        @if (section() === 'spending') {
          <div class="stats__group" role="group" [attr.aria-label]="'pantry.chart_range' | t">
            @for (option of periods; track option) {
              <button
                type="button"
                class="stats__option"
                [attr.aria-pressed]="period() === option"
                (click)="choosePeriod(option)"
              >
                {{ 'pantry.stats_months' | t: { n: option } }}
              </button>
            }
          </div>
        }
      </div>

      @if (section() === 'spending') {
        @if (failed()) {
          <app-load-error [message]="'pantry.stats_load_error' | t" (retry)="load()" />
        } @else if (spending()) {
          @if (receipts() === 0) {
            <div class="stats__card stats__empty" data-test="statistics-empty">
              <p>{{ 'pantry.stats_empty' | t }}</p>
              <a class="stats__link" routerLink="/receipts">{{ 'pantry.stats_go_receipts' | t }}</a>
            </div>
          } @else {
            <dl class="stats__figures">
              @for (figure of figures(); track figure.label) {
                <div class="stats__card stats__figure">
                  <dt>{{ figure.label | t }}</dt>
                  <dd>{{ figure.value }}</dd>
                </div>
              }
            </dl>

            <section class="stats__card">
              <h2 class="stats__title">{{ 'pantry.stats_by_month' | t }}</h2>
              <p class="stats__reading" aria-live="polite" data-test="statistics-month">
                <strong>{{ money(current().totalMinor) }}</strong>
                {{ monthName(current().month, 'long') }} · {{ receiptsLabel(current().receipts) }}
              </p>
              <div class="stats__columns">
                @for (month of months(); track month.month) {
                  <button
                    type="button"
                    class="stats__column"
                    [attr.aria-pressed]="month.month === current().month"
                    [attr.aria-label]="
                      monthName(month.month, 'long') + ': ' + money(month.totalMinor)
                    "
                    (mouseenter)="selected.set(month.month)"
                    (focus)="selected.set(month.month)"
                    (click)="selected.set(month.month)"
                  >
                    <span class="stats__well">
                      <span
                        class="stats__rise"
                        [style.height.%]="(month.totalMinor / highestMonth()) * 100"
                      ></span>
                    </span>
                    <span class="stats__month">{{
                      monthName(month.month, 'short').slice(0, 3)
                    }}</span>
                  </button>
                }
              </div>
            </section>

            <div class="stats__grid">
              <ng-container
                [ngTemplateOutlet]="bars"
                [ngTemplateOutletContext]="{
                  $implicit: byCategory(),
                  title: 'pantry.stats_by_category' | t
                }"
              />
              <ng-container
                [ngTemplateOutlet]="bars"
                [ngTemplateOutletContext]="{
                  $implicit: byStore(),
                  title: 'pantry.stats_by_store' | t
                }"
              />
              <ng-container
                [ngTemplateOutlet]="bars"
                [ngTemplateOutletContext]="{
                  $implicit: products(),
                  title: 'pantry.stats_top_products' | t
                }"
              />
            </div>
          }
        } @else {
          <app-loading />
        }
      } @else if (pantry.stats()) {
        <dl class="stats__figures">
          <div class="stats__card stats__figure">
            <dt>{{ 'pantry.en_despensa' | t }}</dt>
            <dd>{{ stockTotal() }}</dd>
          </div>
          <div class="stats__card stats__figure">
            <dt>{{ 'pantry.por_caducar' | t }}</dt>
            <dd>{{ pantry.stats()?.expiringSoon }}</dd>
          </div>
          <div class="stats__card stats__figure">
            <dt>{{ 'pantry.caducados' | t }}</dt>
            <dd>{{ pantry.stats()?.expired }}</dd>
          </div>
        </dl>
        <div class="stats__grid">
          <ng-container
            [ngTemplateOutlet]="bars"
            [ngTemplateOutletContext]="{
              $implicit: stockByLocation(),
              title: 'pantry.stats_by_location' | t
            }"
          />
          <ng-container
            [ngTemplateOutlet]="bars"
            [ngTemplateOutletContext]="{
              $implicit: stockByCategory(),
              title: 'pantry.stats_items_by_category' | t
            }"
          />
        </div>
      } @else {
        <app-loading />
      }
    </div>
  `,
  styles: [
    `
      .stats {
        display: grid;
        gap: var(--space-4);
        min-width: 0;
      }
      .stats__filters {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        gap: var(--space-2);
      }
      .stats__group {
        display: inline-flex;
        padding: 2px;
        border-radius: var(--radius-md);
        background: var(--bg-tertiary);
      }
      .stats__option {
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
      .stats__option:hover {
        color: var(--text-primary);
      }
      .stats__option[aria-pressed='true'] {
        background: var(--bg-secondary);
        color: var(--text-primary);
        font-weight: var(--font-semibold);
        box-shadow: var(--shadow-sm);
      }
      .stats__option:focus-visible,
      .stats__column:focus-visible,
      .stats__link:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }
      .stats__card {
        min-width: 0;
        padding: var(--space-4);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        background: var(--bg-secondary);
      }
      .stats__empty {
        display: grid;
        justify-items: center;
        gap: var(--space-2);
        color: var(--text-secondary);
        text-align: center;
      }
      .stats__empty p {
        margin: 0;
      }
      .stats__link {
        display: inline-flex;
        align-items: center;
        min-height: 44px;
        color: var(--primary-dark);
        font-weight: var(--font-semibold);
      }
      .stats__figures {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
        gap: var(--space-3);
        margin: 0;
      }
      .stats__figure dt {
        color: var(--text-secondary);
        font-size: var(--text-xs);
      }
      .stats__figure dd {
        margin: var(--space-1) 0 0;
        color: var(--text-primary);
        font-family: var(--font-display);
        font-size: var(--text-xl);
        font-weight: var(--font-bold);
      }
      .stats__title {
        margin: 0 0 var(--space-3);
        color: var(--text-primary);
        font-size: var(--text-base);
        font-weight: var(--font-semibold);
      }
      .stats__reading {
        margin: 0 0 var(--space-3);
        color: var(--text-secondary);
        font-size: var(--text-sm);
      }
      .stats__reading strong {
        color: var(--text-primary);
      }
      .stats__columns {
        display: flex;
        gap: 2px;
      }
      .stats__column {
        display: grid;
        flex: 1;
        gap: var(--space-1);
        min-width: 0;
        padding: 0;
        border: 0;
        border-radius: var(--radius-sm);
        background: transparent;
        color: var(--text-secondary);
        font: inherit;
        cursor: pointer;
      }
      .stats__well {
        display: flex;
        align-items: flex-end;
        justify-content: center;
        height: 140px;
        border-bottom: 1px solid var(--border-strong);
      }
      .stats__rise {
        width: min(100%, 32px);
        border-radius: 4px 4px 0 0;
        background: color-mix(in srgb, var(--primary) 45%, var(--bg-secondary));
      }
      .stats__column:hover .stats__rise,
      .stats__column[aria-pressed='true'] .stats__rise {
        background: var(--primary);
      }
      .stats__column[aria-pressed='true'] {
        color: var(--text-primary);
        font-weight: var(--font-semibold);
      }
      .stats__month {
        overflow: hidden;
        font-size: 11px;
        text-align: center;
        white-space: nowrap;
      }
      .stats__grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
        align-items: start;
        gap: var(--space-4);
      }
      .stats__bars {
        display: grid;
        gap: var(--space-3);
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .stats__bar {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 4px var(--space-2);
        color: var(--text-primary);
        font-size: var(--text-sm);
      }
      .stats__bar-label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .stats__bar-value {
        font-variant-numeric: tabular-nums;
      }
      .stats__bar-value small {
        color: var(--text-secondary);
      }
      .stats__track {
        grid-column: 1 / -1;
        height: 8px;
      }
      .stats__fill {
        display: block;
        min-width: 2px;
        height: 100%;
        border-radius: 0 4px 4px 0;
        background: var(--primary);
      }
    `
  ]
})
export class PantryStatisticsComponent {
  protected readonly pantry = inject(PantryService);
  private readonly i18n = inject(I18nService);

  protected readonly sections = [
    { id: 'spending', label: 'pantry.stats_spending' },
    { id: 'stock', label: 'pantry.stats_stock' }
  ] as const;
  protected readonly periods = [3, 6, 12] as const;

  readonly section = signal<'spending' | 'stock'>('spending');
  readonly period = signal<3 | 6 | 12>(6);
  readonly spending = signal<SpendingStatistics | null>(null);
  readonly failed = signal(false);
  protected readonly selected = signal<string | null>(null);
  private request?: Subscription;

  readonly months = computed(() => this.spending()?.months ?? []);
  readonly receipts = computed(() => this.months().reduce((sum, month) => sum + month.receipts, 0));
  protected readonly highestMonth = computed(() =>
    Math.max(1, ...this.months().map((month) => month.totalMinor))
  );
  readonly current = computed(() => {
    const months = this.months();
    return (
      months.find((month) => month.month === this.selected()) ??
      months.at(-1) ?? { month: '', totalMinor: 0, receipts: 0 }
    );
  });
  readonly figures = computed(() => {
    const months = this.months();
    const total = months.reduce((sum, month) => sum + month.totalMinor, 0);
    const active = months.filter((month) => month.receipts > 0).length;
    return [
      { label: 'pantry.stats_this_month', value: formatMoney(months.at(-1)?.totalMinor ?? 0) },
      { label: 'pantry.stats_month_average', value: formatMoney(average(total, active)) },
      { label: 'pantry.stats_receipts', value: String(this.receipts()) },
      { label: 'pantry.stats_receipt_average', value: formatMoney(average(total, this.receipts())) }
    ] as const;
  });

  readonly byStore = computed(() =>
    this.moneyBars(
      this.spending()?.byStore,
      (key) => key ?? this.i18n.t('pantry.item_sin_tienda'),
      (count) => this.receiptsLabel(count)
    )
  );
  readonly byCategory = computed(() =>
    this.moneyBars(this.spending()?.byCategory, (key) => this.categoryName(key))
  );
  readonly products = computed(() =>
    (this.spending()?.products ?? []).map((product) => ({
      label: product.key ?? '',
      value: product.totalMinor,
      text: formatMoney(product.totalMinor),
      note: this.i18n.t(
        product.count === 1 ? 'pantry.chart_one_purchase' : 'pantry.chart_purchases',
        {
          n: product.count
        }
      )
    }))
  );
  readonly stockTotal = computed(() => this.stockByLocation().reduce((n, bar) => n + bar.value, 0));
  readonly stockByLocation = computed(() =>
    this.countBars(this.pantry.stats()?.byLocation, (key) =>
      this.i18n.t(LOCATION_LABELS[key] ?? 'pantry.stats_no_location')
    )
  );
  readonly stockByCategory = computed(() =>
    this.countBars(this.pantry.stats()?.byCategory, (key) => this.categoryName(key))
  );

  constructor() {
    onPageDataChange(() => this.loadAll());
    this.loadAll();
  }

  private loadAll(): void {
    this.spending.set(null);
    this.pantry.loadCategories();
    this.pantry.loadStats();
    this.load();
  }

  load(): void {
    this.request?.unsubscribe();
    this.failed.set(false);
    this.request = this.pantry.spendingStatistics(this.period()).subscribe({
      next: (data) => this.spending.set(data),
      error: () => this.failed.set(true)
    });
  }

  choosePeriod(months: 3 | 6 | 12): void {
    this.period.set(months);
    this.load();
  }

  protected money(minor: number): string {
    return formatMoney(minor);
  }

  protected monthName(month: string, style: 'short' | 'long'): string {
    if (!month) return '';
    return new Intl.DateTimeFormat(dateLocale(), {
      month: style,
      ...(style === 'long' ? { year: 'numeric' as const } : {}),
      timeZone: 'UTC'
    }).format(new Date(`${month}-01T00:00:00Z`));
  }

  protected receiptsLabel(count: number): string {
    return this.i18n.t(count === 1 ? 'pantry.stats_one_receipt' : 'pantry.stats_n_receipts', {
      n: count
    });
  }

  protected share(bar: Bar, bars: Bar[]): number {
    return (bar.value / Math.max(1, ...bars.map(({ value }) => value))) * 100;
  }

  private categoryName(key: string | null): string {
    const custom = this.pantry.categories().find((category) => category.key === key);
    return pantryCategoryLabel(custom ?? key, (label) => this.i18n.t(label));
  }

  private moneyBars(
    shares: SpendingShare[] | undefined,
    label: (key: string | null) => string,
    note?: (count: number) => string
  ): Bar[] {
    return this.fold(
      (shares ?? []).map((share) => ({
        label: label(share.key),
        value: share.totalMinor,
        text: formatMoney(share.totalMinor),
        note: note?.(share.count)
      })),
      formatMoney
    );
  }

  private countBars(counts: Record<string, number> | undefined, label: (key: string) => string) {
    return this.fold(
      Object.entries(counts ?? {})
        .map(([key, value]) => ({ label: label(key), value, text: String(value) }))
        .sort((a, b) => b.value - a.value),
      String
    );
  }

  /** A long tail of tiny bars says nothing: it becomes one bar that still adds up. */
  private fold(bars: Bar[], format: (value: number) => string): Bar[] {
    if (bars.length <= VISIBLE_BARS) return bars;
    const rest = bars.slice(VISIBLE_BARS - 1).reduce((sum, bar) => sum + bar.value, 0);
    return [
      ...bars.slice(0, VISIBLE_BARS - 1),
      { label: this.i18n.t('pantry.stats_others'), value: rest, text: format(rest) }
    ];
  }
}

function average(total: number, count: number): number {
  return count > 0 ? Math.round(total / count) : 0;
}
