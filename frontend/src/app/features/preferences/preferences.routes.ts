import { Routes } from '@angular/router';

export const PREFERENCES_ROUTES: Routes = [
  {
    path: '',
    data: { title: 'nav.preferences' },
    loadComponent: () => import('./preferences.component').then((m) => m.PreferencesComponent)
  }
];
