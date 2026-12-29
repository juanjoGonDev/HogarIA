import { Directive, ElementRef, EventEmitter, Output, inject } from '@angular/core';

const SWIPE_PAGE_PX = 60;

export function swipePageDirection(deltaX: number, deltaY: number): 1 | -1 | null {
  if (Math.abs(deltaX) < SWIPE_PAGE_PX || Math.abs(deltaX) < Math.abs(deltaY) * 2) return null;
  return deltaX < 0 ? 1 : -1;
}

@Directive({
  selector: '[appSwipePage]',
  standalone: true,
  host: {
    '(touchstart)': 'onTouchStart($event)',
    '(touchend)': 'onTouchEnd($event)',
    '(touchcancel)': 'start = null'
  }
})
export class SwipePageDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  @Output('appSwipePage') readonly paged = new EventEmitter<1 | -1>();

  protected start: { x: number; y: number; canScroll: Record<1 | -1, boolean> } | null = null;

  protected onTouchStart(event: TouchEvent): void {
    if (event.touches.length !== 1) {
      this.start = null;
      return;
    }
    const { clientX: x, clientY: y } = event.touches[0];
    this.start = { x, y, canScroll: this.scrollRoom(event.target as Element) };
  }

  protected onTouchEnd(event: TouchEvent): void {
    const start = this.start;
    this.start = null;
    const touch = event.changedTouches[0];
    if (!start || !touch) return;
    const direction = swipePageDirection(touch.clientX - start.x, touch.clientY - start.y);
    if (direction && !start.canScroll[direction]) this.paged.emit(direction);
  }

  private scrollRoom(target: Element): Record<1 | -1, boolean> {
    const room = { 1: false, [-1]: false } as Record<1 | -1, boolean>;
    for (let node: Element | null = target; node; node = node.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(node).overflowX)) {
        if (node.scrollLeft > 1) room[-1] = true;
        if (node.scrollLeft + node.clientWidth < node.scrollWidth - 1) room[1] = true;
      }
      if (node === this.host.nativeElement) break;
    }
    return room;
  }
}
