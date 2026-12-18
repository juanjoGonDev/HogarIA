import { Routes } from '@angular/router';
import { translationBundlesResolver } from '../../core/i18n/translation-bundles.resolver';

export const AUTH_ROUTES: Routes = [
  {
    path: '',
    redirectTo: 'login',
    pathMatch: 'full'
  },
  {
    path: 'login',
    loadComponent: () => import('./login/login.component').then((m) => m.LoginComponent)
  },
  {
    path: 'demo',
    resolve: { translations: translationBundlesResolver('auth', 'household', 'profile', 'taste') },
    loadComponent: () =>
      import('./demo/demo-profiles.component').then((m) => m.DemoProfilesComponent)
  },
  {
    path: 'register',
    loadComponent: () => import('./register/register.component').then((m) => m.RegisterComponent)
  },
  {
    path: 'forgot-password',
    loadComponent: () =>
      import('./forgot-password/forgot-password.component').then((m) => m.ForgotPasswordComponent)
  }
];
