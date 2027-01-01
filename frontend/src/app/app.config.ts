import { ApplicationConfig, isDevMode } from '@angular/core';
import { provideRouter, withRouterConfig, withViewTransitions } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideServiceWorker } from '@angular/service-worker';

import { routes } from './app.routes';
import { authInterceptor } from './core/interceptors/auth.interceptor';
import { errorInterceptor } from './core/interceptors/error.interceptor';
import { offlineReadInterceptor } from './core/interceptors/offline-read.interceptor';
import { aiProviderGateInterceptor } from './core/interceptors/ai-provider-gate.interceptor';
import { aiActiveJobsInterceptor } from './core/interceptors/ai-active-jobs.interceptor';
import { aiLongRequestInterceptor } from './core/interceptors/ai-long-request.interceptor';
import { skipUnavailableViewTransition } from './core/router/view-transition-utils';

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(
      routes,
      // Without this, cancelling Back leaves the history one entry off and the next Back skips the page.
      withRouterConfig({ canceledNavigationResolution: 'computed' }),
      withViewTransitions({
        onViewTransitionCreated: ({ transition }) => skipUnavailableViewTransition(transition)
      })
    ),
    provideHttpClient(
      withInterceptors([
        authInterceptor,
        aiProviderGateInterceptor,
        aiActiveJobsInterceptor,
        errorInterceptor,
        offlineReadInterceptor,
        aiLongRequestInterceptor
      ])
    ),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000'
    })
  ]
};
