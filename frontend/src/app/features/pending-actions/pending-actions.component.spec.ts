import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AssistantChangesService } from '../../core/services/assistant-changes.service';
import { HouseholdService } from '../../core/services/household.service';
import { I18nService } from '../../core/services/i18n.service';
import { PendingActionsService } from '../../core/services/pending-actions.service';
import { ProductCatalogService } from '../../core/services/product-catalog.service';
import { ToastService } from '../../core/services/toast.service';
import type { PendingAction } from '../../shared/models/product-catalog.model';
import { PendingActionsComponent } from './pending-actions.component';

const action = (id: string, extra: Partial<PendingAction> = {}): PendingAction => ({
  id,
  kind: 'product_link',
  status: 'pending',
  source: 'receipt',
  createdAt: '2026-10-01 10:00:00',
  resolvedAt: null,
  payload: {
    name: `NOMBRE ${id}`,
    store: 'Consum',
    product: 'Agua mineral',
    brand: null,
    packCount: 6,
    contentAmount: 1.5,
    contentUnit: 'l'
  },
  ...extra
});

describe('PendingActionsComponent', () => {
  let fixture: ComponentFixture<PendingActionsComponent>;
  let component: PendingActionsComponent;
  let service: any;
  let toast: jasmine.SpyObj<ToastService>;

  beforeEach(async () => {
    service = {
      pending: signal(2),
      list: jasmine.createSpy().and.resolveTo({
        actions: [action('a'), action('b')],
        total: 2,
        pending: 2,
        kinds: { product_link: 2 }
      }),
      edit: jasmine
        .createSpy()
        .and.callFake(async (id: string, payload: any) => action(id, { payload })),
      resolve: jasmine.createSpy().and.callFake(async (ids: string[]) => ids.length),
      scanProducts: jasmine.createSpy().and.resolveTo(3)
    };
    toast = jasmine.createSpyObj('ToastService', ['success', 'error', 'info']);
    await TestBed.configureTestingModule({
      imports: [PendingActionsComponent],
      providers: [
        provideRouter([]),
        { provide: PendingActionsService, useValue: service },
        { provide: ProductCatalogService, useValue: { products: async () => ['Agua mineral'] } },
        { provide: ToastService, useValue: toast },
        { provide: AssistantChangesService, useValue: { revision: signal(0) } },
        {
          provide: HouseholdService,
          useValue: { contextRevision: signal(0), switchingHousehold: signal(false) }
        }
      ]
    }).compileComponents();
    await TestBed.inject(I18nService).loadTranslations('productCatalog', 'pantry');
    fixture = TestBed.createComponent(PendingActionsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('lists what each proposal means and resolves several at once', async () => {
    const rows = fixture.nativeElement.querySelectorAll('[data-test="action-row"]');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('Agua mineral');
    expect(rows[0].textContent).toContain('6 × 1,5 l');
    component.selectAll(true);
    await component.resolve(component.selectedIds(), 'review');
    expect(service.resolve).toHaveBeenCalledOnceWith(['a', 'b'], 'review');
    expect(component.selected().size).toBe(0);
  });

  it('saves an edited proposal before accepting it', async () => {
    component.open(component.actions()[0]);
    expect(component.edited()).toBeFalse();
    component.draft.update((link) => ({ ...link!, product: 'Agua' }));
    await component.acceptCurrent();
    expect(service.edit).toHaveBeenCalledOnceWith(
      'a',
      jasmine.objectContaining({ product: 'Agua' })
    );
    expect(service.resolve).toHaveBeenCalledOnceWith(['a'], 'accept');
    expect(component.current()).toBeNull();
  });

  it('does not accept when the edit could not be saved', async () => {
    service.edit.and.resolveTo(null);
    component.open(component.actions()[0]);
    component.draft.update((link) => ({ ...link!, product: 'Agua' }));
    await component.acceptCurrent();
    expect(service.resolve).not.toHaveBeenCalled();
    expect(component.current()).not.toBeNull();
    expect(toast.error).toHaveBeenCalled();
  });

  it('keeps the detail open when resolving fails and says when someone was faster', async () => {
    component.open(component.actions()[0]);
    service.resolve.and.resolveTo(null);
    await component.resolve(['a'], 'accept');
    expect(component.current()).not.toBeNull();
    service.resolve.and.resolveTo(0);
    await component.resolve(['a'], 'accept');
    expect(toast.info).toHaveBeenCalled();
    expect(component.current()).toBeNull();
  });

  it('shows an unknown kind without an accept button', async () => {
    component.open(action('x', { kind: 'later', payload: {} }));
    fixture.detectChanges();
    const detail = fixture.nativeElement.querySelector('[data-test="action-detail"]');
    expect(detail.querySelector('app-product-link-form')).toBeNull();
    expect(detail.querySelectorAll('app-button').length).toBe(1);
  });

  it('loads the next page, the history and the result of a scan', async () => {
    service.list.and.resolveTo({
      actions: [action('c')],
      total: 3,
      pending: 3,
      kinds: { product_link: 3 }
    });
    const calls = service.list.calls.count();
    await Promise.all([component.load(true), component.load(true)]);
    expect(service.list.calls.count()).toBe(calls + 1);
    expect(component.actions().map(({ id }) => id)).toEqual(['a', 'b', 'c']);
    await component.scan();
    expect(toast.success).toHaveBeenCalled();
    component.tab.set('resolved');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(service.list.calls.mostRecent().args[0]).toBe('resolved');
  });

  it('explains what the pantry suggests, filters by type and never accepts an empty size', async () => {
    const expired = action('old', {
      kind: 'expired_item',
      payload: { ingredientId: 'i1', name: 'Yogur', expiredOn: '2026-10-03' }
    });
    const unsorted = action('sort', {
      kind: 'item_category',
      payload: { ingredientId: 'i2', name: 'Pan', category: 'bakery', categoryName: null }
    });
    const size = action('size', { kind: 'product_size' });
    size.payload = { ...size.payload, contentAmount: null, contentUnit: null };
    const kinds = { expired_item: 1, item_category: 1, product_size: 1 };
    service.list.and.resolveTo({
      actions: [expired, unsorted, size],
      total: 3,
      pending: 3,
      kinds
    });
    await component.load();
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Caducó el 3');
    expect(text).toContain('De Otros a Panadería');
    expect(text).toContain('Sin él no se compara «Agua mineral»');

    component.selectAll(true);
    expect(component.acceptableIds()).toEqual(['old', 'sort']);
    component.open(size);
    expect(component.lacksSize(size.kind, component.draft())).toBeTrue();

    fixture.nativeElement.querySelector('[data-test="actions-kind-expired_item"]').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(service.list.calls.mostRecent().args[3]).toBe('expired_item');

    service.list.and.resolveTo({ actions: [], total: 0, pending: 2, kinds: { item_category: 2 } });
    await component.load();
    expect(component.kind()).toBeNull();
  });

  it('offers to retry when the list cannot be loaded', async () => {
    service.list.and.resolveTo(null);
    await component.load();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-load-error')).not.toBeNull();
  });

  it('reviews a planned week on its own screen and never accepts it in bulk', async () => {
    const plan = (id: string, kind: string, extra: Partial<PendingAction> = {}) =>
      action(id, {
        kind,
        source: 'automation',
        payload: { weekStart: '2026-10-19', count: 7 },
        ...extra
      });
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    component.actions.set([
      plan('m', 'household_meals'),
      plan('t', 'household_tasks'),
      action('a')
    ]);
    component.selectAll(true);
    expect(component.acceptableIds()).toEqual(['a']);
    fixture.detectChanges();
    const row = fixture.nativeElement.querySelector('[data-test="action-row"]');
    expect(row.textContent).toContain('Semana del 19 de octubre de 2026');
    expect(row.textContent).toContain('Comidas propuestas por la IA: 7');

    component.open(component.actions()[0]);
    component.open(component.actions()[1]);
    expect(navigate.calls.allArgs().map(([path, extras]) => [path, extras?.queryParams])).toEqual([
      [['/household'], { tab: 'tasks', planning: 'meals', proposal: 'm' }],
      [['/household'], { tab: 'tasks', planning: null, proposal: 't' }]
    ]);
    expect(component.current()).toBeNull();

    component.open(plan('m', 'household_meals', { status: 'reviewed' }));
    expect(component.current()?.id).toBe('m');
    expect(component.sourceOf(component.current()!)).toBe('Planificación automática');
  });
});
