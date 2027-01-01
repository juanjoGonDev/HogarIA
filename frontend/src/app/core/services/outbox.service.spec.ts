import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { NEVER, of } from 'rxjs';
import type { ShoppingList, ShoppingListItem } from '../../shared/models/shopping.model';
import { offlineReadInterceptor } from '../interceptors/offline-read.interceptor';
import { AuthService } from './auth.service';
import { HouseholdService } from './household.service';
import { OutboxService } from './outbox.service';
import { ShoppingService } from './shopping.service';
import { STORAGE_KEYS, forgetOfflineReads } from './storage.service';
import { ToastService } from './toast.service';

const LIST = '/api/shopping/lists/list-1';
const OUTBOX = 'hogar:v1:outbox';

describe('shopping without a connection', () => {
  const list = { id: 'list-1', name: 'Compra', version: 1, status: 'active' } as ShoppingList;
  const milk = {
    id: 'milk',
    list_id: 'list-1',
    name: 'Leche',
    product_key: 'leche',
    quantity: 2,
    unit: null,
    price_minor: null,
    note: null,
    position: 0,
    checked: 0
  } as ShoppingListItem;
  let http: HttpTestingController;
  let service: ShoppingService;
  let toast: jasmine.SpyObj<ToastService>;
  let home: ReturnType<typeof signal<string | null>>;
  let revision: ReturnType<typeof signal<number>>;
  let loadMemberships: jasmine.Spy;

  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const signIn = (id: string) =>
    localStorage.setItem(STORAGE_KEYS.currentUser, JSON.stringify({ id }));
  const stored = () => JSON.parse(localStorage.getItem(OUTBOX) ?? '[]');
  const unreachable = () => new ProgressEvent('error');

  function open(): void {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([offlineReadInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { getToken: () => 'token' } },
        {
          provide: HouseholdService,
          useValue: { activeHouseholdId: home, contextRevision: revision, loadMemberships }
        },
        { provide: ToastService, useValue: toast }
      ]
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(ShoppingService);
  }

  async function load(items: ShoppingListItem[]): Promise<void> {
    service.loadList('list-1');
    http.expectOne(LIST).flush({ data: { ...list, items } });
    http.match(`${LIST}/estimate`).forEach((request) => request.flush({ data: null }));
    await settle();
  }

  async function goOffline(): Promise<void> {
    service.toggleItem('list-1', milk);
    http.expectOne(`${LIST}/items/milk`).error(unreachable());
    await settle();
  }

  beforeEach(async () => {
    localStorage.removeItem(OUTBOX);
    forgetOfflineReads();
    signIn('ana');
    home = signal<string | null>('home');
    revision = signal(0);
    loadMemberships = jasmine.createSpy().and.returnValue(NEVER);
    toast = jasmine.createSpyObj<ToastService>('ToastService', ['warning', 'error']);
    open();
    await load([milk]);
  });

  afterEach(() => {
    localStorage.removeItem(OUTBOX);
    localStorage.removeItem(STORAGE_KEYS.currentUser);
    forgetOfflineReads();
  });

  it('opens the list again with every change after closing the app without a connection', async () => {
    await goOffline();
    service.bumpItem('list-1', milk);
    service.updateItem('list-1', milk, { priceMinor: 150 });
    service.updateItem('list-1', milk, { note: 'Sin lactosa' });
    service.addItem('list-1', { name: 'Pan' });
    const bread = service.items()[1];
    service.toggleItem('list-1', bread);
    expect(service.unsent()).toBe(4);
    expect(service.offline()).toBeTrue();

    open();
    await settle();
    http.match(() => true).forEach((request) => request.error(unreachable()));
    await settle();
    service.loadList('list-1');
    http.expectOne(LIST).error(unreachable());
    expect(service.items()).toEqual([
      jasmine.objectContaining({
        id: 'milk',
        checked: 1,
        quantity: 3,
        price_minor: 150,
        note: 'Sin lactosa'
      }),
      jasmine.objectContaining({ id: bread.id, name: 'Pan', checked: 1 })
    ]);
  });

  it('sends each change once, in order, and points later ones at the line that absorbed it', async () => {
    await goOffline();
    service.bumpItem('list-1', milk);
    service.bumpItem('list-1', milk);
    service.addItem('list-1', { name: 'Pan' });
    const bread = service.items()[1];
    service.toggleItem('list-1', bread);

    window.dispatchEvent(new Event('online'));
    const first = http.expectOne(`${LIST}/items/milk`);
    expect(first.request.headers.get('x-assistant-action-id')).toBe(stored()[0].id);
    expect(first.request.headers.get('x-assistant-household-id')).toBe('home');
    first.flush({ data: { ...milk, checked: 1 } });
    await settle();
    expect(service.items()[0].quantity).toBe(4);

    const bump = http.expectOne(`${LIST}/items/milk`);
    expect(bump.request.body).toEqual({ quantityDelta: 2 });
    bump.flush({ data: { ...milk, checked: 1, quantity: 5 } });
    await settle();
    http.expectOne(`${LIST}/items`).flush({ data: { ...bread, id: 'other-bread', quantity: 2 } });
    await settle();
    const tick = http.expectOne(`${LIST}/items/other-bread`);
    tick.flush({ data: { ...bread, id: 'other-bread', quantity: 2, checked: 1 } });
    await settle();

    expect(service.items().map(({ id, quantity, checked }) => [id, quantity, checked])).toEqual([
      ['milk', 5, 1],
      ['other-bread', 2, 1]
    ]);
    expect(service.offline()).toBeFalse();
    expect(localStorage.getItem(OUTBOX)).toBeNull();

    service.toggleItem('list-1', { ...bread, checked: 1 });
    http.expectOne(`${LIST}/items/other-bread`);
  });

  it('keeps the last of a typed quantity and the units added around it', async () => {
    await goOffline();
    service.bumpItem('list-1', milk);
    service.updateItem('list-1', milk, { quantity: 10 });
    service.bumpItem('list-1', milk);
    expect(service.items()[0].quantity).toBe(11);
    expect(stored().at(-1).body).toEqual({ quantity: 11 });
  });

  it('undoes a removal that never left, and restores one that may have arrived', async () => {
    await goOffline();
    service.removeItem('list-1', milk);
    expect(service.items()).toEqual([]);
    service.restoreItem('list-1', 'milk');
    expect(service.items()).toEqual([milk]);
    expect(stored().map((change: { kind: string }) => change.kind)).toEqual(['patch']);

    service.removeItem('list-1', milk);
    window.dispatchEvent(new Event('online'));
    http.expectOne(`${LIST}/items/milk`).flush({ data: milk });
    await settle();
    http.expectOne({ method: 'DELETE', url: `${LIST}/items/milk` }).error(unreachable());
    await settle();
    service.restoreItem('list-1', 'milk');
    expect(service.items()).toHaveSize(1);
    expect(stored().map((change: { kind: string }) => change.kind)).toEqual(['remove', 'restore']);
  });

  it('treats a line that is already gone as removed', async () => {
    service.removeItem('list-1', milk);
    http
      .expectOne(`${LIST}/items/milk`)
      .flush({ message: 'Item not found' }, { status: 404, statusText: 'Not Found' });
    await settle();
    expect(service.unsent()).toBe(0);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('drops a rejected line with everything that depended on it and sends the rest', async () => {
    await goOffline();
    service.addItem('list-1', { name: 'Pan' });
    service.toggleItem('list-1', service.items()[1]);
    service.addItem('list-1', { name: 'Arroz' });

    window.dispatchEvent(new Event('online'));
    http.expectOne(`${LIST}/items/milk`).flush({ data: { ...milk, checked: 1 } });
    await settle();
    http
      .expectOne(`${LIST}/items`)
      .flush({ message: 'invalid' }, { status: 422, statusText: 'Invalid' });
    await settle();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(http.expectOne(`${LIST}/items`).request.body.name).toBe('Arroz');
    expect(service.unsent()).toBe(1);
  });

  it('keeps a change while the server is busy or the session has to be renewed', async () => {
    for (const status of [401, 429, 503]) {
      service.toggleItem('list-1', milk);
      window.dispatchEvent(new Event('online'));
      http.expectOne(`${LIST}/items/milk`).flush(null, { status, statusText: 'Later' });
      await settle();
      expect(service.unsent()).withContext(String(status)).toBe(1);
      expect(service.offline()).withContext(String(status)).toBeFalse();
      localStorage.removeItem(OUTBOX);
    }
  });

  it('waits for its own home and never leaves from another account', async () => {
    loadMemberships.and.returnValue(of([]));
    service.toggleItem('list-1', milk);
    http
      .expectOne(`${LIST}/items/milk`)
      .flush(
        { code: 'ASSISTANT_HOUSEHOLD_CONTEXT_CHANGED' },
        { status: 409, statusText: 'Conflict' }
      );
    await settle();
    expect(loadMemberships).toHaveBeenCalledOnceWith(true);
    expect(service.unsent()).toBe(1);

    signIn('luis');
    revision.set(1);
    await settle();
    expect(service.unsent()).toBe(0);
    window.dispatchEvent(new Event('online'));
    http.expectNone(`${LIST}/items/milk`);
    expect(stored()).toHaveSize(1);
  });

  it('warns when the device has no room left, and still sends the change', async () => {
    const write = spyOn(Storage.prototype, 'setItem').and.throwError('full');
    service.toggleItem('list-1', milk);
    expect(toast.warning).toHaveBeenCalledTimes(1);
    write.and.callThrough();
    http.expectOne(`${LIST}/items/milk`).flush({ data: { ...milk, checked: 1 } });
    await settle();
    expect(service.unsent()).toBe(0);
  });

  it('shares the queue between tabs and ignores a damaged one', () => {
    const outbox = TestBed.inject(OutboxService);
    const change = { id: '1', userId: 'ana', householdId: 'home', target: 'milk' };
    localStorage.setItem(OUTBOX, JSON.stringify([change]));
    window.dispatchEvent(new StorageEvent('storage', { key: OUTBOX }));
    expect(outbox.unsent()).toBe(1);
    localStorage.setItem(OUTBOX, '{broken');
    window.dispatchEvent(new StorageEvent('storage', { key: OUTBOX }));
    expect(outbox.unsent()).toBe(0);
  });

  it('forgets the saved answers on sign out and keeps what was not sent', async () => {
    await goOffline();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()]
    });
    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    TestBed.inject(AuthService).logout();
    expect(Object.keys(localStorage).filter((key) => key.includes(':offline:'))).toEqual([]);
    expect(stored()).toHaveSize(1);
  });

  it('only gives back saved answers to the same person, in the same home and while unreachable', () => {
    const client = TestBed.inject(HttpClient);
    const read = (answer: (request: ReturnType<typeof http.expectOne>) => void) => {
      let result: unknown = 'failed';
      client.get(LIST).subscribe({ next: (body) => (result = body), error: () => undefined });
      answer(http.expectOne(LIST));
      return result;
    };
    const lost = (request: ReturnType<typeof http.expectOne>) => request.error(unreachable());

    expect(read(lost)).toEqual({ data: { ...list, items: [milk] } });
    expect(read((request) => request.flush(null, { status: 404, statusText: 'Gone' }))).toBe(
      'failed'
    );
    home.set('other-home');
    expect(read(lost)).toBe('failed');
    home.set('home');
    signIn('luis');
    expect(read(lost)).toBe('failed');
    signIn('ana');
    forgetOfflineReads();
    expect(read(lost)).toBe('failed');
  });
});
