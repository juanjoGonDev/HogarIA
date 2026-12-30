import { Routes } from '@angular/router';
import type { HouseholdComponent } from './household.component';

export const HOUSEHOLD_ROUTES: Routes = [
  {
    path: '',
    data: { title: 'nav.household' },
    canDeactivate: [(page: HouseholdComponent) => page.confirmLeave()],
    loadComponent: () => import('./household.component').then((m) => m.HouseholdComponent)
  }
];
