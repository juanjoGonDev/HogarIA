import { HouseholdService } from '../../core/services/household.service';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { I18nService } from '../../core/services/i18n.service';
import { ReceiptsService } from '../../core/services/receipts.service';
import type {
  Receipt,
  ReceiptQueueSnapshot,
  ReceiptStatus
} from '../../shared/models/receipt.model';
import { ConfirmService } from '../../core/services/confirm.service';
import { ReceiptsComponent } from './receipts.component';

function queueSnapshot(jobs: ReceiptQueueSnapshot['jobs'] = []): ReceiptQueueSnapshot {
  return {
    jobs,
    counts: { queued: 0, running: 0, failed: 0 }
  };
}

function ticket(id: string, status: ReceiptStatus = 'review'): Receipt {
  return {
    id,
    status,
    store: 'Mercado local',
    purchaseDate: '2026-10-01',
    currency: 'EUR',
    totalMinor: 1234,
    notes: null,
    fileUrl: `/api/receipts/${id}/file`,
    fileKind: 'png',
    files: [{ url: '/synthetic/receipt.png', kind: 'png' }],
    fileName: `${id}.png`,
    error: null,
    warnings: [],
    createdAt: '2026-10-01T12:00:00.000Z',
    updatedAt: '2026-10-01T12:00:00.000Z',
    confirmedAt: null,
    items: 1
  };
}

describe('ReceiptsComponent', () => {
  const contextRevision = signal(0);
  let fixture: ComponentFixture<ReceiptsComponent>;
  let component: ReceiptsComponent;
  let service: jasmine.SpyObj<ReceiptsService>;
  let receipts: ReturnType<typeof signal<Receipt[]>>;
  let loading: ReturnType<typeof signal<boolean>>;
  let history: ReturnType<typeof signal<Receipt[]>>;
  let historyLoading: ReturnType<typeof signal<boolean>>;
  let historyError: ReturnType<typeof signal<boolean>>;
  let queue: ReturnType<typeof signal<ReceiptQueueSnapshot>>;
  let openHistory: jasmine.Spy;

  beforeEach(async () => {
    receipts = signal<Receipt[]>([]);
    loading = signal(false);
    history = signal<Receipt[]>([]);
    historyLoading = signal(false);
    historyError = signal(false);
    queue = signal(queueSnapshot());
    openHistory = jasmine.createSpy('filter');

    service = jasmine.createSpyObj<ReceiptsService>(
      'ReceiptsService',
      ['watch', 'unwatch', 'loadReceipts', 'loadHistory', 'retryHistory', 'upload', 'refreshQueue'],
      {
        receipts,
        loading,
        history,
        historyLoading,
        historyError,
        historyPages: { filter: openHistory } as never,
        queue
      }
    );
    service.upload.and.resolveTo(null);
    service.refreshQueue.and.returnValue(of(null));

    await TestBed.configureTestingModule({
      imports: [ReceiptsComponent],
      providers: [
        { provide: ReceiptsService, useValue: service },
        {
          provide: HouseholdService,
          useValue: { contextRevision, switchingHousehold: signal(false) }
        },
        {
          provide: I18nService,
          useValue: {
            changeTick: signal(0),
            t: (key: string) => key
          }
        },
        provideRouter([])
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(ReceiptsComponent);
    component = fixture.componentInstance;
  });

  it('starts queue watching and loads both sections once, then unwatches on destroy', () => {
    fixture.detectChanges();

    expect(service.watch).toHaveBeenCalledTimes(1);
    expect(service.loadReceipts).toHaveBeenCalledTimes(1);
    expect(openHistory).toHaveBeenCalledOnceWith({});

    fixture.destroy();

    expect(service.unwatch).toHaveBeenCalledTimes(1);
  });

  it('loads the receipts of the new home while the page stays open', () => {
    fixture.detectChanges();
    contextRevision.update((revision) => revision + 1);
    fixture.detectChanges();
    expect(service.loadReceipts).toHaveBeenCalledTimes(2);
    expect(service.loadHistory).toHaveBeenCalledTimes(1);
  });

  it('refreshes active tickets and history when a watched queue job changes state', async () => {
    const queuedJob = {
      id: 'job-1',
      status: 'queued' as const,
      attempts: 0,
      max_attempts: 3,
      error_code: null,
      created_at: '2026-10-01T12:00:00.000Z',
      receipt_id: 'receipt-1',
      store: null,
      file_name: 'receipt.png',
      receipt_status: 'queued' as const,
      items: 0
    };
    // The first server snapshot is the baseline; mounting already loaded both sections.
    queue.set(queueSnapshot([queuedJob]));
    fixture.detectChanges();
    await fixture.whenStable();
    TestBed.flushEffects();

    expect(service.loadReceipts).toHaveBeenCalledTimes(1);
    expect(service.loadHistory).not.toHaveBeenCalled();

    // Counts and other snapshot details are deliberately not part of the queue signature.
    queue.set({
      ...queueSnapshot([{ ...queuedJob, attempts: 1 }]),
      counts: { queued: 1, running: 0, failed: 0 }
    });
    fixture.detectChanges();
    await fixture.whenStable();
    TestBed.flushEffects();
    expect(service.loadReceipts).toHaveBeenCalledTimes(1);
    expect(service.loadHistory).not.toHaveBeenCalled();

    queue.set(queueSnapshot([{ ...queuedJob, status: 'failed', receipt_status: 'failed' }]));
    fixture.detectChanges();
    await fixture.whenStable();
    TestBed.flushEffects();
    expect(service.loadReceipts).toHaveBeenCalledTimes(2);
    expect(service.loadHistory).toHaveBeenCalledTimes(1);
  });

  it('shows the empty state only after active and history loading finish', () => {
    loading.set(true);
    historyLoading.set(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.tickets__vacio')).toBeNull();
    expect(fixture.nativeElement.querySelector('.tickets__history-empty')).toBeNull();

    loading.set(false);
    historyLoading.set(false);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.tickets__vacio')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.tickets__history-empty')).not.toBeNull();
  });

  it('renders history errors without a false empty state and retries', () => {
    historyError.set(true);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="alert"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.tickets__history-empty')).toBeNull();
    fixture.nativeElement.querySelector('[data-test="load-retry"] button').click();
    expect(service.retryHistory).toHaveBeenCalledTimes(1);
  });

  it('keeps only the five latest here and links to the whole history', () => {
    history.set(Array.from({ length: 7 }, (_, n) => ticket(`past-${n}`)));
    fixture.detectChanges();
    const rows = fixture.nativeElement.querySelectorAll('[data-test="ticket-history-item"]');
    expect(rows).toHaveSize(5);
    expect(
      fixture.nativeElement.querySelector('[data-test="receipt-history-link"]').getAttribute('href')
    ).toBe('/receipts/history');
  });

  it('renders active and historical receipt rows with their status labels', () => {
    receipts.set([ticket('active', 'analyzing')]);
    history.set([ticket('past', 'confirmed')]);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-test="ticket-analyzing"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-test="ticket-history-item"]')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Mercado local');
    expect(fixture.nativeElement.textContent).toContain('receipts.fecha_compra');
    expect(fixture.nativeElement.textContent).toContain('receipts.estado.analyzing');
    expect(fixture.nativeElement.textContent).toContain('receipts.estado.confirmed');
  });

  it('shows every receipt status with its own label', () => {
    const statuses: ReceiptStatus[] = ['review', 'confirmed', 'failed', 'stopped'];
    history.set(statuses.map((status) => ticket(status, status)));
    fixture.detectChanges();
    const badges = [...fixture.nativeElement.querySelectorAll('app-badge')] as HTMLElement[];
    expect(badges.map((badge) => badge.textContent?.trim())).toEqual(
      statuses.map((status) => `receipts.estado.${status}`)
    );
  });

  it('prevents unsupported and oversized uploads without calling the service', () => {
    const unsupported = new File(['not a receipt'], 'notes.txt', { type: 'text/plain' });
    component.elegir({
      target: { files: [unsupported], value: 'C:\\fakepath\\notes.txt' }
    } as unknown as Event);
    expect(component.errorSubida()).toBe('receipts.eso_no_es_un_ticket');

    const oversized = new File(['small fixture'], 'large.png', { type: 'image/png' });
    Object.defineProperty(oversized, 'size', { value: 10 * 1024 * 1024 + 1 });
    component.elegir({
      target: { files: [oversized], value: 'C:\\fakepath\\large.png' }
    } as unknown as Event);

    expect(component.errorSubida()).toBe('receipts.pesa_demasiado');
    expect(service.upload).not.toHaveBeenCalled();
    expect(component.subiendo()).toBeFalse();
  });

  it('clears the file input and shows an upload error when the service rejects the file', async () => {
    fixture.detectChanges();
    const file = new File(['receipt'], 'receipt.webp', { type: 'image/webp' });
    const input = { files: [file], value: 'C:\\fakepath\\receipt.webp' };
    service.upload.and.resolveTo(null);

    component.elegir({ target: input } as unknown as Event);
    expect(input.value).toBe('');
    expect(service.upload).not.toHaveBeenCalled();
    void component.enviar();
    expect(component.subiendo()).toBeTrue();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(service.upload).toHaveBeenCalledOnceWith([file]);
    expect(component.subiendo()).toBeFalse();
    expect(component.errorSubida()).toBe('receipts.no_se_ha_podido');
    expect(component.paginas().map((pagina) => pagina.file)).toEqual([file]);
    expect(fixture.nativeElement.querySelector('[data-test="ticket-upload-error"]')).not.toBeNull();
    expect(service.loadReceipts).toHaveBeenCalledTimes(1);
  });

  describe('a receipt that is already uploaded', () => {
    const duplicate = {
      id: 'first',
      store: 'Mercado Norte',
      purchaseDate: '2026-12-30',
      totalMinor: 8529,
      similarity: 100
    };
    const file = new File(['x'], 'ticket.png', { type: 'image/png' });
    let confirm: jasmine.Spy;

    beforeEach(() => {
      fixture.detectChanges();
      confirm = spyOn(TestBed.inject(ConfirmService), 'confirm');
      service.upload.and.returnValues(
        Promise.resolve({ alreadyUploaded: duplicate }),
        Promise.resolve(ticket('again', 'queued'))
      );
      component.alSoltar({
        preventDefault: () => undefined,
        dataTransfer: { files: [file] }
      } as unknown as DragEvent);
    });

    it('is dropped when it is the same one', async () => {
      confirm.and.resolveTo(false);
      await component.enviar();
      expect(confirm.calls.mostRecent().args[0].message).toContain('Mercado Norte');
      expect(service.upload).toHaveBeenCalledOnceWith([file]);
      expect(component.paginas()).toEqual([]);
      expect(component.errorSubida()).toBeNull();
    });

    it('is uploaded when the person insists', async () => {
      confirm.and.resolveTo(true);
      await component.enviar();
      expect(service.upload.calls.allArgs()).toEqual([[[file]], [[file], true]]);
      expect(component.paginas()).toEqual([]);
    });
  });

  it('refreshes active, historical, and queue data after a successful drop upload', async () => {
    fixture.detectChanges();
    const file = new File(['receipt PDF fixture'], 'receipt.pdf', { type: 'application/pdf' });
    service.upload.and.resolveTo(ticket('new-receipt', 'queued'));
    const preventDefault = jasmine.createSpy('preventDefault');
    const event = {
      preventDefault,
      dataTransfer: { files: [file] }
    } as unknown as DragEvent;

    component.alArrastrar(event, true);
    expect(component.arrastrando()).toBeTrue();
    component.alSoltar(event);
    expect(component.arrastrando()).toBeFalse();
    expect(preventDefault).toHaveBeenCalledTimes(2);
    expect(service.upload).not.toHaveBeenCalled();
    await component.enviar();
    expect(component.paginas()).toEqual([]);

    expect(service.upload).toHaveBeenCalledOnceWith([file]);
    expect(service.loadReceipts).toHaveBeenCalledTimes(2);
    expect(service.loadHistory).toHaveBeenCalledTimes(1);
    expect(service.refreshQueue).toHaveBeenCalledTimes(1);
    expect(component.errorSubida()).toBeNull();
    expect(component.subiendo()).toBeFalse();
  });

  it('collects several photos of one receipt, lets one go and sends the rest together', async () => {
    fixture.detectChanges();
    const revoke = spyOn(URL, 'revokeObjectURL').and.callThrough();
    const photos = ['a', 'b', 'c'].map(
      (name) => new File([name], `${name}.png`, { type: 'image/png' })
    );
    const choose = (files: File[]) =>
      component.elegir({ target: { files, value: 'x' } } as unknown as Event);
    choose([photos[0], photos[1]]);
    choose([photos[2]]);
    fixture.detectChanges();
    const pages = () => fixture.nativeElement.querySelectorAll('[data-test="ticket-pagina"]');
    expect(pages()).toHaveSize(3);

    pages()[1].querySelector('button').click();
    fixture.detectChanges();
    expect(pages()).toHaveSize(2);
    expect(revoke).toHaveBeenCalledTimes(1);

    service.upload.and.resolveTo(ticket('new-receipt', 'queued'));
    await component.enviar();
    expect(service.upload).toHaveBeenCalledOnceWith([photos[0], photos[2]]);
    expect(revoke).toHaveBeenCalledTimes(3);
  });

  it('keeps at most six files and never sends an empty receipt', async () => {
    await component.enviar();
    expect(service.upload).not.toHaveBeenCalled();
    const files = Array.from(
      { length: 7 },
      (_, n) => new File(['x'], `${n}.png`, { type: 'image/png' })
    );
    component.elegir({ target: { files, value: 'x' } } as unknown as Event);
    expect(component.paginas()).toHaveSize(6);
    expect(component.errorSubida()).toBe('receipts.demasiadas_fotos');
  });

  it('clears drag state on drag leave and ignores a drop without files', () => {
    const preventDefault = jasmine.createSpy('preventDefault');
    const event = { preventDefault, dataTransfer: { files: [] } } as unknown as DragEvent;

    component.alArrastrar(event, true);
    component.alArrastrar(event, false);
    component.alSoltar(event);

    expect(preventDefault).toHaveBeenCalledTimes(3);
    expect(component.arrastrando()).toBeFalse();
    expect(service.upload).not.toHaveBeenCalled();
  });
});
