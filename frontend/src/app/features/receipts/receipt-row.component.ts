import { Component, computed, inject, input } from '@angular/core';
import type { TranslationKey } from '../../core/i18n';
import { I18nService } from '../../core/services/i18n.service';
import { formatDateTime, formatShortDay } from '../../core/time';
import {
  HistoryRowComponent,
  type HistoryRowVariant
} from '../../shared/components/history/history-row.component';
import type { Receipt, ReceiptStatus } from '../../shared/models/receipt.model';
import { formatMoney } from '../../shared/models/shopping.model';

const VARIANTS: Record<ReceiptStatus, HistoryRowVariant> = {
  queued: 'primary',
  analyzing: 'primary',
  review: 'warning',
  confirmed: 'success',
  failed: 'error',
  stopped: 'neutral'
};

export const RECEIPT_STATUS_KEYS: Record<ReceiptStatus, TranslationKey> = {
  queued: 'receipts.estado.queued',
  analyzing: 'receipts.estado.analyzing',
  review: 'receipts.estado.review',
  confirmed: 'receipts.estado.confirmed',
  failed: 'receipts.estado.failed',
  stopped: 'receipts.estado.stopped'
};

@Component({
  selector: 'app-receipt-row',
  standalone: true,
  imports: [HistoryRowComponent],
  template: `
    <app-history-row
      [icon]="receipt().fileKind === 'pdf' ? 'description' : 'receipt_long'"
      [title]="receipt().store || receipt().fileName || i18n.t('receipts.abrir_ticket')"
      [details]="details()"
      [amount]="receipt().totalMinor === null ? null : money(receipt().totalMinor)"
      [variant]="variants[receipt().status]"
      [status]="i18n.t(statusKeys[receipt().status])"
      [link]="['/receipts', receipt().id]"
      [linkState]="fromHistory() ? { fromHistory: true } : undefined"
    />
  `
})
export class ReceiptRowComponent {
  readonly receipt = input.required<Receipt>();
  readonly fromHistory = input(false);

  readonly i18n = inject(I18nService);
  readonly money = formatMoney;
  readonly variants = VARIANTS;
  readonly statusKeys = RECEIPT_STATUS_KEYS;

  readonly details = computed(() => {
    this.i18n.changeTick();
    const { status, purchaseDate, createdAt, items } = this.receipt();
    const reading = status === 'queued' || status === 'analyzing';
    const bought = purchaseDate
      ? formatShortDay(purchaseDate)
      : this.i18n.t('receipts.fecha_no_detectada');
    return [
      ...(reading ? [] : [`${this.i18n.t('receipts.fecha_compra')}: ${bought}`]),
      `${this.i18n.t('receipts.subido')}: ${formatDateTime(createdAt)}`,
      items === 1 ? this.i18n.t('receipts.una_linea') : this.i18n.t('receipts.lineas', { n: items })
    ];
  });
}
