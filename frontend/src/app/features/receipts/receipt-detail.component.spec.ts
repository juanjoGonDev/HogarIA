import { PendingActionsService } from '../../core/services/pending-actions.service';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { signal } from '@angular/core';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';
import { ReceiptDetailComponent } from './receipt-detail.component';
import { ReceiptsService } from '../../core/services/receipts.service';
import { PantryService } from '../../core/services/pantry.service';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { I18nService } from '../../core/services/i18n.service';
import { ClipboardService } from '../../core/services/clipboard.service';
import type { ReceiptDetail, ReceiptItem, ReceiptJob } from '../../shared/models/receipt.model';

const RECEIPT_ID = 'receipt-test-1';

function makeLine(overrides: Partial<ReceiptItem> = {}): ReceiptItem {
  return {
    id: 'line-1',
    name: 'Leche',
    quantity: 2,
    unit: 'L',
    category: 'dairy',
    priceMinor: 250,
    offer: null,
    discount: null,
    note: null,
    confidence: 0.9,
    ...overrides
  };
}

function makeJob(overrides: Partial<ReceiptJob> = {}): ReceiptJob {
  return {
    id: 'job-receipt-17',
    status: 'failed',
    attempts: 4,
    max_attempts: 4,
    error_code: 'PROVIDER',
    created_at: '2026-11-01T17:34:59.000Z',
    ...overrides
  };
}

function makeReceipt(overrides: Partial<ReceiptDetail> = {}): ReceiptDetail {
  return {
    id: RECEIPT_ID,
    status: 'review',
    store: 'Tienda inicial',
    purchaseDate: '2026-08-21',
    currency: 'EUR',
    totalMinor: 250,
    notes: null,
    fileUrl: '/synthetic/receipt.png',
    fileKind: 'png',
    files: [{ url: '/synthetic/receipt.png', kind: 'png' }],
    fileName: 'ticket.png',
    error: null,
    warnings: [],
    createdAt: '2026-08-22T10:00:00.000Z',
    updatedAt: '2026-08-22T10:00:00.000Z',
    confirmedAt: null,
    items: 1,
    lines: [makeLine()],
    job: null,
    storeAddress: 'Avenida sintética 1',
    ...overrides
  };
}

describe('ReceiptDetailComponent', () => {
  let fixture: ComponentFixture<ReceiptDetailComponent>;
  let component: ReceiptDetailComponent;
  let service: ReturnType<typeof createReceiptsService>;
  let categories: ReturnType<typeof signal<Array<{ key: string; name: string; color: string }>>>;
  let pantry: {
    categories: typeof categories;
    loadCategories: jasmine.Spy;
    createCategory: jasmine.Spy;
  };
  let toast: jasmine.SpyObj<ToastService>;
  let confirm: jasmine.SpyObj<ConfirmService>;
  let clipboard: jasmine.SpyObj<ClipboardService>;
  let i18n: { changeTick: ReturnType<typeof signal<number>>; t: jasmine.Spy };
  let router: Router;

  function createReceiptsService(receipt: ReceiptDetail | null) {
    return {
      receipt: signal(receipt),
      receiptError: signal(false),
      watch: jasmine.createSpy('watch'),
      unwatch: jasmine.createSpy('unwatch'),
      loadReceipt: jasmine.createSpy('loadReceipt'),
      refreshReceipt: jasmine.createSpy('refreshReceipt').and.returnValue(of(null)),
      updateReceipt: jasmine.createSpy('updateReceipt').and.resolveTo(receipt),
      updateLine: jasmine.createSpy('updateLine').and.resolveTo({ id: 'line-1' }),
      deleteLine: jasmine.createSpy('deleteLine').and.resolveTo(true),
      addLine: jasmine.createSpy('addLine').and.resolveTo({ id: 'line-new' }),
      stopJob: jasmine.createSpy('stopJob').and.resolveTo(true),
      retryJob: jasmine.createSpy('retryJob').and.resolveTo(true),
      deleteReceipt: jasmine.createSpy('deleteReceipt').and.resolveTo(true),
      answerDuplicate: jasmine.createSpy('answerDuplicate').and.resolveTo({}),
      confirm: jasmine.createSpy('confirm').and.resolveTo({
        pricesRecorded: 1,
        pantryMoved: 2,
        pantryMerged: 3,
        store: 'Tienda inicial'
      })
    };
  }

  const i18nKey = (key: string) => key;

  beforeEach(async () => {
    service = createReceiptsService(makeReceipt());
    categories = signal([
      { key: 'dairy', name: 'Lácteos', color: '#aabbcc' },
      { key: 'other', name: 'Otros', color: '#ddeeff' }
    ]);
    pantry = {
      categories,
      loadCategories: jasmine.createSpy('loadCategories'),
      createCategory: jasmine.createSpy('createCategory')
    };
    toast = jasmine.createSpyObj<ToastService>('ToastService', ['info', 'success', 'error']);
    confirm = jasmine.createSpyObj<ConfirmService>('ConfirmService', ['confirm']);
    confirm.confirm.and.resolveTo(true);
    clipboard = jasmine.createSpyObj<ClipboardService>('ClipboardService', ['copy']);
    clipboard.copy.and.resolveTo();
    i18n = { changeTick: signal(0), t: jasmine.createSpy('t').and.callFake(i18nKey) };

    await TestBed.configureTestingModule({
      imports: [ReceiptDetailComponent],
      providers: [
        { provide: PendingActionsService, useValue: { refreshCount: async () => undefined } },
        { provide: ReceiptsService, useValue: service },
        { provide: PantryService, useValue: pantry },
        { provide: ToastService, useValue: toast },
        { provide: ConfirmService, useValue: confirm },
        { provide: ClipboardService, useValue: clipboard },
        { provide: I18nService, useValue: i18n },
        provideRouter([
          { path: 'receipts', children: [] },
          { path: 'pantry', children: [] }
        ]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { paramMap: { get: (key: string) => (key === 'id' ? RECEIPT_ID : null) } }
          }
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(ReceiptDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    router = TestBed.inject(Router);
  });

  afterEach(() => fixture?.destroy());

  it('loads the route receipt and categories, and initializes editable metadata from its signal', () => {
    expect(service.watch).toHaveBeenCalled();
    expect(service.loadReceipt).toHaveBeenCalledOnceWith(RECEIPT_ID);
    expect(pantry.loadCategories).toHaveBeenCalledOnceWith();
    expect(component.tiendaDraft()).toBe('Tienda inicial');
    expect(component.direccionTiendaDraft()).toBe('Avenida sintética 1');
    expect(component.fechaCompraDraft()).toBe('2026-08-21');
    expect(component.metadatosCambiados()).toBeFalse();
    expect(fixture.nativeElement.querySelector('#ticket-tienda')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#ticket-store-address')).not.toBeNull();
  });

  it('reloads categories when background ticket reading enters review', fakeAsync(() => {
    fixture.destroy();
    service.receipt.set(makeReceipt({ status: 'analyzing', lines: [] }));
    pantry.loadCategories.calls.reset();
    fixture = TestBed.createComponent(ReceiptDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    service.receipt.set(
      makeReceipt({ status: 'review', lines: [makeLine({ category: 'cuidado personal' })] })
    );

    tick(1000);

    expect(pantry.loadCategories).toHaveBeenCalledTimes(2);
  }));

  it('initializes null metadata as empty drafts and updates drafts only for a new receipt id', () => {
    fixture.destroy();
    service.receipt.set(null);
    fixture = TestBed.createComponent(ReceiptDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    service.receipt.set(makeReceipt({ store: null, purchaseDate: null }));
    fixture.detectChanges();
    expect(component.tiendaDraft()).toBe('');
    expect(component.fechaCompraDraft()).toBe('');

    component.cambiarTienda('unsaved draft');
    service.receipt.set(makeReceipt({ id: 'another-receipt', store: 'Otra tienda' }));
    fixture.detectChanges();
    expect(component.tiendaDraft()).toBe('unsaved draft');
  });

  it('keeps store and purchase date editable in active and terminal receipt states', () => {
    for (const status of [
      'queued',
      'analyzing',
      'review',
      'confirmed',
      'failed',
      'stopped'
    ] as const) {
      expect(component.metadatosEditables(status)).toBeTrue();
    }

    service.receipt.set(makeReceipt({ status: 'queued', store: null, purchaseDate: null }));
    fixture.detectChanges();
    const storeField = fixture.nativeElement.querySelector('#ticket-tienda') as HTMLInputElement;
    const dateField = fixture.nativeElement.querySelector(
      '#ticket-fecha-compra'
    ) as HTMLInputElement;
    expect(storeField).not.toBeNull();
    expect(dateField).not.toBeNull();
    expect(storeField.disabled).toBeFalse();
    expect(dateField.disabled).toBeFalse();

    component.cambiarTienda('Tienda manual en cola');
    component.cambiarFechaCompra('2024-02-29');
    service.receipt.set(makeReceipt({ status: 'analyzing', store: null, purchaseDate: null }));
    fixture.detectChanges();
    expect(component.tiendaDraft()).toBe('Tienda manual en cola');
    expect(component.fechaCompraDraft()).toBe('2024-02-29');

    service.receipt.set(makeReceipt({ status: 'confirmed' }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#ticket-tienda')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#ticket-notas')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-test="ticket-confirmed"]')).not.toBeNull();
  });

  it('submits only changed metadata, trims store, and represents cleared values as null', async () => {
    component.cambiarTienda('  Supermercado  ');
    component.cambiarFechaCompra('');
    await component.guardarMetadatos();

    expect(service.updateReceipt).toHaveBeenCalledOnceWith(RECEIPT_ID, {
      store: 'Supermercado',
      purchaseDate: null
    });
    expect(component.metadatosGuardados()).toBeTrue();
    expect(component.errorMetadatos()).toBeFalse();
    expect(component.metadatosGuardando()).toBeFalse();
  });

  it('submits a changed store address through the same metadata save flow and can clear it', async () => {
    component.cambiarDireccionTienda('  Calle manual 8, Almería  ');
    await component.guardarMetadatos();

    expect(service.updateReceipt).toHaveBeenCalledOnceWith(RECEIPT_ID, {
      storeAddress: 'Calle manual 8, Almería'
    });

    service.updateReceipt.calls.reset();
    component.cambiarDireccionTienda('   ');
    await component.guardarMetadatos();
    expect(service.updateReceipt).toHaveBeenCalledOnceWith(RECEIPT_ID, { storeAddress: null });
  });

  it('omits unchanged fields from the metadata patch and does nothing for unchanged values', async () => {
    component.cambiarFechaCompra('2026-08-22');
    await component.guardarMetadatos();
    expect(service.updateReceipt).toHaveBeenCalledOnceWith(RECEIPT_ID, {
      purchaseDate: '2026-08-22'
    });

    service.updateReceipt.calls.reset();
    component.cambiarTienda('Tienda inicial');
    component.cambiarFechaCompra('2026-08-21');
    await component.guardarMetadatos();
    expect(service.updateReceipt).not.toHaveBeenCalled();
  });

  it('clears saved and error feedback when metadata changes, then supports a retry after failure', async () => {
    component.cambiarTienda('Tienda editada');
    service.updateReceipt.and.resolveTo(null);
    await component.guardarMetadatos();
    expect(component.errorMetadatos()).toBeTrue();
    expect(component.metadatosGuardados()).toBeFalse();

    component.cambiarFechaCompra('2026-09-01');
    expect(component.errorMetadatos()).toBeFalse();
    expect(component.metadatosGuardados()).toBeFalse();
    service.updateReceipt.and.resolveTo(makeReceipt());
    await component.guardarMetadatos();
    expect(component.errorMetadatos()).toBeFalse();
    expect(component.metadatosGuardados()).toBeTrue();
  });

  it('guards metadata save when no receipt exists or a save is already running', async () => {
    service.receipt.set(null);
    component.cambiarTienda('Nueva tienda');
    await component.guardarMetadatos();
    expect(service.updateReceipt).not.toHaveBeenCalled();

    service.receipt.set(makeReceipt());
    fixture.detectChanges();
    component.cambiarTienda('Tienda nueva');
    component.metadatosGuardando.set(true);
    await component.guardarMetadatos();
    expect(service.updateReceipt).not.toHaveBeenCalled();
  });

  it('saves notes with the other details instead of on every keystroke', async () => {
    component.cambiarNotas('  nota importante  ');
    expect(service.updateReceipt).not.toHaveBeenCalled();
    service.receipt.set(makeReceipt({ store: 'Tienda leída' }));
    fixture.detectChanges();
    expect(component.notasDraft()).toBe('  nota importante  ');

    await component.guardarMetadatos();
    expect(service.updateReceipt).toHaveBeenCalledOnceWith(RECEIPT_ID, {
      notes: 'nota importante'
    });
  });

  it('offers a retry when the receipt cannot be loaded', () => {
    service.receipt.set(null);
    service.receiptError.set(true);
    service.loadReceipt.calls.reset();
    fixture.detectChanges();

    const retry = fixture.nativeElement.querySelector('[data-test="load-retry"] button');
    expect(fixture.nativeElement.querySelector('[role="alert"]')).not.toBeNull();
    retry.click();
    expect(service.loadReceipt).toHaveBeenCalledOnceWith(RECEIPT_ID);
  });

  it('keeps the receipt open when deleting it fails', async () => {
    const navigate = spyOn(router, 'navigate').and.resolveTo(true);
    service.deleteReceipt.and.resolveTo(null);
    await component.borrar();
    expect(toast.info).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('shows the confirmation summary only when it has one', () => {
    service.receipt.set(makeReceipt({ status: 'confirmed' }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.ficha__confirmada-detalle')).toBeNull();
  });

  it('maps statuses and error codes, including unknown error codes', () => {
    expect(component.variante('queued')).toBe('primary');
    expect(component.variante('analyzing')).toBe('primary');
    expect(component.variante('review')).toBe('warning');
    expect(component.variante('confirmed')).toBe('success');
    expect(component.variante('failed')).toBe('error');
    expect(component.variante('stopped')).toBe('neutral');
    expect(component.estado('queued')).toBe('receipts.estado.queued');
    expect(component.estado('stopped')).toBe('receipts.estado.stopped');
    expect(component.textoDeError('NO_CONFIG')).toBe('receipts.error.NO_CONFIG');
    expect(component.textoDeError('BAD_JSON')).toBe('receipts.error.BAD_JSON');
    expect(component.textoDeError('TIMEOUT')).toBe('receipts.error.TIMEOUT');
    expect(component.textoDeError('PROVIDER')).toBe('receipts.error.PROVIDER');
    expect(component.textoDeError('UNRECOGNIZED')).toBe('receipts.error.PROVIDER');
  });

  it('explains a missing ticket file and provider HTTP authentication, quota and server errors', () => {
    expect(component.textoDeError('FILE_MISSING')).toBe('receipts.error.FILE_MISSING');
    expect(component.textoDeError('TIMEOUT')).toBe('receipts.error.TIMEOUT');

    const textoDeError = component.textoDeError.bind(component) as (
      codigo: string,
      job?: ReceiptJob | null
    ) => string;
    const diagnostics = (providerHttpStatus: number) =>
      ({ provider_http_status: providerHttpStatus }) as unknown as ReceiptJob;
    expect(textoDeError('PROVIDER', diagnostics(401))).toBe('receipts.error.PROVIDER_AUTH');
    expect(textoDeError('PROVIDER', diagnostics(403))).toBe('receipts.error.PROVIDER_AUTH');
    expect(textoDeError('PROVIDER', diagnostics(429))).toBe('receipts.error.PROVIDER_RATE_LIMIT');
    expect(textoDeError('PROVIDER', diagnostics(503))).toBe('receipts.error.PROVIDER_SERVER');
    expect(
      textoDeError(
        'PROVIDER',
        makeJob({
          provider_http_status: 400,
          provider_error_code: 'unsupported_parameter',
          provider_error_param: 'temperature'
        })
      )
    ).toBe('receipts.error.PROVIDER_UNSUPPORTED_PARAMETER');
    expect(
      textoDeError(
        'PROVIDER',
        makeJob({ provider_http_status: 400, provider_error_param: 'input_file' })
      )
    ).toBe('receipts.error.PROVIDER_FILE_INPUT');
  });

  it('shows a per-ticket diagnostic copy action only for a failed ticket with a job', () => {
    service.receipt.set(makeReceipt({ status: 'failed', error: 'PROVIDER', job: makeJob() }));
    fixture.detectChanges();

    const action = fixture.nativeElement.querySelector(
      '[data-test="receipt-copy-diagnostic"]'
    ) as HTMLElement | null;
    const button = action?.matches('button')
      ? (action as HTMLButtonElement)
      : (action?.querySelector('button') as HTMLButtonElement | null);
    expect(button).not.toBeNull();
    expect(button?.textContent).toContain('receipts.copy_diagnostic');

    service.receipt.set(makeReceipt({ status: 'failed', error: 'PROVIDER', job: null }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-test="receipt-copy-diagnostic"]')).toBeNull();
  });

  it('copies only the allowlisted diagnostic for this ticket and announces success accessibly', async () => {
    const job = {
      ...makeJob(),
      provider_response_id: 'resp_synthetic123',
      provider_transport: 'responses_background',
      provider_http_status: 400,
      provider_error_code: 'responses_input_unsupported',
      elapsed_ms: 451,
      diagnostic_stage: 'failed',
      diagnosticTrace: [
        {
          at: '2026-11-03T09:34:13.000Z',
          attempt: 1,
          claimGeneration: 1,
          stage: 'worker_claimed',
          message: 'private prompt sentinel'
        },
        {
          at: '2026-11-03T09:34:13.100Z',
          attempt: 1,
          claimGeneration: 1,
          stage: 'runtime_started',
          apiKey: 'synthetic-secret-sentinel'
        },
        {
          at: '2026-11-03T09:34:14.000Z',
          attempt: 1,
          claimGeneration: 1,
          stage: 'provider_polling',
          httpStatus: 202,
          responseId: 'resp_synthetic123',
          elapsedMs: 1000
        },
        {
          at: '2026-11-03T09:40:13.000Z',
          attempt: 1,
          claimGeneration: 1,
          stage: 'worker_stalled',
          code: 'WORKER_STALLED',
          elapsedMs: 360_000,
          errorDetail: 'private error body sentinel'
        },
        {
          at: '2026-11-03T09:40:14.000Z',
          attempt: 1,
          claimGeneration: 1,
          stage: 'not_allowlisted',
          providerUrl: 'https://private.invalid/v1'
        }
      ],
      error_detail: 'raw provider body and synthetic-secret-sentinel',
      provider_url: 'https://private.invalid/v1',
      api_key: 'synthetic-secret-sentinel',
      prompt: 'private prompt sentinel',
      output: 'private output sentinel'
    } as unknown as ReceiptJob;
    service.receipt.set(makeReceipt({ status: 'failed', error: 'PROVIDER', job }));
    fixture.detectChanges();

    const action = fixture.nativeElement.querySelector(
      '[data-test="receipt-copy-diagnostic"]'
    ) as HTMLElement | null;
    const button = action?.matches('button')
      ? (action as HTMLButtonElement)
      : (action?.querySelector('button') as HTMLButtonElement | null);
    const feedback = fixture.nativeElement.querySelector(
      '[role="status"][aria-live="polite"]'
    ) as HTMLElement | null;
    expect(feedback).not.toBeNull();
    expect(feedback?.textContent?.trim()).toBe('');
    button?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(clipboard.copy).toHaveBeenCalledOnceWith(jasmine.any(String));
    const copied = clipboard.copy.calls.argsFor(0)[0] as string;
    expect(JSON.parse(copied)).toEqual({
      jobId: 'job-receipt-17',
      kind: 'receipt',
      status: 'failed',
      attempts: 4,
      maxAttempts: 4,
      createdAt: '2026-11-01T17:34:59.000Z',
      error: 'PROVIDER',
      diagnosticStage: 'failed',
      providerResponseId: 'resp_synthetic123',
      providerTransport: 'responses_background',
      providerHttpStatus: 400,
      providerErrorCode: 'responses_input_unsupported',
      elapsedMs: 451,
      trace: [
        {
          at: '2026-11-03T09:34:13.000Z',
          attempt: 1,
          claimGeneration: 1,
          stage: 'worker_claimed'
        },
        {
          at: '2026-11-03T09:34:13.100Z',
          attempt: 1,
          claimGeneration: 1,
          stage: 'runtime_started'
        },
        {
          at: '2026-11-03T09:34:14.000Z',
          attempt: 1,
          claimGeneration: 1,
          stage: 'provider_polling',
          httpStatus: 202,
          responseId: 'resp_synthetic123',
          elapsedMs: 1000
        },
        {
          at: '2026-11-03T09:40:13.000Z',
          attempt: 1,
          claimGeneration: 1,
          stage: 'worker_stalled',
          code: 'WORKER_STALLED',
          elapsedMs: 360_000
        }
      ]
    });
    expect(copied).not.toContain(RECEIPT_ID);
    expect(copied).not.toContain('synthetic-secret-sentinel');
    expect(copied).not.toContain('private.invalid');
    expect(copied).not.toContain('private prompt sentinel');
    expect(copied).not.toContain('private output sentinel');
    expect(copied).not.toContain('private error body sentinel');
    expect(feedback?.textContent).toContain('receipts.copy_diagnostic_success');
  });

  it('explains worker stalls and unexpected worker exceptions without raw details', () => {
    expect(component.textoDeError('WORKER_STALLED')).toBe('receipts.error.WORKER_STALLED');
    expect(component.textoDeError('WORKER_EXCEPTION')).toBe('receipts.error.WORKER_EXCEPTION');
  });

  it('announces clipboard rejection without exposing the browser error', async () => {
    clipboard.copy.and.rejectWith(new Error('synthetic clipboard permission detail'));
    service.receipt.set(
      makeReceipt({
        status: 'failed',
        error: 'FILE_MISSING',
        job: makeJob({ error_code: 'FILE_MISSING' })
      })
    );
    fixture.detectChanges();

    const action = fixture.nativeElement.querySelector(
      '[data-test="receipt-copy-diagnostic"]'
    ) as HTMLElement | null;
    const button = action?.matches('button')
      ? (action as HTMLButtonElement)
      : (action?.querySelector('button') as HTMLButtonElement | null);
    button?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    const feedback = fixture.nativeElement.querySelector(
      '[role="status"][aria-live="polite"]'
    ) as HTMLElement | null;
    expect(feedback?.textContent).toContain('receipts.copy_diagnostic_failed');
    expect(fixture.nativeElement.textContent).not.toContain(
      'synthetic clipboard permission detail'
    );
  });

  it('does not copy arbitrary provider error strings from a malformed DTO', async () => {
    const marker = 'private-provider-error-sentinel';
    const job = makeJob({
      provider_error_type: marker,
      provider_error_code: marker,
      provider_error_param: marker
    });
    service.receipt.set(makeReceipt({ status: 'failed', error: 'PROVIDER', job }));
    fixture.detectChanges();

    const action = fixture.nativeElement.querySelector(
      '[data-test="receipt-copy-diagnostic"]'
    ) as HTMLElement | null;
    const button = action?.matches('button')
      ? (action as HTMLButtonElement)
      : (action?.querySelector('button') as HTMLButtonElement | null);
    button?.click();
    await fixture.whenStable();

    const copied = clipboard.copy.calls.argsFor(0)[0] as string;
    const diagnostic = JSON.parse(copied) as Record<string, unknown>;
    expect(copied).not.toContain(marker);
    expect(Object.hasOwn(diagnostic, 'providerErrorType')).toBeFalse();
    expect(Object.hasOwn(diagnostic, 'providerErrorCode')).toBeFalse();
    expect(Object.hasOwn(diagnostic, 'providerErrorParam')).toBeFalse();
  });

  it('resolves category names with a key fallback and exposes category picker options', () => {
    expect(component.nombreCategoria('dairy')).toBe('Lácteos');
    expect(component.nombreCategoria('unknown-category')).toBe('unknown-category');
    expect(component.opcionesCategoria()).toEqual([
      { value: 'dairy', label: 'Lácteos', color: '#aabbcc' },
      { value: 'other', label: 'Otros', color: '#ddeeff' }
    ]);
    expect(component.revisable('review')).toBeTrue();
    expect(component.revisable('confirmed')).toBeFalse();
  });

  it('shows the live reading state for queued and analyzing receipts, and turns it off for review', () => {
    service.receipt.set(makeReceipt({ status: 'queued' }));
    expect(component.enMarcha()).toBeTrue();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-test="ticket-reading"]')).not.toBeNull();

    service.receipt.set(makeReceipt({ status: 'analyzing' }));
    expect(component.enMarcha()).toBeTrue();
    service.receipt.set(makeReceipt({ status: 'review' }));
    expect(component.enMarcha()).toBeFalse();
  });

  it('calculates line totals, matching state, and handles missing receipts or totals', () => {
    expect(component.suma()).toBe(250);
    expect(component.cuadra()).toBeTrue();
    service.receipt.set(makeReceipt({ totalMinor: 300 }));
    expect(component.cuadra()).toBeFalse();
    service.receipt.set(makeReceipt({ totalMinor: null }));
    expect(component.cuadra()).toBeTrue();
    service.receipt.set(null);
    expect(component.suma()).toBe(0);
    expect(component.cuadra()).toBeTrue();
  });

  it('converts price and quantity text safely, including commas and invalid input', () => {
    expect(component.centimosDe('')).toBeNull();
    expect(component.centimosDe('  ')).toBeNull();
    expect(component.centimosDe('1,239')).toBe(124);
    expect(component.centimosDe('not a price')).toBeNull();
    expect(component.numeroDe('3,5')).toBe(3.5);
    expect(component.numeroDe('0')).toBe(1);
    expect(component.numeroDe('-2')).toBe(1);
    expect(component.numeroDe('invalid')).toBe(1);
  });

  it('updates a line then refreshes; quick offer summaries remain readable', async () => {
    const line = component.lineas()[0];
    await component.editarLinea(line, { name: 'Leche entera' });
    expect(service.updateLine).toHaveBeenCalledOnceWith(RECEIPT_ID, 'line-1', {
      name: 'Leche entera'
    });
    expect(service.loadReceipt).toHaveBeenCalledWith(RECEIPT_ID);

    await component.aplicarOfertaRapida(line, { buy: 3, take: 2 });
    expect(service.updateLine.calls.mostRecent().args[2]).toEqual({
      offer: { buy: 3, take: 2 },
      discount: null
    });
    expect(component.resumenPromocion(makeLine({ offer: { buy: 2, take: 1 } }))).toBe('2x1');
    expect(
      component.resumenPromocion(
        makeLine({ discount: { kind: 'amount', valueMinor: 250, units: 1 } })
      )
    ).toBe('2,50 € · 1/2');
  });

  it('opens an accessible offer editor with one-tap offers and Basketra discount modes', () => {
    fixture.detectChanges();
    const opener = fixture.nativeElement.querySelector(
      '[data-test="receipt-promotion-open"]'
    ) as HTMLButtonElement;
    expect(opener).not.toBeNull();
    opener.click();
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector('[data-test="receipt-promotion-mode-none"]')).not.toBeNull();
    expect(dialog.querySelector('[data-test="receipt-promotion-mode-percent"]')).not.toBeNull();
    expect(dialog.querySelector('[data-test="receipt-promotion-mode-amount"]')).not.toBeNull();
    expect(dialog.querySelector('[data-test="receipt-offer-preset-3x2"]')).not.toBeNull();
    expect(dialog.querySelector('[data-test="receipt-offer-preset-2x1"]')).not.toBeNull();
    expect(dialog.querySelector('[data-test="receipt-offer-preset-4x3"]')).not.toBeNull();
    expect(dialog.querySelector('[data-test="receipt-offer-preset-5x4"]')).not.toBeNull();
    (
      dialog.querySelector('[data-test="receipt-promotion-mode-amount"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    expect(dialog.textContent).toContain('receipts.descuento_importe_total_hint');
  });

  it('uses a floating category picker and a bounded numeric discount input', () => {
    const picker = fixture.debugElement.query(By.css('app-picker'));
    expect(picker.componentInstance.floatingPanel).toBeTrue();

    const line = component.lineas()[0];
    component.abrirEditorPromocion(line);
    component.seleccionarModoPromocion('percent');
    fixture.detectChanges();

    let value = fixture.nativeElement.querySelector(
      '[data-test="receipt-promotion-value"]'
    ) as HTMLInputElement;
    expect(value.type).toBe('number');
    expect(value.min).toBe('0.01');
    expect(value.step).toBe('0.01');
    expect(value.max).toBe('99.99');

    component.seleccionarModoPromocion('amount');
    fixture.detectChanges();
    value = fixture.nativeElement.querySelector(
      '[data-test="receipt-promotion-value"]'
    ) as HTMLInputElement;
    expect(value.type).toBe('number');
    expect(value.min).toBe('0.01');
    expect(value.step).toBe('0.01');
    expect(value.hasAttribute('max')).toBeFalse();
  });

  it('reopens persisted discounts using the canonical decimal value required by number inputs', () => {
    service.receipt.set(
      makeReceipt({
        lines: [makeLine({ discount: { kind: 'amount', valueMinor: 125, units: 1 } })]
      })
    );
    fixture.detectChanges();
    component.abrirEditorPromocion(component.lineas()[0]!);
    fixture.detectChanges();
    expect(
      (
        fixture.nativeElement.querySelector(
          '[data-test="receipt-promotion-value"]'
        ) as HTMLInputElement
      ).value
    ).toBe('1.25');

    service.receipt.set(
      makeReceipt({
        lines: [makeLine({ discount: { kind: 'percent', percentBps: 1250, units: null } })]
      })
    );
    fixture.detectChanges();
    component.abrirEditorPromocion(component.lineas()[0]!);
    fixture.detectChanges();
    expect(
      (
        fixture.nativeElement.querySelector(
          '[data-test="receipt-promotion-value"]'
        ) as HTMLInputElement
      ).value
    ).toBe('12.50');
  });

  it('previews valid offer and discount effects before saving, and hides invalid drafts', () => {
    const line = component.lineas()[0];
    component.abrirEditorPromocion(line);
    expect(component.previsualizacionPromocion()).toBeNull();

    component.seleccionarModoPromocion('amount');
    component.valorPromocionDraft.set('0');
    expect(component.previsualizacionPromocion()).toBeNull();
    component.valorPromocionDraft.set('1,25');
    component.unidadesPromocionDraft.set('1');
    expect(component.previsualizacionPromocion()).toBe('receipts.preview_promotion_amount');
    expect(i18n.t).toHaveBeenCalledWith('receipts.preview_promotion_amount', {
      amount: '1,25',
      units: '1/2'
    });

    component.seleccionarModoPromocion('percent');
    component.valorPromocionDraft.set('12,5');
    component.unidadesPromocionDraft.set('');
    expect(component.previsualizacionPromocion()).toBe('receipts.preview_promotion_percent');
    expect(i18n.t).toHaveBeenCalledWith('receipts.preview_promotion_percent', {
      percent: '12,5',
      units: '2/2'
    });

    component.valorPromocionDraft.set('99.99');
    expect(component.previsualizacionPromocion()).toBe('receipts.preview_promotion_percent');
    component.valorPromocionDraft.set('100');
    expect(component.previsualizacionPromocion()).toBeNull();
    component.valorPromocionDraft.set('12.345');
    expect(component.previsualizacionPromocion()).toBeNull();

    component.seleccionarModoPromocion('offer');
    component.compraPromocionDraft.set('3');
    component.pagaPromocionDraft.set('2');
    expect(component.previsualizacionPromocion()).toBe('receipts.preview_promotion_offer');
    expect(i18n.t).toHaveBeenCalledWith('receipts.preview_promotion_offer', {
      buy: 3,
      take: 2,
      free: 1
    });
  });

  it('saves a total fixed discount for selected units and keeps the paid line amount unchanged', async () => {
    const line = component.lineas()[0];
    component.abrirEditorPromocion(line);
    component.seleccionarModoPromocion('amount');
    component.valorPromocionDraft.set('1,25');
    component.unidadesPromocionDraft.set('1');

    await component.guardarPromocion();

    expect(service.updateLine).toHaveBeenCalledOnceWith(RECEIPT_ID, 'line-1', {
      offer: null,
      discount: { kind: 'amount', valueMinor: 125, units: 1 }
    });
    expect(component.suma()).toBe(250);
  });

  it('saves percentages in basis points, treats blank units as all units, and applies quick offers in one action', async () => {
    const line = component.lineas()[0];
    component.abrirEditorPromocion(line);
    component.seleccionarModoPromocion('percent');
    component.valorPromocionDraft.set('12,5');
    component.unidadesPromocionDraft.set('');
    await component.guardarPromocion();

    expect(service.updateLine.calls.mostRecent().args[2]).toEqual({
      offer: null,
      discount: { kind: 'percent', percentBps: 1250, units: null }
    });

    service.updateLine.calls.reset();
    await component.aplicarOfertaRapida(line, { buy: 3, take: 2 });
    expect(service.updateLine).toHaveBeenCalledOnceWith(RECEIPT_ID, 'line-1', {
      offer: { buy: 3, take: 2 },
      discount: null
    });
  });

  it('accepts 99.99 percent but rejects 100 percent', async () => {
    const line = component.lineas()[0];
    component.abrirEditorPromocion(line);
    component.seleccionarModoPromocion('percent');
    component.valorPromocionDraft.set('100');
    await component.guardarPromocion();
    expect(service.updateLine).not.toHaveBeenCalled();

    component.valorPromocionDraft.set('99.99');
    await component.guardarPromocion();
    expect(service.updateLine).toHaveBeenCalledOnceWith(RECEIPT_ID, 'line-1', {
      offer: null,
      discount: { kind: 'percent', percentBps: 9999, units: null }
    });
  });

  it('rejects invalid discount values, unit caps and custom offers without sending a patch', async () => {
    const line = component.lineas()[0];
    component.abrirEditorPromocion(line);
    component.seleccionarModoPromocion('amount');
    component.valorPromocionDraft.set('0');
    await component.guardarPromocion();
    expect(service.updateLine).not.toHaveBeenCalled();

    component.seleccionarModoPromocion('percent');
    component.valorPromocionDraft.set('101');
    await component.guardarPromocion();
    expect(service.updateLine).not.toHaveBeenCalled();

    component.valorPromocionDraft.set('12.345');
    await component.guardarPromocion();
    expect(service.updateLine).not.toHaveBeenCalled();

    component.valorPromocionDraft.set('15');
    component.unidadesPromocionDraft.set('3');
    await component.guardarPromocion();
    expect(service.updateLine).not.toHaveBeenCalled();

    component.seleccionarModoPromocion('offer');
    component.compraPromocionDraft.set('2');
    component.pagaPromocionDraft.set('2');
    await component.guardarPromocion();
    expect(service.updateLine).not.toHaveBeenCalled();
  });

  it('does not refresh a line after a failed update so its draft is retained', async () => {
    service.updateLine.and.resolveTo(null);
    service.loadReceipt.calls.reset();

    await component.editarLinea(component.lineas()[0], { note: 'Borrador sin guardar' });

    expect(service.updateLine).toHaveBeenCalledOnceWith(RECEIPT_ID, 'line-1', {
      note: 'Borrador sin guardar'
    });
    expect(service.loadReceipt).not.toHaveBeenCalled();
  });

  it('adds a line, stores the new id for highlighting, and handles a failed creation', async () => {
    await component.anadirLinea();
    expect(service.addLine).toHaveBeenCalledOnceWith(RECEIPT_ID, {
      name: 'receipts.nombre',
      quantity: 1,
      category: 'other'
    });
    expect(service.loadReceipt).toHaveBeenCalledWith(RECEIPT_ID);
    expect(component.ultimaNueva()).toBe('line-new');

    service.addLine.and.resolveTo(null);
    await component.anadirLinea();
    expect(component.ultimaNueva()).toBe('line-new');
  });

  it('deletes a line only after confirmation', async () => {
    const line = component.lineas()[0];
    confirm.confirm.and.resolveTo(false);
    await component.quitarLinea(line);
    expect(confirm.confirm).toHaveBeenCalledWith(
      jasmine.objectContaining({ message: 'Leche', variant: 'danger' })
    );
    expect(service.deleteLine).not.toHaveBeenCalled();

    confirm.confirm.and.resolveTo(true);
    await component.quitarLinea(line);
    expect(service.deleteLine).toHaveBeenCalledOnceWith(RECEIPT_ID, 'line-1');
    expect(service.loadReceipt).toHaveBeenCalledWith(RECEIPT_ID);
  });

  describe('a receipt that looks repeated', () => {
    const duplicate = {
      id: 'first',
      store: 'Mercado Norte',
      purchaseDate: '2026-12-30',
      totalMinor: 8529,
      similarity: 92
    };
    const alert = () =>
      fixture.nativeElement.querySelector('[data-test="ticket-duplicate"]') as HTMLElement | null;
    const show = (values: Partial<ReceiptDetail>) => {
      service.receipt.set(makeReceipt({ status: 'review', duplicate, ...values }));
      fixture.detectChanges();
    };

    it('points to the other one and archives it', async () => {
      show({});
      expect(alert()?.querySelector('a')?.getAttribute('href')).toBe('/receipts/first');
      expect(alert()?.textContent).toContain('Mercado Norte');
      await component.responderDuplicado(true);
      expect(service.answerDuplicate).toHaveBeenCalledOnceWith(RECEIPT_ID, true);
      expect(service.loadReceipt).toHaveBeenCalledWith(RECEIPT_ID);
    });

    it('asks before confirming and confirms only when it is another one', async () => {
      show({});
      confirm.confirm.and.resolveTo(false);
      await component.confirmar();
      expect(service.confirm).not.toHaveBeenCalled();
      confirm.confirm.and.resolveTo(true);
      await component.confirmar();
      expect(service.answerDuplicate).toHaveBeenCalledOnceWith(RECEIPT_ID, false);
      expect(service.confirm).toHaveBeenCalledOnceWith(RECEIPT_ID);
    });

    it('does not confirm when the answer could not be saved', async () => {
      show({});
      service.answerDuplicate.and.resolveTo(null);
      await component.confirmar();
      expect(service.confirm).not.toHaveBeenCalled();
    });

    it('can only be recovered once archived', () => {
      show({ status: 'stopped', archivedAsDuplicate: true, duplicate: null });
      expect(alert()?.querySelectorAll('app-button').length).toBe(1);
      expect(alert()?.querySelector('a')).toBeNull();
      expect(fixture.nativeElement.querySelector('[data-test="confirmar-ticket"]')).toBeNull();
    });
  });

  it('stops a job and retries failed work with a receipt refresh', async () => {
    service.loadReceipt.calls.reset();
    await component.parar();
    expect(service.stopJob).toHaveBeenCalledOnceWith(RECEIPT_ID);
    expect(service.loadReceipt).toHaveBeenCalledWith(RECEIPT_ID);

    await component.reintentar();
    expect(service.retryJob).toHaveBeenCalledOnceWith(RECEIPT_ID);
    expect(service.loadReceipt).toHaveBeenCalledTimes(2);
  });

  it('does not delete until confirmed, then deletes, toasts, and navigates away', async () => {
    confirm.confirm.and.resolveTo(false);
    await component.borrar();
    expect(service.deleteReceipt).not.toHaveBeenCalled();

    confirm.confirm.and.resolveTo(true);
    const navigate = spyOn(router, 'navigate').and.resolveTo(true);
    await component.borrar();
    expect(confirm.confirm.calls.mostRecent().args[0].message).toBe('Tienda inicial');
    expect(service.deleteReceipt).toHaveBeenCalledOnceWith(RECEIPT_ID);
    expect(toast.info).toHaveBeenCalledWith('receipts.ticket_borrado');
    expect(navigate).toHaveBeenCalledOnceWith(['/receipts']);
  });

  it('says what stays when a confirmed receipt is deleted', async () => {
    service.receipt.set(makeReceipt({ status: 'confirmed', store: 'Mercado' }));
    confirm.confirm.and.resolveTo(false);
    await component.borrar();
    expect(confirm.confirm.calls.mostRecent().args[0].message).toBe(
      'Mercado. receipts.borrar_conserva_datos'
    );
  });

  it('uses the file name or an empty string when confirming receipt deletion without a store', async () => {
    service.receipt.set(makeReceipt({ store: null, fileName: 'receipt.pdf' }));
    await component.borrar();
    expect(confirm.confirm.calls.mostRecent().args[0].message).toBe('receipt.pdf');
    service.receipt.set(makeReceipt({ store: null, fileName: null }));
    await component.borrar();
    expect(confirm.confirm.calls.mostRecent().args[0].message).toBe('');
  });

  it('confirms once, refreshes and toasts on success, and resets its busy state on no result', async () => {
    await component.confirmar();
    expect(service.confirm).toHaveBeenCalledOnceWith(RECEIPT_ID);
    expect(component.confirmando()).toBeFalse();
    expect(component.resultado()).toEqual(
      jasmine.objectContaining({
        pricesRecorded: 1,
        pantryMoved: 2,
        pantryMerged: 3
      })
    );
    expect(service.loadReceipt).toHaveBeenCalledWith(RECEIPT_ID);
    expect(toast.success).toHaveBeenCalledWith('receipts.confirmado', 'receipts.ver_inventario');

    service.confirm.and.resolveTo(null);
    service.loadReceipt.calls.reset();
    await component.confirmar();
    expect(component.confirmando()).toBeFalse();
    expect(service.loadReceipt).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it('creates a category from the line, reuses equivalent names and restores the picker on failure', async () => {
    const line = component.lineas()[0];
    const [existing] = categories();
    const picker = { value: 'Bebé' as string | null };
    pantry.createCategory.and.resolveTo({ ok: true, data: { key: 'bebe' } });
    await component.elegirCategoria(line, 'Bebé', picker);
    expect(pantry.createCategory).toHaveBeenCalledOnceWith({ name: 'Bebé' });
    expect(service.updateLine).toHaveBeenCalledWith(RECEIPT_ID, line.id, { category: 'bebe' });
    expect(picker.value).toBe('bebe');

    pantry.createCategory.calls.reset();
    for (const value of [existing.key, existing.name.toUpperCase()]) {
      await component.elegirCategoria(line, value, picker);
      expect(picker.value).toBe(existing.key);
    }
    expect(pantry.createCategory).not.toHaveBeenCalled();

    service.updateLine.calls.reset();
    pantry.createCategory.and.resolveTo({ ok: false, status: 0, error: 'NETWORK', message: '' });
    picker.value = 'Mascotas';
    await component.elegirCategoria(line, 'Mascotas', picker);
    expect(picker.value).toBe(line.category);
    expect(service.updateLine).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('receipts.categoria_error');
  });

  it('fills only untouched fields when the analysis finishes with the page open', () => {
    service.receipt.set(makeReceipt({ status: 'analyzing', store: null, purchaseDate: null }));
    fixture.detectChanges();
    component.cambiarTienda('Tienda manual');
    service.receipt.set(makeReceipt({ store: 'Tienda leída', purchaseDate: '2026-01-05' }));
    fixture.detectChanges();
    expect(component.fechaCompraDraft()).toBe('2026-01-05');
    expect(component.tiendaDraft()).toBe('Tienda manual');
  });

  it('saves a pending date before confirming', async () => {
    component.cambiarFechaCompra('2026-01-05');
    await component.confirmar();
    expect(service.updateReceipt).toHaveBeenCalledOnceWith(RECEIPT_ID, {
      purchaseDate: '2026-01-05'
    });
    expect(service.updateReceipt).toHaveBeenCalledBefore(service.confirm);
  });

  it('does not confirm when the pending date is future or cannot be saved', async () => {
    component.cambiarFechaCompra('2999-01-01');
    await component.confirmar();
    expect(service.updateReceipt).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('receipts.fecha_futura');

    service.updateReceipt.and.resolveTo(null);
    component.cambiarFechaCompra('2026-01-05');
    await component.confirmar();
    expect(toast.error).toHaveBeenCalledWith('receipts.metadatos_error');
    expect(service.confirm).not.toHaveBeenCalled();
    expect(component.confirmando()).toBeFalse();
  });

  it('explains what the date changes in each state', () => {
    expect(component.ayudaFecha()).toBe('');
    component.cambiarFechaCompra('');
    expect(component.ayudaFecha()).toBe('receipts.fecha_sin_detectar_ayuda');
    service.receipt.set(makeReceipt({ status: 'confirmed' }));
    expect(component.ayudaFecha()).toBe('receipts.fecha_historial_ayuda');
  });

  it('guards a duplicate confirmation while a confirmation request is already active', async () => {
    component.confirmando.set(true);
    await component.confirmar();
    expect(service.confirm).not.toHaveBeenCalled();
  });

  it('renders terminal receipt lines read-only and hides deletion for confirmed receipts', () => {
    service.receipt.set(makeReceipt({ status: 'confirmed' }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#line-line-1-nombre')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-test="confirmar-ticket"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-test="ticket-confirmed"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#ticket-notas')).toBeNull();
  });

  it('shows error and warnings, keeps review fields editable, and disables confirmation for no lines', () => {
    service.receipt.set(
      makeReceipt({
        error: 'BAD_JSON',
        warnings: ['Línea dudosa'],
        lines: [],
        items: 0,
        totalMinor: null
      })
    );
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[data-test="ticket-error"]')?.textContent
    ).toContain('receipts.error.BAD_JSON');
    expect(fixture.nativeElement.querySelector('.ficha__avisos')?.textContent).toContain(
      'Línea dudosa'
    );
    const confirmButton = fixture.nativeElement.querySelector(
      '[data-test="confirmar-ticket"] button'
    ) as HTMLButtonElement | null;
    expect(confirmButton?.disabled).toBeTrue();
  });

  it('unwatches the service when the component is destroyed', () => {
    fixture.destroy();
    expect(service.unwatch).toHaveBeenCalledOnceWith();
  });

  it('stops the live poll when the receipt changes to a terminal state', fakeAsync(() => {
    fixture.destroy();
    service.receipt.set(makeReceipt({ status: 'analyzing' }));
    fixture = TestBed.createComponent(ReceiptDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    tick(1000);
    expect(service.refreshReceipt).toHaveBeenCalledWith(RECEIPT_ID);
    service.receipt.set(makeReceipt({ status: 'review' }));
    tick(2000);
    const callsAtStop = service.refreshReceipt.calls.count();
    tick(2000);
    expect(service.refreshReceipt.calls.count()).toBe(callsAtStop);
  }));
});
