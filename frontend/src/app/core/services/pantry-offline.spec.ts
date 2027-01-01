import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NEVER } from 'rxjs';
import type { Ingredient } from '../../shared/models/pantry.model';
import { offlineReadInterceptor } from '../interceptors/offline-read.interceptor';
import { HouseholdService } from './household.service';
import { OutboxService } from './outbox.service';
import { PantryService } from './pantry.service';
import { STORAGE_KEYS, forgetOfflineReads } from './storage.service';
import { ToastService } from './toast.service';

const URL = '/api/pantry/ingredients';
const PAGE = `${URL}?pageSize=100&page=1`;
const OUTBOX = 'hogar:v1:outbox';

describe('inventory without a connection', () => {
  const flour = { id: 'flour', name: 'Harina', quantity: 1, unit: 'kg', category: 'grains' };
  let http: HttpTestingController;
  let service: PantryService;
  let toast: jasmine.SpyObj<ToastService>;

  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const unreachable = () => new ProgressEvent('error');
  const shown = () => service.ingredients().map(({ name, quantity }) => [name, quantity]);
  const row = (name: string): Ingredient =>
    service.ingredients().find((item) => item.name === name)!;
  const change = (method: string) => http.expectOne((request) => request.method === method);
  async function refreshed(...rows: object[]): Promise<void> {
    http.match(`${URL}/stats`).forEach((request) => request.flush({ data: {} }));
    http.expectOne(PAGE).flush({ data: { ingredients: rows, total: rows.length } });
    await settle();
  }

  function open(): void {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([offlineReadInterceptor])),
        provideHttpClientTesting(),
        {
          provide: HouseholdService,
          useValue: {
            activeHouseholdId: signal('home'),
            contextRevision: signal(0),
            switchingHousehold: signal(false),
            loadMemberships: () => NEVER
          }
        },
        { provide: ToastService, useValue: toast }
      ]
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(PantryService);
  }

  async function load(rows: object[]): Promise<void> {
    const loading = service.cargarInventarioCompleto();
    http.expectOne(PAGE).flush({ data: { ingredients: rows, total: rows.length } });
    await loading;
  }

  async function goOffline(): Promise<void> {
    service.changeStock(row('Harina'), 1);
    change('PATCH').error(unreachable());
    await settle();
  }

  async function reconnect(): Promise<void> {
    window.dispatchEvent(new Event('online'));
    await settle();
  }

  beforeEach(async () => {
    localStorage.removeItem(OUTBOX);
    forgetOfflineReads();
    localStorage.setItem(STORAGE_KEYS.currentUser, JSON.stringify({ id: 'ana' }));
    toast = jasmine.createSpyObj<ToastService>('ToastService', ['warning', 'error']);
    open();
    await load([flour]);
  });

  afterEach(() => {
    localStorage.removeItem(OUTBOX);
    localStorage.removeItem(STORAGE_KEYS.currentUser);
    forgetOfflineReads();
  });

  it('shows a change at once, sends the difference and keeps what the server answers', async () => {
    const synced = jasmine.createSpy('synced');
    service.synced.subscribe(synced);
    service.changeStock(row('Harina'), 1);
    expect(shown()).toEqual([['Harina', 2]]);
    const request = change('PATCH');
    expect(request.request.body).toEqual({ quantityDelta: 1, deltaUnit: 'kg' });
    request.flush({ data: { ...flour, quantity: 4, expiration_date: '2027-02-01' } });
    await settle();
    expect(shown()).toEqual([['Harina', 4]]);
    expect(row('Harina').expirationDate as unknown).toBe('2027-02-01');
    expect(synced).toHaveBeenCalledTimes(1);
    await refreshed({ ...flour, quantity: 5 });
    expect(shown()).toEqual([['Harina', 5]]);

    open();
    const loading = service.cargarInventarioCompleto();
    http.expectOne(PAGE).error(unreachable());
    await loading;
    expect(shown()).toEqual([['Harina', 5]]);
  });

  it('ignores an inventory asked for before the last change', async () => {
    const loading = service.cargarInventarioCompleto();
    const old = http.expectOne(PAGE);
    service.changeStock(row('Harina'), 1);
    change('PATCH').flush({ data: { ...flour, quantity: 2 } });
    await settle();
    old.flush({ data: { ingredients: [flour], total: 1 } });
    await loading;
    expect(shown()).toEqual([['Harina', 2]]);
    await refreshed({ ...flour, quantity: 2 });
  });

  it('opens the saved inventory with the unsent changes after closing the app', async () => {
    await goOffline();
    service.updateIngredient(row('Harina'), { notes: 'Integral', unit: undefined });
    open();
    const loading = service.cargarInventarioCompleto();
    http.expectOne(PAGE).error(unreachable());
    await loading;
    expect(shown()).toEqual([['Harina', 2]]);
    expect(row('Harina').notes).toBe('Integral');
    expect(TestBed.inject(OutboxService).status()).toContain('2');
  });

  it('corrects an addition that never left the device instead of sending two changes', async () => {
    await goOffline();
    service.createIngredient({ name: 'Arroz', category: 'grains', quantity: 1, unit: 'kg' });
    service.changeStock(row('Arroz'), 2);
    service.updateIngredient(row('Arroz'), { name: 'Arroz largo', expirationDate: null });
    expect(shown()).toEqual([
      ['Arroz largo', 3],
      ['Harina', 2]
    ]);
    service.createIngredient({ name: 'Sal', category: 'other', quantity: 1, unit: 'kg' });
    service.deleteIngredient(row('Sal'));

    await reconnect();
    change('PATCH').flush({ data: { ...flour, quantity: 2 } });
    await settle();
    const added = change('POST');
    expect(added.request.body).toEqual(
      jasmine.objectContaining({ name: 'Arroz largo', quantity: 3 })
    );
    added.flush({ data: { ...flour, id: 'rice', name: 'Arroz largo', quantity: 3 } });
    await settle();
    expect(row('Arroz largo').id).toBe('rice');
    expect(TestBed.inject(OutboxService).unsent()).toBe(0);
  });

  it('only takes back what it added when the addition may already be in the server', async () => {
    service.createIngredient({ name: 'Harina', category: 'grains', quantity: 2, unit: 'kg' });
    change('POST').error(unreachable());
    await settle();
    service.deleteIngredient(service.ingredients()[0]);
    await reconnect();
    change('POST').flush({ data: { ...flour, quantity: 3 } });
    await settle();
    const undo = change('PATCH');
    expect(undo.request.url).toBe(`${URL}/flour`);
    expect(undo.request.body).toEqual({ quantityDelta: -2, deltaUnit: 'kg' });
    undo.flush({ data: flour });
    await settle();
    expect(shown()).toEqual([['Harina', 1]]);
  });

  it('removes a row for good and never shows less than zero', async () => {
    await goOffline();
    service.changeStock(row('Harina'), -9);
    expect(shown()).toEqual([['Harina', 0]]);
    service.deleteIngredient(row('Harina'));
    expect(shown()).toEqual([]);
    await reconnect();
    change('PATCH').flush({ data: flour });
    await settle();
    change('PATCH').flush({ data: { ...flour, quantity: 0 } });
    await settle();
    change('DELETE').flush({ success: true });
    await settle();
    expect(shown()).toEqual([]);
  });

  it('warns and goes back to what the server has when it refuses a change', async () => {
    service.changeStock(row('Harina'), 1);
    change('PATCH').flush({}, { status: 400, statusText: 'Bad Request' });
    await settle();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(shown()).toEqual([['Harina', 1]]);
    await refreshed();
    expect(shown()).toEqual([]);
  });
});
