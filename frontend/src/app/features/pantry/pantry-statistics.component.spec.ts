import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { HouseholdService } from '../../core/services/household.service';
import { PantryService } from '../../core/services/pantry.service';
import type { SpendingStatistics } from '../../shared/models/pantry.model';
import { formatMoney } from '../../shared/models/shopping.model';
import { PantryStatisticsComponent } from './pantry-statistics.component';

const DATA: SpendingStatistics = {
  months: [
    { month: '2026-08', totalMinor: 0, receipts: 0 },
    { month: '2026-09', totalMinor: 3000, receipts: 2 },
    { month: '2026-10', totalMinor: 1000, receipts: 1 }
  ],
  byStore: [{ key: 'Consum', totalMinor: 4000, count: 3 }],
  byCategory: Array.from({ length: 8 }, (_, index) => ({
    key: `c${index}`,
    totalMinor: 800 - index * 100,
    count: 1
  })),
  products: [{ key: 'Pan', totalMinor: 500, count: 1 }]
};

describe('PantryStatisticsComponent', () => {
  let fixture: ComponentFixture<PantryStatisticsComponent>;
  const pantry = {
    stats: signal({
      expiringSoon: 1,
      expired: 2,
      byCategory: { dairy: 3 },
      byLocation: { fridge: 2, null: 1 }
    }),
    categories: signal([{ key: 'c0', name: 'Despensa de la abuela' }]),
    loadCategories: jasmine.createSpy('loadCategories'),
    loadStats: jasmine.createSpy('loadStats'),
    spendingStatistics: jasmine.createSpy('spendingStatistics')
  };
  const query = (selector: string) =>
    Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll(selector));

  function create(): PantryStatisticsComponent {
    fixture = TestBed.createComponent(PantryStatisticsComponent);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  beforeEach(() => {
    pantry.spendingStatistics.calls.reset();
    pantry.spendingStatistics.and.returnValue(of(DATA));
    TestBed.configureTestingModule({
      imports: [PantryStatisticsComponent],
      providers: [
        provideRouter([]),
        { provide: PantryService, useValue: pantry },
        {
          provide: HouseholdService,
          useValue: { contextRevision: signal(0), switchingHousehold: signal(false) }
        }
      ]
    });
  });

  it('averages only the months with purchases and folds the long tail without losing money', () => {
    const component = create();
    expect(component.figures().map(({ value }) => value)).toEqual([
      formatMoney(1000),
      formatMoney(2000),
      '3',
      formatMoney(1333)
    ]);
    const bars = component.byCategory();
    expect(bars.length).toBe(6);
    expect(bars[0].label).toBe('Despensa de la abuela');
    expect(bars.reduce((sum, bar) => sum + bar.value, 0)).toBe(3600);
  });

  it('reads the month that is focused or tapped and asks again for another period', () => {
    const component = create();
    expect(component.current().month).toBe('2026-10');
    query('.stats__column')[1].dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();
    expect(query('[data-test="statistics-month"]')[0].textContent).toContain(formatMoney(3000));

    component.choosePeriod(12);
    expect(pantry.spendingStatistics).toHaveBeenCalledWith(12);
  });

  it('offers a retry after a failure and explains an empty period', () => {
    pantry.spendingStatistics.and.returnValue(throwError(() => new Error('offline')));
    const component = create();
    expect(query('app-load-error').length).toBe(1);

    pantry.spendingStatistics.and.returnValue(
      of({ months: [DATA.months[0]], byStore: [], byCategory: [], products: [] })
    );
    component.load();
    fixture.detectChanges();
    expect(query('[data-test="statistics-empty"]').length).toBe(1);
  });

  it('counts what is at home, items without a place included', () => {
    const component = create();
    component.section.set('stock');
    fixture.detectChanges();
    expect(component.stockTotal()).toBe(3);
    expect(query('.stats__card').length).toBe(5);
  });
});
