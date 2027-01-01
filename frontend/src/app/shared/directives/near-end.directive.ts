import { Directive, ElementRef, effect, inject, input, output } from '@angular/core';

/** Goes on what closes a list and says when it is less than one screen away. */
@Directive({ selector: '[appNearEnd]', standalone: true })
export class NearEndDirective {
  /** Rows shown. Only new rows ask again, so a failed page is not requested in a loop. */
  readonly appNearEnd = input.required<number>();
  readonly nearEnd = output<void>();
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    effect((onCleanup) => {
      this.appNearEnd();
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some(({ isIntersecting }) => isIntersecting)) this.nearEnd.emit();
        },
        { rootMargin: '0px 0px 100% 0px' }
      );
      observer.observe(this.element);
      onCleanup(() => observer.disconnect());
    });
  }
}
