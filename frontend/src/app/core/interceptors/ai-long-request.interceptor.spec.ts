import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { aiLongRequestInterceptor } from './ai-long-request.interceptor';

describe('aiLongRequestInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  const url = '/api/ai/plan-week/preview';
  const pending = { success: true, code: 'AI_REQUEST_PENDING' };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([aiLongRequestInterceptor])),
        provideHttpClientTesting()
      ]
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  function start() {
    const outcome: { value?: unknown; error?: { status: number } } = {};
    http.post(url, { week: 1 }).subscribe({
      next: (value) => (outcome.value = value),
      error: (error) => (outcome.error = error)
    });
    const first = backend.expectOne(url);
    const id = first.request.headers.get('x-ai-request-id')!;
    const collect = () => backend.expectOne((request) => request.url.endsWith(`/requests/${id}`));
    return { outcome, first, id, collect };
  }

  it('waits for a slow answer without the screen noticing', () => {
    const { outcome, first, id, collect } = start();
    expect(id).toMatch(/^[a-f0-9]{32}$/);
    first.flush(pending, { status: 202, statusText: 'Accepted' });
    collect().flush(pending, { status: 202, statusText: 'Accepted' });
    expect(outcome.value).toBeUndefined();
    collect().flush({ success: true, data: { days: [] } });
    expect(outcome.value).toEqual({ success: true, data: { days: [] } });
  });

  it('recovers the answer after the proxy cuts the connection', fakeAsync(() => {
    const { outcome, first, collect } = start();
    first.flush('<html>Gateway Time-out</html>', { status: 504, statusText: 'Gateway Time-out' });
    tick(2_000);
    collect().error(new ProgressEvent('offline'));
    tick(2_000);
    collect().flush({ success: true });
    expect(outcome.value).toEqual({ success: true });
  }));

  it('passes on the errors of the API at once', () => {
    const { outcome, first } = start();
    first.flush({ success: false, code: 'AI_TIMEOUT' }, { status: 504, statusText: 'Timeout' });
    expect(outcome.error?.status).toBe(504);
  });

  it('reports the original failure when the request never reached the server', fakeAsync(() => {
    const { outcome, first, collect } = start();
    first.error(new ProgressEvent('offline'));
    tick(2_000);
    collect().flush(
      { success: false, code: 'AI_REQUEST_NOT_FOUND' },
      { status: 404, statusText: 'Not Found' }
    );
    expect(outcome.error?.status).toBe(0);
  }));

  it('gives up when the connection does not come back', fakeAsync(() => {
    const { outcome, first, collect } = start();
    first.error(new ProgressEvent('offline'));
    for (let attempt = 0; attempt < 4; attempt++) {
      tick(2_000);
      collect().error(new ProgressEvent('offline'));
    }
    expect(outcome.error?.status).toBe(0);
  }));

  it('gives up once, not once per wait, when the connection drops after waiting', fakeAsync(() => {
    const { outcome, first, collect } = start();
    first.flush(pending, { status: 202, statusText: 'Accepted' });
    collect().flush(pending, { status: 202, statusText: 'Accepted' });
    for (let attempt = 0; attempt < 5; attempt++) {
      collect().error(new ProgressEvent('offline'));
      tick(attempt < 4 ? 2_000 : 0);
    }
    expect(outcome.error?.status).toBe(0);
  }));

  it('leaves other requests untouched', () => {
    http.post('/api/shopping/lists', {}).subscribe();
    const request = backend.expectOne('/api/shopping/lists');
    expect(request.request.headers.has('x-ai-request-id')).toBeFalse();
    request.flush({});
  });
});
