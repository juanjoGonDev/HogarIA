import { Routes } from '@angular/router';
import {
  planningInterruptedRecoveryGuard,
  planningNavigationDeactivateGuard
} from './planning-navigation';

export const CALENDAR_ROUTES: Routes = [
  {
    path: 'planning/replan',
    canActivate: [planningInterruptedRecoveryGuard],
    canDeactivate: [planningNavigationDeactivateGuard],
    loadComponent: () =>
      import('./weekly-replan-page.component').then((module) => module.WeeklyReplanPageComponent)
  },
  {
    path: 'planning/meals/:mealId',
    canDeactivate: [planningNavigationDeactivateGuard],
    loadComponent: () =>
      import('./weekly-planning-meal.component').then(
        (module) => module.WeeklyPlanningMealComponent
      )
  },
  {
    path: 'planning',
    canDeactivate: [planningNavigationDeactivateGuard],
    loadComponent: () =>
      import('./weekly-planning.component').then((module) => module.WeeklyPlanningComponent)
  },
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () => import('./calendar.component').then((module) => module.CalendarComponent)
  }
];
