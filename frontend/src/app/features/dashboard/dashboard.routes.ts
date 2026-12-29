import { Routes } from '@angular/router';

export const DASHBOARD_ROUTES: Routes = [
  {
    path: '',
    data: { title: 'app.name' },
    loadComponent: () => import('./dashboard.component').then((m) => m.DashboardComponent)
  }
];
