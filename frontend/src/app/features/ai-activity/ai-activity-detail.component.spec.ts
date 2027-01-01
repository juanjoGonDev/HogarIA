import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { ClipboardService } from '../../core/services/clipboard.service';
import { I18nService } from '../../core/services/i18n.service';
import { ToastService } from '../../core/services/toast.service';
import type { AiActivityDetail } from '../../shared/models/ai-job.model';
import { AiActivityDetailComponent } from './ai-activity-detail.component';

const detail = (values: Partial<AiActivityDetail> = {}): AiActivityDetail => ({
  id: 'job',
  kind: 'photo_generation',
  status: 'done',
  about: 'Plátano',
  errorCode: null,
  createdAt: '2026-11-01 12:00:00',
  startedAt: '2026-11-01 12:00:00',
  finishedAt: '2026-11-01 12:00:45',
  photoId: null,
  reviewsPhoto: 0,
  attempts: 1,
  provider: 'Casa',
  receiptId: null,
  httpStatus: null,
  providerErrorCode: null,
  readable: true,
  request: [],
  answer: null,
  ...values
});

describe('AiActivityDetailComponent', () => {
  let fixture: ComponentFixture<AiActivityDetailComponent>;
  let http: HttpTestingController;
  const copy = jasmine.createSpy('copy');
  const toast = jasmine.createSpyObj<ToastService>('ToastService', ['success', 'error']);
  const page = () => fixture.nativeElement as HTMLElement;
  const text = (selector = '.ai-detail') =>
    page().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

  beforeEach(async () => {
    copy.calls.reset();
    TestBed.configureTestingModule({
      imports: [AiActivityDetailComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ClipboardService, useValue: { copy } },
        { provide: ToastService, useValue: toast },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ id: 'job' }) } }
        }
      ]
    });
    await TestBed.inject(I18nService).loadTranslations('history', 'aiConfig');
    TestBed.inject(I18nService).setLang('es');
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => fixture.destroy());

  function open(values: Partial<AiActivityDetail> = {}): void {
    fixture = TestBed.createComponent(AiActivityDetailComponent);
    tick();
    answer(values);
  }

  function answer(values: Partial<AiActivityDetail>): void {
    http.expectOne('/api/ai/activity/job').flush({ data: detail(values) });
    fixture.detectChanges();
  }

  it('shows the photo, the request, the answer and the facts', fakeAsync(() => {
    open({
      photoId: 'a'.repeat(24),
      reviewsPhoto: 1,
      attempts: 2,
      request: [
        { role: 'system', text: 'Be strict.', files: [] },
        { role: 'user', text: 'Expected: Plátano', files: ['webp'] }
      ],
      answer: '{"quality":9}'
    });
    expect(text('h1')).toBe('Revisión de foto: Plátano');
    expect(page().querySelector('[data-test="ai-detail-photo"]')?.getAttribute('src')).toBe(
      `/api/recipe-images/${'a'.repeat(24)}`
    );
    expect(text('[data-test="ai-answer"] pre')).toBe('{ "quality": 9 }');
    expect(text('[data-test="ai-prompt"] pre')).toBe('Expected: Plátano Adjuntos: webp');
    expect(text('[data-test="ai-instructions"] pre')).toBe('Be strict.');
    expect(text('[data-test="ai-detail-facts"]')).toContain('45 s');
    expect(text('[data-test="ai-detail-facts"]')).toContain('Intentos2');
  }));

  it('copies a text and says when it could not', fakeAsync(() => {
    open({ answer: 'plain words' });
    const button = page().querySelector<HTMLButtonElement>('[data-test="ai-answer"] button')!;
    copy.and.resolveTo();
    button.click();
    tick();
    expect(copy).toHaveBeenCalledWith('plain words');
    expect(toast.success).toHaveBeenCalled();
    copy.and.rejectWith(new Error('no'));
    button.click();
    tick();
    expect(toast.error).toHaveBeenCalled();
  }));

  it('explains a failure, a text it never had and a text of someone else', fakeAsync(() => {
    open({ status: 'failed', errorCode: 'TIMEOUT', httpStatus: 504, providerErrorCode: 'slow' });
    expect(page().querySelector('.ai-detail__error')).not.toBeNull();
    expect(text('[data-test="ai-detail-facts"]')).toContain('HTTP 504 · slow');
    expect(text()).toContain('no se guardó el texto');
    fixture.destroy();
    open({ readable: false });
    expect(text()).toContain('Lo pidió otra persona');
    expect(text()).not.toContain('no se guardó el texto');
  }));

  it('keeps reading until the request ends', fakeAsync(() => {
    open({ status: 'running', finishedAt: null });
    expect(text()).toContain('En curso');
    expect(text()).not.toContain('no se guardó el texto');
    tick(3000);
    answer({ kind: 'receipt', receiptId: 'r1' });
    expect(text()).toContain('Hecho');
    expect(page().querySelector('a[href="/receipts/r1"]')).not.toBeNull();
    tick(6000);
    http.expectNone('/api/ai/activity/job');
  }));

  it('offers another try when it cannot load and says when it is gone', fakeAsync(() => {
    fixture = TestBed.createComponent(AiActivityDetailComponent);
    tick();
    const fail = (status: number) => {
      http.expectOne('/api/ai/activity/job').flush({}, { status, statusText: 'x' });
      fixture.detectChanges();
    };
    fail(500);
    expect(text()).toContain('No se pudo abrir');
    page().querySelector<HTMLButtonElement>('[data-test="load-retry"] button')!.click();
    tick();
    fail(404);
    expect(text()).toContain('ya no existe');
  }));
});
