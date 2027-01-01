import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ShoppingList, ShoppingListItem } from '../../shared/models/shopping.model';
import { errorInterceptor } from '../interceptors/error.interceptor';
import { AuthService } from './auth.service';
import { HouseholdService } from './household.service';
import { ShoppingService } from './shopping.service';
import { ToastService } from './toast.service';

describe('ShoppingService behind the error interceptor', () => {
  const listUrl = '/api/shopping/lists/list-1';
  const itemUrl = `${listUrl}/items/item-1`;
  const list = { id: 'list-1', name: 'Compra', version: 1, status: 'active' } as ShoppingList;
  const item = { id: 'item-1', list_id: 'list-1', name: 'Leche', checked: 0 } as ShoppingListItem;
  let service: ShoppingService;
  let http: HttpTestingController;
  let toast: jasmine.SpyObj<ToastService>;

  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  beforeEach(() => {
    localStorage.removeItem('hogar:v1:outbox');
    toast = jasmine.createSpyObj<ToastService>('ToastService', ['warning', 'error']);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { getToken: () => 'token' } },
        {
          provide: HouseholdService,
          useValue: {
            activeHouseholdId: signal(null),
            contextRevision: signal(0),
            switchingHousehold: signal(false)
          }
        },
        { provide: ToastService, useValue: toast }
      ]
    });
    service = TestBed.inject(ShoppingService);
    http = TestBed.inject(HttpTestingController);
    service.list.set(list);
    service.items.set([item]);
  });

  afterEach(() => http.verify());

  async function expectReload(): Promise<void> {
    http.expectOne(listUrl).flush({ data: { ...list, items: [item] } });
    http.expectOne(`${listUrl}/estimate`).flush({ data: null });
    await settle();
    expect(service.items()[0].checked).toBe(0);
  }

  it('keeps a change made offline and sends it when the connection returns', async () => {
    service.toggleItem('list-1', item);
    http.expectOne(itemUrl).error(new ProgressEvent('error'));
    await settle();
    expect(service.items()[0].checked).toBe(1);

    window.dispatchEvent(new Event('online'));
    const retry = http.expectOne(itemUrl);
    expect(retry.request.body).toEqual({ checked: true });
    retry.flush({ data: { ...item, checked: 1 } });
    await settle();
    expect(service.items()[0].checked).toBe(1);
  });

  it('reloads the list after a conflict without showing the raw code', async () => {
    service.toggleItem('list-1', item);
    http
      .expectOne(itemUrl)
      .flush({ message: 'LIST_VERSION_CONFLICT' }, { status: 409, statusText: 'Conflict' });
    await settle();
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
    await expectReload();
  });

  it('restores the real list when the server rejects a change', async () => {
    service.toggleItem('list-1', item);
    http.expectOne(itemUrl).flush({ message: 'invalid' }, { status: 422, statusText: 'Invalid' });
    await settle();
    await expectReload();
  });

  it('shows a price again when it could not be deleted', async () => {
    const price = { id: 'price-1' } as never;
    service.prices.set([price]);
    const deletion = service.deletePrice('price-1');
    http
      .expectOne('/api/shopping/prices/price-1')
      .flush({ message: 'missing' }, { status: 404, statusText: 'Not Found' });
    expect(await deletion).toBeNull();
    http.expectOne('/api/shopping/prices').flush({ data: [price] });
    await settle();
    expect(service.prices()).toHaveSize(1);
  });
});
