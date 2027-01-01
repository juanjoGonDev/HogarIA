import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { I18nService } from '../../core/services/i18n.service';
import { ReceiptsService } from '../../core/services/receipts.service';
import { onPageDataChange } from '../../core/utils/household-context';
import {
  HistoryListComponent,
  type HistoryField
} from '../../shared/components/history/history-list.component';
import { IconComponent } from '../../shared/components/ui/icon/icon.component';
import { RECEIPT_STATUS_KEYS, ReceiptRowComponent } from './receipt-row.component';

const FINISHED = ['review', 'confirmed', 'failed', 'stopped'] as const;

@Component({
  selector: 'app-receipts-history',
  standalone: true,
  imports: [RouterLink, TranslatePipe, HistoryListComponent, IconComponent, ReceiptRowComponent],
  template: `
    <div class="receipts-history">
      <header class="receipts-history__head">
        <a class="receipts-history__back" data-app-bar="back" routerLink="/receipts">
          <app-icon name="chevron_left" [size]="20" [label]="null" />
          <span>{{ 'receipts.volver_a_tickets' | t }}</span>
        </a>
        <h1 class="receipts-history__title app-bar-title">{{ 'nav.receipt_history' | t }}</h1>
      </header>
      <app-history-list
        [history]="service.historyPages"
        [fields]="fields()"
        [searchHint]="'history.buscar_ticket' | t"
        [retentionHint]="'history.borrado_tickets' | t"
        [emptyText]="'receipts.historial_vacio' | t"
      >
        <ng-template let-receipt>
          <app-receipt-row
            [receipt]="receipt"
            [fromHistory]="true"
            data-test="ticket-history-item"
          />
        </ng-template>
      </app-history-list>
    </div>
  `,
  styles: [
    `
      .receipts-history,
      .receipts-history__head {
        display: grid;
        gap: var(--space-4);
      }

      .receipts-history {
        max-width: 760px;
        margin: 0 auto;
        padding-block: var(--container-padding);
      }

      .receipts-history__head {
        gap: var(--space-2);
      }

      .receipts-history__back {
        display: inline-flex;
        align-items: center;
        justify-self: start;
        padding-block: var(--space-1);
        color: var(--text-secondary);
        font-size: var(--text-sm);
        text-decoration: none;
      }

      /* The phone header already shows both, so the empty block must not take space. */
      @media (max-width: 1023px) {
        .receipts-history__head {
          display: contents;
        }
      }

      .receipts-history__title {
        margin: 0;
        color: var(--text-primary);
        font-size: var(--text-2xl);
        font-weight: var(--font-bold);
      }
    `
  ]
})
export class ReceiptsHistoryComponent {
  readonly service = inject(ReceiptsService);
  private readonly i18n = inject(I18nService);

  readonly fields = computed<HistoryField[]>(() => {
    this.i18n.changeTick();
    return [
      {
        id: 'status',
        label: this.i18n.t('history.estado'),
        options: [
          { value: '', label: this.i18n.t('history.todos_los_estados') },
          ...FINISHED.map((value) => ({ value, label: this.i18n.t(RECEIPT_STATUS_KEYS[value]) }))
        ]
      },
      { id: 'from', label: this.i18n.t('history.desde') },
      { id: 'to', label: this.i18n.t('history.hasta') }
    ];
  });

  constructor() {
    this.service.loadHistory();
    onPageDataChange(() => this.service.loadHistory());
  }
}
