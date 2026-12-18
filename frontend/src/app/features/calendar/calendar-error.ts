/** Reads only the stable business code; error interceptor wraps HttpErrorResponse in `original`. */
export function readCalendarErrorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const failure = error as { error?: unknown; original?: unknown };
  const original =
    failure.original && typeof failure.original === 'object'
      ? (failure.original as { error?: unknown })
      : null;
  const body = failure.error ?? original?.error;
  if (!body || typeof body !== 'object') return null;
  const code = (body as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}
