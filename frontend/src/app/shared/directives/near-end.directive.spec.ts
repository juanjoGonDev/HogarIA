import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NearEndDirective } from './near-end.directive';

@Component({
  standalone: true,
  imports: [NearEndDirective],
  template: `<div [appNearEnd]="rows()" (nearEnd)="asked = asked + 1"></div>`
})
class HostComponent {
  readonly rows = signal(50);
  asked = 0;
}

describe('NearEndDirective', () => {
  const original = window.IntersectionObserver;
  let observers: { see: (near: boolean) => void; margin?: string; active: boolean }[];
  let fixture: ComponentFixture<HostComponent>;

  beforeEach(() => {
    observers = [];
    window.IntersectionObserver = class {
      private readonly entry;
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        this.entry = {
          see: (near: boolean) =>
            callback([{ isIntersecting: near } as IntersectionObserverEntry], this as never),
          margin: options?.rootMargin,
          active: false
        };
        observers.push(this.entry);
      }
      observe() {
        this.entry.active = true;
      }
      disconnect() {
        this.entry.active = false;
      }
    } as never;
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    window.IntersectionObserver = original;
  });

  it('asks one screen before the end and looks again only when there are new rows', () => {
    expect(observers[0].margin).toBe('0px 0px 100% 0px');
    observers[0].see(false);
    expect(fixture.componentInstance.asked).toBe(0);
    observers[0].see(true);
    expect(fixture.componentInstance.asked).toBe(1);

    fixture.detectChanges();
    expect(observers.length).toBe(1);

    fixture.componentInstance.rows.set(100);
    fixture.detectChanges();
    expect(observers.map(({ active }) => active)).toEqual([false, true]);

    fixture.destroy();
    expect(observers[1].active).toBeFalse();
  });
});
