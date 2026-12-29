import { Routes } from '@angular/router';
import {
  planningInterruptedRecoveryGuard,
  planningNavigationDeactivateGuard
} from './planning-navigation';

export const CALENDAR_ROUTES: Routes = [
  {
    path: 'planning/replan',
    data: { title: 'nav.replan', back: '/calendar' },
    canActivate: [planningInterruptedRecoveryGuard],
    canDeactivate: [planningNavigationDeactivateGuard],
    loadComponent: () =>
      import('./weekly-replan-page.component').then((module) => module.WeeklyReplanPageComponent)
  },
  {
    path: 'planning/meals/:mealId',
    data: { title: 'nav.planned_meal', back: '/calendar/planning' },
    canDeactivate: [planningNavigationDeactivateGuard],
    loadComponent: () =>
      import('./weekly-planning-meal.component').then(
        (module) => module.WeeklyPlanningMealComponent
      )
  },
  {
    path: 'planning',
    data: { title: 'nav.planning', back: '/calendar' },
    canDeactivate: [planningNavigationDeactivateGuard],
    loadComponent: () =>
      import('./weekly-planning.component').then((module) => module.WeeklyPlanningComponent)
  },
  {
    path: '',
    data: { title: 'nav.calendar' },
    pathMatch: 'full',
    loadComponent: () => import('./calendar.component').then((module) => module.CalendarComponent)
  }
];
