import { ComponentFixture, TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/services/i18n.service';
import { ProductCatalogService } from '../../core/services/product-catalog.service';
import { ToastService } from '../../core/services/toast.service';
import { isCompleteLink, type ProductOffer } from '../models/product-catalog.model';
import { ProductLinkFormComponent } from './product-link-form.component';
import { ProductOffersComponent } from './product-offers.component';

const pack: ProductOffer = {
  store: 'Alcampo',
  name: 'Font 6x1.5',
  format: { id: 'f', brand: 'Font', packCount: 6, contentAmount: 1500, contentUnit: 'ml' },
  observedAt: '2026-10-01',
  paidMinor: 270,
  soldBy: 'unit',
  comparable: { minor: 30, unit: 'l' }
};
const unknown: ProductOffer = {
  ...pack,
  store: null,
  name: 'AGUA',
  format: null,
  paidMinor: 5,
  comparable: null
};

describe('ProductOffersComponent', () => {
  let fixture: ComponentFixture<ProductOffersComponent>;
  let catalog: any;
  let toast: jasmine.SpyObj<ToastService>;

  beforeEach(async () => {
    const comparison = {
      product: { id: 'p', name: 'Agua mineral' },
      offers: [pack, unknown],
      cheapest: pack
    };
    catalog = {
      compare: jasmine.createSpy().and.resolveTo(comparison),
      products: async () => [],
      link: jasmine.createSpy().and.resolveTo(comparison),
      unlink: jasmine.createSpy().and.resolveTo(true)
    };
    toast = jasmine.createSpyObj('ToastService', ['success', 'error']);
    await TestBed.configureTestingModule({
      imports: [ProductOffersComponent],
      providers: [
        { provide: ProductCatalogService, useValue: catalog },
        { provide: ToastService, useValue: toast }
      ]
    }).compileComponents();
    await TestBed.inject(I18nService).loadTranslations('productCatalog');
    fixture = TestBed.createComponent(ProductOffersComponent);
    fixture.componentRef.setInput('name', 'Agua');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('shows the comparable price, what is paid and which one is cheapest', () => {
    const rows = [...fixture.nativeElement.querySelectorAll('[data-test="product-offer"]')].map(
      (row: any) => row.textContent
    );
    expect(rows[0]).toContain('0,30 €/l');
    expect(rows[0]).toContain('2,70 €');
    expect(rows[0]).toContain('Font · 6 × 1,5 l');
    expect(rows[0]).toContain('Más barato');
    expect(rows[1]).toContain('Falta el tamaño');
    expect(rows[1]).not.toContain('Más barato');
  });

  it('edits in the unit printed on the package, saves and reloads', async () => {
    const component = fixture.componentInstance;
    component.edit(pack);
    expect(component.draft()).toEqual(
      jasmine.objectContaining({ contentAmount: 1.5, contentUnit: 'l', product: 'Agua mineral' })
    );
    await component.save(component.draft()!);
    expect(component.draft()).toBeNull();
    expect(catalog.compare).toHaveBeenCalledTimes(2);
  });

  it('separates a name, and keeps the dialog open when saving fails', async () => {
    const component = fixture.componentInstance;
    component.edit(pack);
    await component.separate(component.draft()!);
    expect(catalog.unlink).toHaveBeenCalledOnceWith('Font 6x1.5', 'Alcampo');
    catalog.link.and.resolveTo(null);
    component.edit(unknown);
    await component.save(component.draft()!);
    expect(component.draft()).not.toBeNull();
    expect(toast.error).toHaveBeenCalled();
  });
});

describe('ProductLinkFormComponent', () => {
  it('reads empty and written numbers, and needs a size with its unit', async () => {
    await TestBed.configureTestingModule({
      imports: [ProductLinkFormComponent],
      providers: [{ provide: ProductCatalogService, useValue: { products: async () => [] } }]
    }).compileComponents();
    const fixture = TestBed.createComponent(ProductLinkFormComponent);
    const link = {
      name: 'AGUA',
      store: null,
      product: 'Agua',
      brand: null,
      packCount: 1,
      contentAmount: null,
      contentUnit: null
    };
    fixture.componentRef.setInput('value', link);
    const seen: any[] = [];
    fixture.componentInstance.valueChange.subscribe((value) => seen.push(value));
    fixture.detectChanges();
    const form = fixture.componentInstance;
    form.changeContent(form.numberOf('1.5'));
    expect(isCompleteLink(link)).toBeTrue();
    expect(isCompleteLink(seen[0])).toBeFalse();
    expect(isCompleteLink({ ...seen[0], contentUnit: form.unitOf('l') })).toBeTrue();
    form.changeContent(form.numberOf(''));
    expect(seen[1]).toEqual(link);
    expect(form.unitOf('nope')).toBeNull();
  });
});
