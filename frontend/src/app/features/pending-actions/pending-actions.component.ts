import { Component, computed, inject, signal, untracked, effect } from '@angular/core';
import { Router } from '@angular/router';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import type { TranslationKey } from '../../core/i18n';
import { pantryCategoryLabel } from '../../core/i18n/labels';
import { I18nService } from '../../core/services/i18n.service';
import { ACTIONS_PAGE, PendingActionsService } from '../../core/services/pending-actions.service';
import { formatDateTime, formatDay } from '../../core/time';
import { onPageDataChange } from '../../core/utils/household-context';
import { syncTabWithUrl } from '../../core/utils/tab-url';
import { ProductLinkFormComponent } from '../../shared/components/product-link-form.component';
import { BadgeComponent } from '../../shared/components/ui/badge/badge.component';
import { ButtonComponent } from '../../shared/components/ui/button/button.component';
import { CheckboxComponent } from '../../shared/components/ui/checkbox/checkbox.component';
import { LoadErrorComponent } from '../../shared/components/ui/load-error/load-error.component';
import { LoadingComponent } from '../../shared/components/ui/loading/loading.component';
import { ModalComponent } from '../../shared/components/ui/modal/modal.component';
import { ToastService } from '../../core/services/toast.service';
import {
  isCompleteLink,
  type ActionDecision,
  type PendingAction,
  type ProductLink
} from '../../shared/models/product-catalog.model';
import { NearEndDirective } from '../../shared/directives/near-end.directive';
import { ProductSizePipe } from '../../shared/pipes/product-size.pipe';

type ActionsTab = 'pending' | 'resolved';

const KIND_FILTERS = {
  expired_item: 'pending_actions.filtro_expired_item',
  item_category: 'pending_actions.filtro_item_category',
  product_size: 'pending_actions.filtro_product_size',
  product_link: 'pending_actions.filtro_product_link',
  household_meals: 'pending_actions.filtro_household_meals',
  household_tasks: 'pending_actions.filtro_household_tasks'
} as const;

/** Where each planned week is reviewed: the same screens that plan it by hand. */
const PLAN_SCREENS: Record<string, string | null> = {
  household_meals: 'meals',
  household_tasks: null
};

/**
 * The suggested changes, waiting for a person. Each kind of action brings its own summary and
 * editor; a kind this version does not know is still listed and can be marked as reviewed.
 */
@Component({
  selector: 'app-pending-actions',
  standalone: true,
  imports: [
    TranslatePipe,
    ProductSizePipe,
    ProductLinkFormComponent,
    BadgeComponent,
    ButtonComponent,
    CheckboxComponent,
    LoadErrorComponent,
    LoadingComponent,
    ModalComponent,
    NearEndDirective
  ],
  template: `
    <div class="actions">
      <header class="actions__head">
        <div>
          <h1 class="actions__title app-bar-title">{{ 'pending_actions.titulo' | t }}</h1>
          <p class="actions__text">{{ 'pending_actions.subtitulo' | t }}</p>
        </div>
        <app-button
          variant="primary"
          type="button"
          [touchTarget]="true"
          [loading]="scanning()"
          (onClick)="scan()"
          data-test="actions-scan"
          >{{
            (scanning() ? 'pending_actions.buscando' : 'pending_actions.buscar') | t
          }}</app-button
        >
      </header>

      <div class="actions__tabs" role="tablist" [attr.aria-label]="'pending_actions.pestanas' | t">
        @for (option of tabs; track option.id) {
          <button
            type="button"
            role="tab"
            class="actions__tab"
            [class.actions__tab--on]="tab() === option.id"
            [attr.aria-selected]="tab() === option.id"
            [attr.data-test]="'actions-tab-' + option.id"
            (click)="tab.set(option.id)"
          >
            {{ option.label | t }}
            @if (option.id === 'pending' && service.pending() > 0) {
              <app-badge variant="primary" size="sm">{{ service.pending() }}</app-badge>
            }
          </button>
        }
      </div>

      @if (tab() === 'pending' && filters().length > 1) {
        <div class="actions__buttons" role="group" [attr.aria-label]="'pending_actions.tipos' | t">
          <button
            type="button"
            class="actions__chip"
            [attr.aria-pressed]="kind() === null"
            data-test="actions-kind-all"
            (click)="kind.set(null)"
          >
            {{ 'pending_actions.todas' | t: { n: service.pending() } }}
          </button>
          @for (filter of filters(); track filter.id) {
            <button
              type="button"
              class="actions__chip"
              [attr.aria-pressed]="kind() === filter.id"
              [attr.data-test]="'actions-kind-' + filter.id"
              (click)="kind.set(filter.id)"
            >
              {{ filter.label | t: { n: filter.count } }}
            </button>
          }
        </div>
      }

      @if (failed()) {
        <app-load-error [message]="'pending_actions.error_carga' | t" (retry)="load()" />
      } @else if (loading() && actions().length === 0) {
        <app-loading />
      } @else if (actions().length === 0) {
        <div class="actions__empty" data-test="actions-empty">
          @if (tab() === 'pending') {
            <p class="actions__name">{{ 'pending_actions.vacio' | t }}</p>
            <p class="actions__text">{{ 'pending_actions.vacio_texto' | t }}</p>
          } @else {
            <p class="actions__name">{{ 'pending_actions.historial_vacio' | t }}</p>
          }
        </div>
      } @else {
        @if (tab() === 'pending') {
          <div class="actions__bulk" data-test="actions-bulk">
            <app-checkbox
              [label]="
                selected().size > 0
                  ? ('pending_actions.seleccionadas' | t: { n: selected().size })
                  : ('pending_actions.seleccionar_todo' | t)
              "
              [checked]="selected().size === actions().length"
              (checkedChange)="selectAll($event)"
            />
            @if (selected().size > 0) {
              <div class="actions__buttons">
                <app-button
                  variant="ghost"
                  type="button"
                  [touchTarget]="true"
                  [disabled]="busy()"
                  (onClick)="resolve(selectedIds(), 'review')"
                  >{{ 'pending_actions.revisada' | t }}</app-button
                >
                <app-button
                  variant="primary"
                  type="button"
                  [touchTarget]="true"
                  [disabled]="acceptableIds().length === 0"
                  [loading]="busy()"
                  (onClick)="resolve(acceptableIds(), 'accept')"
                  >{{ 'pending_actions.aceptar' | t }}</app-button
                >
              </div>
            }
          </div>
        }

        <ul class="actions__list">
          @for (action of actions(); track action.id) {
            <li class="actions__row" data-test="action-row">
              @if (tab() === 'pending') {
                <app-checkbox
                  [hideLabel]="true"
                  [label]="'pending_actions.seleccionar' | t: { name: titleOf(action) }"
                  [checked]="selected().has(action.id)"
                  (checkedChange)="select(action.id, $event)"
                />
              }
              <button type="button" class="actions__open" (click)="open(action)">
                @if (summaryOf(action); as summary) {
                  <span class="actions__text">{{ summary.what }}</span>
                  <span class="actions__name">{{ summary.name }}</span>
                  <span class="actions__text">{{ summary.why }}</span>
                } @else {
                  @if (linkOf(action); as link) {
                    <span class="actions__text">{{
                      'pending_actions.es_producto'
                        | t: { name: link.name + (link.store ? ' · ' + link.store : '') }
                    }}</span>
                    <span class="actions__name">{{ link.product }}</span>
                    @if (link | packsize; as size) {
                      <span class="actions__text">{{ size }}</span>
                    }
                  } @else {
                    <span class="actions__name">{{ titleOf(action) }}</span>
                  }
                }
                <span class="actions__date">
                  {{ whenOf(action) }}
                  @if (action.status !== 'pending') {
                    · {{ statusOf(action) }}
                  }
                </span>
              </button>
            </li>
          }
        </ul>
        @if (actions().length < total()) {
          <app-button
            class="actions__more"
            variant="ghost"
            type="button"
            [touchTarget]="true"
            [loading]="loading()"
            (onClick)="load(true)"
            [appNearEnd]="actions().length"
            (nearEnd)="load(true)"
            >{{ 'pending_actions.cargar_mas' | t }}</app-button
          >
        }
      }
    </div>

    <app-modal
      [isOpen]="current() !== null"
      (isOpenChange)="close()"
      [title]="current() ? titleOf(current()!) : ''"
      [safeAreaAware]="true"
      size="sm"
    >
      @if (current(); as action) {
        <div class="actions__detail" data-test="action-detail">
          <p class="actions__text">
            {{ whenOf(action) }} · {{ sourceOf(action) }}
            @if (action.status !== 'pending') {
              · {{ statusOf(action) }}
            }
          </p>
          @if (summaryOf(action); as summary) {
            <p class="actions__text">{{ summary.why }}</p>
            @if (action.kind === 'expired_item' && action.status === 'pending') {
              <p class="actions__text">{{ 'pending_actions.caducado_detalle' | t }}</p>
            }
          }
          @if (draft(); as link) {
            <p class="actions__text">
              {{
                'pending_actions.es_producto'
                  | t: { name: link.name + (link.store ? ' · ' + link.store : '') }
              }}
            </p>
            @if (action.status === 'pending') {
              <app-product-link-form [value]="link" (valueChange)="draft.set($event)" />
            } @else {
              <p class="actions__name">{{ link.product }}</p>
              <p class="actions__text">{{ link | packsize }}</p>
            }
          } @else if (!summaryOf(action)) {
            <p class="actions__text">{{ 'pending_actions.tipo_otro_texto' | t }}</p>
          }

          <div class="actions__buttons actions__buttons--end">
            @if (action.status === 'pending') {
              <app-button
                variant="ghost"
                type="button"
                [touchTarget]="true"
                [disabled]="busy()"
                (onClick)="resolve([action.id], 'review')"
                >{{ 'pending_actions.revisada' | t }}</app-button
              >
              @if (draft(); as link) {
                @if (edited()) {
                  <app-button
                    variant="outline"
                    type="button"
                    [touchTarget]="true"
                    [disabled]="busy() || !complete(link)"
                    (onClick)="save()"
                    >{{ 'pending_actions.guardar' | t }}</app-button
                  >
                }
                <app-button
                  variant="primary"
                  type="button"
                  [touchTarget]="true"
                  [disabled]="!complete(link) || lacksSize(action.kind, link)"
                  [loading]="busy()"
                  (onClick)="acceptCurrent()"
                  >{{ 'pending_actions.aceptar' | t }}</app-button
                >
              } @else {
                @if (summaryOf(action); as summary) {
                  <app-button
                    variant="primary"
                    type="button"
                    [touchTarget]="true"
                    [loading]="busy()"
                    (onClick)="acceptCurrent()"
                    >{{ summary.what }}</app-button
                  >
                }
              }
            } @else if (action.status === 'reviewed') {
              <app-button
                variant="primary"
                type="button"
                [touchTarget]="true"
                [loading]="busy()"
                (onClick)="resolve([action.id], 'reopen')"
                >{{ 'pending_actions.reabrir' | t }}</app-button
              >
            }
          </div>
        </div>
      }
    </app-modal>
  `,
  styles: [
    `
      .actions {
        display: grid;
        gap: var(--space-4);
        max-width: 860px;
        margin: 0 auto;
        padding-block: var(--container-padding);
      }
      .actions__head,
      .actions__bulk {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-3);
      }
      .actions__title {
        margin: 0;
        font-size: var(--text-2xl);
        font-weight: var(--font-bold);
        color: var(--text-primary);
      }
      .actions__text,
      .actions__date {
        margin: 0;
        font-size: var(--text-sm);
        color: var(--text-secondary);
        overflow-wrap: anywhere;
      }
      .actions__date {
        font-size: var(--text-xs);
      }
      .actions__name {
        margin: 0;
        font-size: var(--text-base);
        font-weight: var(--font-semibold);
        color: var(--text-primary);
        overflow-wrap: anywhere;
      }
      .actions__tabs {
        display: flex;
        gap: var(--space-2);
        border-bottom: 1px solid var(--border-default);
      }
      .actions__tab {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
        min-height: 44px;
        padding: var(--space-2) var(--space-3) var(--space-3);
        border: none;
        border-bottom: 2px solid transparent;
        background: none;
        font-size: var(--text-sm);
        font-weight: var(--font-semibold);
        color: var(--text-secondary);
        cursor: pointer;
      }
      .actions__tab:hover {
        color: var(--text-primary);
      }
      .actions__tab--on {
        color: var(--primary-dark);
        border-bottom-color: var(--primary);
      }
      .actions__chip {
        min-height: 44px;
        padding: 4px var(--space-3);
        border: 1px solid transparent;
        border-radius: var(--radius-full);
        background: var(--bg-tertiary);
        color: var(--text-secondary);
        font-size: var(--text-xs);
        font-weight: var(--font-medium);
        cursor: pointer;
      }
      .actions__chip[aria-pressed='true'] {
        border-color: currentColor;
        color: var(--primary-dark);
        font-weight: var(--font-semibold);
      }
      .actions__chip:hover {
        border-color: var(--border-strong);
      }
      .actions__chip:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }
      .actions__tab:focus-visible,
      .actions__open:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: -2px;
      }
      .actions__bulk {
        position: sticky;
        top: 0;
        z-index: 1;
        min-height: 52px;
        padding-inline: var(--space-3);
        background: var(--bg-primary);
      }
      .actions__buttons {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
      }
      .actions__buttons--end {
        justify-content: flex-end;
      }
      .actions__list {
        margin: 0;
        padding: 0;
        list-style: none;
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        background: var(--bg-secondary);
        overflow: hidden;
      }
      .actions__row {
        display: flex;
        align-items: center;
        padding-left: var(--space-3);
      }
      .actions__row + .actions__row {
        border-top: 1px solid var(--border-default);
      }
      .actions__open {
        display: grid;
        flex: 1;
        min-width: 0;
        gap: 2px;
        padding: var(--space-3);
        border: none;
        background: none;
        font-family: inherit;
        text-align: left;
        cursor: pointer;
      }
      .actions__open:hover {
        background: var(--bg-tertiary);
      }
      .actions__more {
        justify-self: center;
      }
      .actions__empty {
        display: grid;
        gap: var(--space-1);
        padding: var(--space-8) 0;
        text-align: center;
      }
      .actions__detail {
        display: grid;
        gap: var(--space-4);
      }
    `
  ]
})
export class PendingActionsComponent {
  readonly service = inject(PendingActionsService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(I18nService);

  readonly tabs = [
    { id: 'pending', label: 'pending_actions.pendientes' },
    { id: 'resolved', label: 'pending_actions.resueltas' }
  ] as const;

  readonly tab = signal<ActionsTab>('pending');
  readonly kind = signal<string | null>(null);
  readonly filters = signal<{ id: string; label: TranslationKey; count: number }[]>([]);
  readonly actions = signal<PendingAction[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly failed = signal(false);
  readonly scanning = signal(false);
  readonly busy = signal(false);
  readonly selected = signal<ReadonlySet<string>>(new Set());
  readonly selectedIds = computed(() => [...this.selected()]);
  readonly acceptableIds = computed(() =>
    this.actions()
      .filter((action) => this.selected().has(action.id))
      .filter(({ kind }) => !(kind in PLAN_SCREENS))
      .filter((action) => !this.lacksSize(action.kind, this.linkOf(action)))
      .map(({ id }) => id)
  );
  readonly current = signal<PendingAction | null>(null);
  readonly draft = signal<ProductLink | null>(null);
  readonly edited = computed(() => {
    const action = this.current();
    const saved = action && this.linkOf(action);
    return JSON.stringify(this.draft()) !== JSON.stringify(saved);
  });
  readonly complete = isCompleteLink;
  private request = 0;

  constructor() {
    syncTabWithUrl<ActionsTab>({
      param: 'tab',
      values: ['pending', 'resolved'],
      fallback: 'pending',
      current: () => this.tab(),
      onChange: (tab) => this.tab.set(tab)
    });
    effect(() => {
      this.tab();
      this.kind();
      untracked(() => {
        this.actions.set([]);
        void this.load();
      });
    });
    onPageDataChange(() => {
      this.current.set(null);
      this.actions.set([]);
      void this.load();
    });
  }

  async load(more = false): Promise<void> {
    if (more && this.loading()) return;
    const request = ++this.request;
    this.loading.set(true);
    const offset = more ? this.actions().length : 0;
    const kind = this.tab() === 'pending' ? this.kind() : null;
    const page = await this.service.list(this.tab(), offset, ACTIONS_PAGE, kind);
    if (request !== this.request) return;
    this.loading.set(false);
    this.failed.set(page === null && !more);
    if (!page) return;
    this.filters.set(
      Object.entries(page.kinds).map(([id, count]) => ({
        id,
        count,
        label: KIND_FILTERS[id as keyof typeof KIND_FILTERS] ?? 'pending_actions.filtro_otro'
      }))
    );
    if (kind && !page.kinds[kind]) {
      this.kind.set(null);
      return;
    }
    this.actions.update((shown) => (more ? [...shown, ...page.actions] : page.actions));
    this.total.set(page.total);
    if (!more) this.selected.set(new Set());
  }

  linkOf(action: PendingAction): ProductLink | null {
    if (action.kind !== 'product_link' && action.kind !== 'product_size') return null;
    const link = action.payload as Partial<ProductLink>;
    return {
      name: link.name ?? '',
      store: link.store ?? null,
      product: link.product ?? '',
      brand: link.brand ?? null,
      packCount: link.packCount ?? 1,
      contentAmount: link.contentAmount ?? null,
      contentUnit: link.contentUnit ?? null
    };
  }

  /** What accepting does, to which item and why. Joining products has its own layout. */
  summaryOf(action: PendingAction): { what: string; name: string; why: string } | null {
    const t = this.i18n.t.bind(this.i18n);
    const { name, store, product, expiredOn, category, categoryName } = action.payload as Record<
      string,
      string | null
    >;
    const summary = (what: TranslationKey, why: string, title = name ?? '') => ({
      what: t(what),
      name: title,
      why
    });
    switch (action.kind) {
      case 'expired_item':
        return summary(
          'pending_actions.tipo_caducado',
          t('pending_actions.caducado_texto', { date: formatDay((expiredOn ?? '').slice(0, 10)) })
        );
      case 'item_category':
        return summary(
          'pending_actions.tipo_categoria',
          t('pending_actions.categoria_texto', {
            category: pantryCategoryLabel({ key: category, name: categoryName }, (key) => t(key))
          })
        );
      case 'product_size':
        return summary(
          'pending_actions.tipo_tamano',
          t('pending_actions.tamano_texto', { product: product ?? '' }),
          [name, store].filter(Boolean).join(' · ')
        );
      case 'household_meals':
      case 'household_tasks': {
        const meals = action.kind === 'household_meals';
        const { weekStart, count } = action.payload as { weekStart: string; count: number };
        return summary(
          meals ? 'pending_actions.tipo_comidas' : 'pending_actions.tipo_tareas',
          t(meals ? 'pending_actions.comidas_texto' : 'pending_actions.tareas_texto', { n: count }),
          t('pending_actions.semana', { date: formatDay(weekStart) })
        );
      }
      default:
        return null;
    }
  }

  lacksSize(kind: string, link: ProductLink | null): boolean {
    return kind === 'product_size' && link?.contentAmount == null;
  }

  titleOf(action: PendingAction): string {
    const summary = this.summaryOf(action);
    if (summary) return `${summary.what}: ${summary.name}`;
    if (action.kind !== 'product_link') return this.i18n.t('pending_actions.tipo_otro');
    return `${this.i18n.t('pending_actions.tipo_producto')}: ${this.linkOf(action)?.name}`;
  }

  whenOf(action: PendingAction): string {
    return formatDateTime(action.createdAt);
  }

  sourceOf(action: PendingAction): string {
    if (action.source === 'automation') return this.i18n.t('pending_actions.origen_automation');
    return this.i18n.t(
      action.source === 'receipt' ? 'pending_actions.origen_receipt' : 'pending_actions.origen_scan'
    );
  }

  statusOf(action: PendingAction): string {
    return this.i18n.t(
      action.status === 'accepted'
        ? 'pending_actions.estado_accepted'
        : 'pending_actions.estado_reviewed'
    );
  }

  select(id: string, checked: boolean): void {
    this.selected.update((ids) => {
      const next = new Set(ids);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  selectAll(checked: boolean): void {
    this.selected.set(new Set(checked ? this.actions().map(({ id }) => id) : []));
  }

  open(action: PendingAction): void {
    if (action.kind in PLAN_SCREENS && action.status === 'pending') {
      void this.router.navigate(['/household'], {
        queryParams: { tab: 'tasks', planning: PLAN_SCREENS[action.kind], proposal: action.id }
      });
      return;
    }
    this.draft.set(this.linkOf(action));
    this.current.set(action);
  }

  close(): void {
    if (!this.busy()) this.current.set(null);
  }

  async save(): Promise<boolean> {
    const action = this.current();
    const draft = this.draft();
    if (!action || !draft) return false;
    this.busy.set(true);
    const saved = await this.service.edit(action.id, draft);
    this.busy.set(false);
    if (!saved) {
      this.toast.error(this.i18n.t('product_catalog.error'));
      return false;
    }
    this.actions.update((shown) => shown.map((item) => (item.id === saved.id ? saved : item)));
    this.open(saved);
    this.toast.success(this.i18n.t('pending_actions.guardada_ok'));
    return true;
  }

  async acceptCurrent(): Promise<void> {
    const action = this.current();
    if (!action || (this.edited() && !(await this.save()))) return;
    await this.resolve([action.id], 'accept');
  }

  async resolve(ids: string[], decision: ActionDecision): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    let resolved: number | null = 0;
    for (let start = 0; start < ids.length && resolved !== null; start += 100) {
      const done = await this.service.resolve(ids.slice(start, start + 100), decision);
      resolved = done === null ? null : resolved + done;
    }
    this.busy.set(false);
    if (resolved === null) {
      this.toast.error(this.i18n.t('product_catalog.error'));
    } else if (resolved === 0) {
      this.toast.info(this.i18n.t('pending_actions.ya_resuelta'));
    } else {
      const message = {
        accept: 'pending_actions.aceptadas_ok',
        review: 'pending_actions.revisadas_ok',
        reopen: 'pending_actions.reabierta_ok'
      } as const;
      this.toast.success(this.i18n.t(message[decision], { n: resolved }));
    }
    if (resolved !== null) this.current.set(null);
    await this.load();
  }

  async scan(): Promise<void> {
    if (this.scanning()) return;
    this.scanning.set(true);
    const proposed = await this.service.scanProducts();
    this.scanning.set(false);
    if (proposed === null) return;
    if (proposed > 0) {
      this.toast.success(this.i18n.t('pending_actions.propuestas_ok', { n: proposed }));
    } else {
      this.toast.info(this.i18n.t('pending_actions.propuestas_ninguna'));
    }
    if (this.tab() === 'pending') await this.load();
  }
}
