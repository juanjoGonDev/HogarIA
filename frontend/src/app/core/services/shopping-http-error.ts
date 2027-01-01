import { HttpErrorResponse } from '@angular/common/http';

/** El interceptor comun conserva la respuesta HTTP original en el error que vuelve a lanzar. */
export function originalHttpError(error: unknown): HttpErrorResponse {
  const original = (error as { original?: HttpErrorResponse } | null)?.original;
  return original ?? (error as HttpErrorResponse);
}

/** The request got no answer from the server: there is no connection, or a proxy gave up. */
export function isNetworkError(error: unknown): boolean {
  const original = originalHttpError(error);
  return original instanceof HttpErrorResponse && [0, 502, 504].includes(original.status);
}
