import { Routes } from '@angular/router';

export const RECEIPTS_ROUTES: Routes = [
  {
    path: '',
    data: { title: 'nav.receipts' },
    loadComponent: () => import('./receipts.component').then((m) => m.ReceiptsComponent)
  },
  {
    path: 'history',
    data: { title: 'nav.receipt_history', back: '/receipts' },
    loadComponent: () =>
      import('./receipts-history.component').then((m) => m.ReceiptsHistoryComponent)
  },
  {
    path: ':id',
    data: { title: 'nav.receipt', back: '/receipts' },
    loadComponent: () => import('./receipt-detail.component').then((m) => m.ReceiptDetailComponent)
  }
];
