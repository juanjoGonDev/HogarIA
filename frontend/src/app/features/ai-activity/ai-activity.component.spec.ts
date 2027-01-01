import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import {
  ComponentFixture,
  TestBed,
  discardPeriodicTasks,
  fakeAsync,
  tick
} from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { HouseholdService } from '../../core/services/household.service';
import { I18nService } from '../../core/services/i18n.service';
import type { AiActivity } from '../../shared/models/ai-job.model';
import { AiActivityComponent } from './ai-activity.component';

const job = (values: Partial<AiActivity>): AiActivity => ({
  id: 'job',
  kind: 'photo_generation',
  status: 'done',
  about: null,
  errorCode: null,
  createdAt: '2026-11-01 12:00:00',
  startedAt: '2026-11-01 12:00:00',
  finishedAt: '2026-11-01 12:00:45',
  photoId: null,
  reviewsPhoto: 0,
  ...values
});

describe('AiActivityComponent', () => {
  let fixture: ComponentFixture<AiActivityComponent>;
  let http: HttpTestingController;
  const text = (selector: string) =>
    ([...fixture.nativeElement.querySelectorAll(selector)] as HTMLElement[]).map(
      (row) => row.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    );
  const running = (data: AiActivity[]) => {
    http.expectOne('/api/ai/activity/running').flush({ data });
    fixture.detectChanges();
  };
  const history = (data: AiActivity[]) => {
    http
      .expectOne((request) => request.url === '/api/ai/activity')
      .flush({
        data,
        pagination: { offset: 0, limit: 50, total: data.length, hasMore: false },
        retentionDays: null
      });
    fixture.detectChanges();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [AiActivityComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: HouseholdService,
          useValue: { contextRevision: signal(0), switchingHousehold: signal(false) }
        }
      ]
    });
    await TestBed.inject(I18nService).loadTranslations('history', 'aiConfig');
    TestBed.inject(I18nService).setLang('es');
    http = TestBed.inject(HttpTestingController);
  });

  function open(): void {
    fixture = TestBed.createComponent(AiActivityComponent);
    fixture.detectChanges();
    tick();
  }

  it('says what runs now and reads the history again when it ends', fakeAsync(() => {
    open();
    history([]);
    const photo = job({ id: 'photo', status: 'running', about: 'Plátano', finishedAt: null });
    running([photo]);
    expect(text('[data-test="ai-running"] [data-test="ai-history-item"]')[0]).toContain(
      'Foto: Plátano'
    );
    expect(text('[data-test="ai-running"] [data-test="ai-history-item"]')[0]).toContain('En curso');

    tick(3000);
    running([]);
    history([job({ id: 'photo', about: 'Plátano', photoId: 'abc' })]);
    expect(text('[data-test="ai-running"] [data-test="ai-history-item"]')).toEqual([]);
    expect(text('[data-test="history-list"] [data-test="ai-history-item"]')[0]).toContain('45 s');
    expect(text('[data-test="history-list"] [data-test="ai-history-item"]')[0]).toContain('Hecho');
    const row = fixture.nativeElement.querySelector('[data-test="history-list"] app-history-row');
    expect(row.querySelector('img').getAttribute('src')).toBe('/api/recipe-images/abc');
    expect(row.querySelector('a').getAttribute('href')).toBe('/ai-activity/photo');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('explains a failure and names a kind it does not know', fakeAsync(() => {
    open();
    running([]);
    history([
      job({ id: 'a', kind: 'recipe', status: 'failed', errorCode: 'TIMEOUT' }),
      job({ id: 'b', kind: 'future_kind', finishedAt: '2026-11-01 12:05:00' })
    ]);
    const rows = text('[data-test="history-list"] [data-test="ai-history-item"]');
    expect(rows[0]).toContain('Falló');
    expect(rows[0]).toContain('Generación de receta');
    expect(rows[0].split('·').length).toBe(3);
    expect(rows[1]).toContain('Solicitud de IA');
    expect(rows[1]).toContain('5 min');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('searches after a pause in the typing', fakeAsync(() => {
    open();
    running([]);
    history([]);
    const input = fixture.nativeElement.querySelector('#history-search') as HTMLInputElement;
    for (const value of ['pl', 'pla']) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      tick(200);
    }
    tick(300);
    const request = http.expectOne((found) => found.params.get('q') === 'pla');
    request.flush({
      data: [],
      pagination: { offset: 0, limit: 50, total: 0, hasMore: false },
      retentionDays: null
    });
    fixture.detectChanges();
    expect(text('[data-test="history-empty"]')).toEqual(['Nada coincide con la búsqueda.']);
    fixture.destroy();
    discardPeriodicTasks();
  }));
});
