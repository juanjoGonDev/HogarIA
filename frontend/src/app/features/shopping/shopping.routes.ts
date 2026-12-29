import { Routes } from '@angular/router';

export const SHOPPING_ROUTES: Routes = [
  {
    path: '',
    data: { title: 'nav.shopping' },
    loadComponent: () => import('./shopping-lists.component').then((m) => m.ShoppingListsComponent)
  },
  {
    path: ':id',
    data: { title: 'nav.shopping_list', back: '/shopping' },
    loadComponent: () =>
      import('./shopping-list-detail.component').then((m) => m.ShoppingListDetailComponent)
  }
];
