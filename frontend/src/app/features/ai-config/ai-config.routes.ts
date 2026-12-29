import { Routes } from '@angular/router';

export const AI_CONFIG_ROUTES: Routes = [
  {
    path: ':configId/queue',
    data: { title: 'nav.ai_queue', back: '/ai-config' },
    loadComponent: () =>
      import('./ai-provider-queue-page.component').then((m) => m.AiProviderQueuePageComponent)
  },
  {
    path: '',
    data: { title: 'nav.ai_config', back: '/settings' },
    loadComponent: () => import('./ai-config.component').then((m) => m.AiConfigComponent)
  }
];
