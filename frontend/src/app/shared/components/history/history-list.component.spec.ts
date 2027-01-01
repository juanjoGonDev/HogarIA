import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { PagedHistory } from '../../../core/utils/paged-history';
import { HistoryListComponent } from './history-list.component';

@Component({
  standalone: true,
  imports: [HistoryListComponent],
  template: `
    <app-history-list
      [history]="history"
      [fields]="fields"
      searchHint="Search"
      retentionHint="Kept"
      emptyText="Empty"
    >
      <ng-template let-item>{{ item.id }}</ng-template>
    </app-history-list>
  `
})
class HostComponent {
  readonly fields = [
    { id: 'kind', label: 'Kind', options: [{ value: 'plan', label: 'Plan' }] },
    { id: 'state', label: 'State', options: [{ value: 'done', label: 'Done' }] }
  ];
  readonly history = new PagedHistory<{ id: string }>(null as never, '', '');
}

describe('HistoryListComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  const toggle = () =>
    fixture.nativeElement.querySelector(
      '[data-test="history-filters-toggle"] button, button[data-test="history-filters-toggle"]'
    ) as HTMLButtonElement;
  const panel = () => fixture.nativeElement.querySelector('.history__filters') as HTMLElement;

  beforeEach(() => {
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
  });

  it('keeps the filters folded until they are asked for', () => {
    expect(panel().hidden).toBeTrue();
    toggle().click();
    fixture.detectChanges();
    expect(panel().hidden).toBeFalse();
  });

  it('tells how many filters are set without counting the search', () => {
    const list = fixture.debugElement.query(By.directive(HistoryListComponent)).componentInstance;
    expect(list.active()).toBe(0);
    fixture.componentInstance.history.filters.set({ q: 'milk', kind: 'plan', state: 'done' });
    fixture.detectChanges();
    expect(list.active()).toBe(2);
    expect(toggle().textContent).toContain('history.filtros_n');
  });
});
