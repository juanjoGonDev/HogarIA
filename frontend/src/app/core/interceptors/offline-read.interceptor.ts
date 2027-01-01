import { HttpErrorResponse, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { Injector, inject } from '@angular/core';
import { catchError, of, tap, throwError, timeout } from 'rxjs';
import { HouseholdService } from '../services/household.service';
import { OutboxService } from '../services/outbox.service';
import { isNetworkError } from '../services/shopping-http-error';
import { readOffline, saveOffline, storedUserId } from '../services/storage.service';

const SLOW_MS = 8_000;
const HOUSEHOLD = /^\/api\/household(\/memberships)?$/;
const SHOPPING = /^\/api\/shopping\/(categories|stores|lists(\/[^/]+(\/estimate)?)?)$/;

const PANTRY = /^\/api\/pantry\/(ingredients(\/stats)?|categories|utensils|expiry)$/;

/** Remembers the last answer of a few reads and gives it back when the server cannot be reached. */
export const offlineReadInterceptor: HttpInterceptorFn = (request, next) => {
  const ofHousehold = HOUSEHOLD.test(request.url);
  const remembered = [HOUSEHOLD, SHOPPING, PANTRY].some((route) => route.test(request.url));
  // A search is typed letter by letter: saving each one would push out the useful answers.
  const searching = request.params.has('q') || request.params.has('search');
  if (request.method !== 'GET' || !remembered || searching) return next(request);
  const userId = storedUserId();
  if (!userId) return next(request);

  const injector = inject(Injector);
  // The home is not known yet while its own list is being read.
  const scope = ofHousehold ? '' : (injector.get(HouseholdService).activeHouseholdId() ?? '');
  const key = `${userId}:${scope}:${request.urlWithParams}`;
  const saved = readOffline(key);

  return next(request).pipe(
    saved === null ? tap() : timeout(SLOW_MS),
    tap((event) => {
      if (!(event instanceof HttpResponse)) return;
      if (storedUserId() === userId) saveOffline(key, event.body);
      injector.get(OutboxService).connected();
    }),
    catchError((error: unknown) => {
      if (error instanceof HttpErrorResponse && !isNetworkError(error)) {
        return throwError(() => error);
      }
      injector.get(OutboxService).offline.set(true);
      return saved === null
        ? throwError(() => error)
        : of(new HttpResponse({ status: 200, url: request.url, body: saved }));
    })
  );
};
