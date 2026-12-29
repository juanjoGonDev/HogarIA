import { Routes } from '@angular/router';

export const HOUSEHOLD_ROUTES: Routes = [
  {
    path: '',
    data: { title: 'nav.household' },
    loadComponent: () => import('./household.component').then((m) => m.HouseholdComponent)
  }
];
