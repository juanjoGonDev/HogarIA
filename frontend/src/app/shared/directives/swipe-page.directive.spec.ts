import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SwipePageDirective, swipePageDirection } from './swipe-page.directive';

@Component({
  standalone: true,
  imports: [SwipePageDirective],
  template: `
    <div (appSwipePage)="pages.push($event)" data-test="host">
      <p>plain</p>
      <div data-test="scroller" style="width: 100px; overflow-x: auto">
        <div style="width: 300px; height: 20px"></div>
      </div>
    </div>
  `
})
class HostComponent {
  pages: number[] = [];
}

describe('SwipePageDirective', () => {
  let fixture: ComponentFixture<HostComponent>;

  beforeEach(() => {
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
  });

  function swipe(selector: string, deltaX: number, deltaY = 0, fingers = 1): void {
    const target = fixture.nativeElement.querySelector(selector) as HTMLElement;
    const touch = (x: number, y: number, identifier = 0) =>
      new Touch({ identifier, target, clientX: x, clientY: y });
    const touches = Array.from({ length: fingers }, (_, id) => touch(200, 100, id));
    target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches }));
    target.dispatchEvent(
      new TouchEvent('touchend', {
        bubbles: true,
        changedTouches: [touch(200 + deltaX, 100 + deltaY)]
      })
    );
  }

  it('ignores short and mostly vertical movements', () => {
    expect(swipePageDirection(-59, 0)).toBeNull();
    expect(swipePageDirection(-80, 60)).toBeNull();
    expect(swipePageDirection(-80, 10)).toBe(1);
    expect(swipePageDirection(80, 10)).toBe(-1);
  });

  it('pages forward and back, but not while pinching', () => {
    swipe('p', -90);
    swipe('p', 90);
    swipe('p', -90, 0, 2);
    expect(fixture.componentInstance.pages).toEqual([1, -1]);
  });

  it('lets inner horizontal scrolling win until it reaches the edge', () => {
    const scroller = fixture.nativeElement.querySelector('[data-test="scroller"]') as HTMLElement;
    swipe('[data-test="scroller"]', -90);
    expect(fixture.componentInstance.pages).toEqual([]);
    scroller.scrollLeft = 200;
    swipe('[data-test="scroller"]', -90);
    expect(fixture.componentInstance.pages).toEqual([1]);
  });
});
