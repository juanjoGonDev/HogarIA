import {
  HttpContextToken,
  HttpErrorResponse,
  HttpInterceptorFn,
  HttpRequest,
  HttpResponse
} from '@angular/common/http';
import { catchError, of, switchMap, throwError, timer } from 'rxjs';
import { environment } from '../../../environments/environment';
import { isAiExecutionRequest } from './ai-active-jobs.interceptor';

const REQUEST_ID = new HttpContextToken<string>(() => '');
const RETRY_DELAY_MS = 2_000;
const MAX_FAILURES = 4;

function newRequestId(): string {
  // `randomUUID` needs HTTPS and the home server is also opened over plain HTTP on the LAN.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

/** The API always answers with JSON and a `code`; anything else comes from the network or a proxy. */
function lostOnTheWay(error: unknown): boolean {
  return (
    error instanceof HttpErrorResponse &&
    [0, 502, 503, 504].includes(error.status) &&
    !(error.error && typeof error.error === 'object' && 'success' in error.error)
  );
}

/** Collects AI answers that take longer than a proxy or a phone connection stays open. */
export const aiLongRequestInterceptor: HttpInterceptorFn = (request, next) => {
  if (!isAiExecutionRequest(request.method, request.url)) return next(request);

  // Kept in the shared context so a retry after renewing the session joins the same work.
  const id = request.context.get(REQUEST_ID) || newRequestId();
  request.context.set(REQUEST_ID, id);
  const collect = new HttpRequest('GET', `${environment.apiUrl}/ai/requests/${id}`, {
    headers: request.headers.delete('Content-Type'),
    context: request.context
  });

  const follow = (
    current: HttpRequest<unknown>,
    failures: number,
    original?: unknown
  ): ReturnType<typeof next> =>
    next(current).pipe(
      catchError((error: unknown): ReturnType<typeof next> => {
        if (lostOnTheWay(error) && failures < MAX_FAILURES) {
          return timer(RETRY_DELAY_MS).pipe(
            switchMap(() => follow(collect, failures + 1, original ?? error))
          );
        }
        const unknownRequest =
          error instanceof HttpErrorResponse && error.error?.code === 'AI_REQUEST_NOT_FOUND';
        return throwError(() => (unknownRequest && original ? original : error));
      }),
      switchMap((event) =>
        event instanceof HttpResponse && event.status === 202 && isPending(event.body)
          ? follow(collect, 0)
          : of(event)
      )
    );

  return follow(request.clone({ setHeaders: { 'x-ai-request-id': id } }), 0);
};

function isPending(body: unknown): boolean {
  return (body as { code?: string } | null)?.code === 'AI_REQUEST_PENDING';
}
