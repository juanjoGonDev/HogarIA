import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { PagedHistory } from './paged-history';

describe('PagedHistory', () => {
  let http: HttpTestingController;
  let history: PagedHistory<{ id: string }>;

  const answer = (ids: string[], hasMore = false, retentionDays: number | null = null) => ({
    data: ids.map((id) => ({ id })),
    pagination: { offset: 0, limit: 50, total: ids.length, hasMore },
    retentionDays
  });
  const next = () => http.expectOne((request) => request.url === '/list');

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()]
    });
    http = TestBed.inject(HttpTestingController);
    history = new PagedHistory(TestBed.inject(HttpClient), '/list', '/list/retention');
  });

  afterEach(() => http.verify());

  it('sends only the filters in use and ignores the answer to older ones', () => {
    history.filter({ q: 'le', status: '' });
    const slow = next();
    expect(slow.request.params.has('status')).toBeFalse();
    history.filter({ q: 'leche' });
    expect(slow.cancelled).toBeTrue();
    const latest = next();
    expect(latest.request.params.get('q')).toBe('leche');
    latest.flush(answer(['milk']));
    expect(history.items()).toEqual([{ id: 'milk' }]);
    expect(history.total()).toBe(1);
  });

  it('asks for no more pages than there are', () => {
    history.load();
    next().flush(answer(['a']));
    history.more();
    http.expectNone((request) => request.url === '/list');
    expect(history.hasMore()).toBeFalse();
  });

  it('saves the automatic deletion and shows the list it leaves', () => {
    history.load();
    next().flush(answer(['old', 'new']));
    history.saveRetention(30);
    const save = http.expectOne('/list/retention');
    expect(save.request.body).toEqual({ days: 30 });
    save.flush({});
    next().flush(answer(['new'], false, 30));
    expect(history.items()).toEqual([{ id: 'new' }]);
    expect(history.retentionDays()).toBe(30);
  });

  it('keeps the setting as it was when saving fails', () => {
    history.saveRetention(30);
    http.expectOne('/list/retention').flush({}, { status: 500, statusText: 'Error' });
    expect(history.retentionDays()).toBeNull();
  });
});
