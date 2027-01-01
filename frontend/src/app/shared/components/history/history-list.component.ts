import {
  Component,
  OnDestroy,
  TemplateRef,
  computed,
  contentChild,
  input,
  signal
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '../../../core/pipes/translate.pipe';
import type { PagedHistory } from '../../../core/utils/paged-history';
import { NearEndDirective } from '../../directives/near-end.directive';
import { ButtonComponent } from '../ui/button/button.component';
import { IconComponent } from '../ui/icon/icon.component';
import { InputComponent } from '../ui/input/input.component';
import { LoadErrorComponent } from '../ui/load-error/load-error.component';
import { LoadingComponent } from '../ui/loading/loading.component';
import { PickerComponent, type PickerOption } from '../ui/picker/picker.component';
import { SwitchComponent } from '../ui/switch/switch.component';
import { I18nService } from '../../../core/services/i18n.service';

const DEFAULT_DAYS = 30;
const DAY_CHOICES = [7, 15, DEFAULT_DAYS, 60, 90, 180, 365];
const SEARCH_DELAY_MS = 300;

/** A field with options is a picker; one without them is a date. */
export interface HistoryField {
  id: string;
  label: string;
  options?: PickerOption[];
}

/** Search, filters, pages and automatic deletion, the same for every history. */
@Component({
  selector: 'app-history-list',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    FormsModule,
    TranslatePipe,
    ButtonComponent,
    IconComponent,
    InputComponent,
    LoadErrorComponent,
    LoadingComponent,
    NearEndDirective,
    PickerComponent,
    SwitchComponent
  ],
  template: `
    <div class="history" data-test="history-list">
      <div class="history__bar" role="search">
        <label class="visually-hidden" for="history-search">{{ 'history.buscar' | t }}</label>
        <app-input
          class="history__search"
          id="history-search"
          type="search"
          [placeholder]="searchHint()"
          [ngModel]="history().filters()['q'] ?? ''"
          (ngModelChange)="search($event)"
        />
        <app-button
          variant="outline"
          type="button"
          [touchTarget]="true"
          [expanded]="open()"
          (onClick)="open.set(!open())"
          data-test="history-filters-toggle"
        >
          <app-icon name="filter_list" [size]="18" [label]="null" />
          {{
            active() === 0 ? ('history.filtros' | t) : ('history.filtros_n' | t: { n: active() })
          }}
        </app-button>
      </div>

      <div class="history__filters" [hidden]="!open()">
        @for (field of fields(); track field.id) {
          @if (field.options; as options) {
            <app-picker
              [id]="'history-' + field.id"
              [label]="field.label"
              [options]="options"
              [value]="history().filters()[field.id] ?? ''"
              (valueChange)="set(field.id, $event ?? '')"
            />
          } @else {
            <app-input
              [id]="'history-' + field.id"
              type="date"
              [label]="field.label"
              [ngModel]="history().filters()[field.id] ?? ''"
              (ngModelChange)="set(field.id, $event)"
            />
          }
        }
        <details class="history__retention" data-test="history-retention">
          <summary>
            <span>{{ 'history.borrado' | t }}</span>
            <span class="history__hint">{{
              history().retentionDays() === null
                ? ('history.borrado_apagado' | t)
                : ('history.borrado_dias' | t: { n: history().retentionDays() })
            }}</span>
            <app-icon class="history__caret" name="expand_more" [size]="20" [label]="null" />
          </summary>
          <p class="history__hint" id="history-retention-hint">{{ retentionHint() }}</p>
          <div class="history__setting">
            <span id="history-retention-label">{{ 'history.borrado_activar' | t }}</span>
            <app-switch
              labelledBy="history-retention-label"
              describedBy="history-retention-hint"
              [checked]="history().retentionDays() !== null"
              (checkedChange)="history().saveRetention($event ? defaultDays : null)"
            />
          </div>
          @if (history().retentionDays() !== null) {
            <app-picker
              id="history-retention-days"
              [label]="'history.borrado_plazo' | t"
              [options]="dayOptions()"
              [value]="'' + history().retentionDays()"
              (valueChange)="saveDays($event)"
            />
          }
        </details>
      </div>

      @if (history().items().length > 0) {
        <p class="history__hint" role="status" data-test="history-total">
          {{
            history().total() === 1
              ? ('history.un_resultado' | t)
              : ('history.resultados' | t: { n: history().total() })
          }}
        </p>
        <ul class="history__items" [attr.aria-busy]="history().loading()">
          @for (item of history().items(); track item.id) {
            <li>
              <ng-container
                [ngTemplateOutlet]="row()"
                [ngTemplateOutletContext]="{ $implicit: item }"
              />
            </li>
          }
        </ul>
      } @else if (history().loading()) {
        <app-loading />
      } @else if (!history().error()) {
        <p class="history__hint" role="status" data-test="history-empty">
          {{ filtered() ? ('history.sin_resultados' | t) : emptyText() }}
        </p>
      }
      @if (history().error()) {
        <app-load-error [message]="'history.error' | t" (retry)="history().retry()" />
      } @else if (history().hasMore()) {
        <app-button
          variant="outline"
          type="button"
          [touchTarget]="true"
          [loading]="history().loading()"
          (onClick)="history().more()"
          [appNearEnd]="history().items().length"
          (nearEnd)="history().more()"
          data-test="load-more-history"
          >{{ 'history.cargar_mas' | t }}</app-button
        >
      }
    </div>
  `,
  styles: [
    `
      .history,
      .history__items {
        display: grid;
        gap: var(--space-3);
        min-width: 0;
      }

      .history__items {
        gap: var(--space-2);
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .history__filters {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        align-items: end;
        gap: var(--space-3);
      }

      .history__filters[hidden] {
        display: none;
      }

      .history__bar {
        display: flex;
        align-items: center;
        gap: var(--space-2);
      }

      .history__search {
        flex: 1;
        min-width: 0;
      }

      .history__retention {
        grid-column: 1 / -1;
      }

      .history__filters > app-picker:only-of-type {
        grid-column: 1 / -1;
      }

      .history__hint {
        margin: 0;
        color: var(--text-secondary);
        font-size: var(--text-sm);
      }

      .history__retention {
        padding-inline: var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        font-size: var(--text-sm);
      }

      .history__retention[open] {
        padding-bottom: var(--space-3);
      }

      .history__retention summary,
      .history__setting {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-3);
        min-height: 44px;
      }

      .history__retention summary {
        cursor: pointer;
      }

      .history__retention summary > .history__hint {
        margin-left: auto;
      }

      .history__retention[open] .history__caret {
        transform: rotate(180deg);
      }

      .history__retention summary:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }

      @media (min-width: 768px) {
        .history__filters {
          grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
        }
      }
    `
  ]
})
export class HistoryListComponent<T extends { id: string }> implements OnDestroy {
  readonly history = input.required<PagedHistory<T>>();
  readonly fields = input.required<HistoryField[]>();
  readonly searchHint = input.required<string>();
  readonly retentionHint = input.required<string>();
  readonly emptyText = input.required<string>();
  readonly row = contentChild.required<TemplateRef<{ $implicit: T }>>(TemplateRef);

  readonly defaultDays = DEFAULT_DAYS;
  readonly open = signal(false);
  readonly active = computed(
    () => this.fields().filter(({ id }) => this.history().filters()[id]).length
  );
  readonly filtered = computed(() => Object.values(this.history().filters()).some(Boolean));
  readonly dayOptions = computed<PickerOption[]>(() => {
    this.i18n.changeTick();
    return DAY_CHOICES.map((n) => ({
      value: String(n),
      label: this.i18n.t('history.borrado_dias', { n })
    }));
  });

  private searchTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly i18n: I18nService) {}

  ngOnDestroy(): void {
    clearTimeout(this.searchTimer);
  }

  search(text: string): void {
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.set('q', text.trim()), SEARCH_DELAY_MS);
  }

  set(id: string, value: string): void {
    const filters = this.history().filters();
    if ((filters[id] ?? '') !== value) this.history().filter({ ...filters, [id]: value });
  }

  saveDays(days: string | null): void {
    if (days) this.history().saveRetention(Number(days));
  }
}
