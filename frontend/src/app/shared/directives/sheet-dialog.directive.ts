import {
  AfterViewInit,
  Directive,
  ElementRef,
  HostListener,
  OnDestroy,
  inject,
  output
} from '@angular/core';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Comportamiento de dialogo para una hoja que se monta al abrirse y se destruye al cerrarse. */
@Directive({
  selector: '[appSheetDialog]',
  standalone: true,
  host: { role: 'dialog', 'aria-modal': 'true', tabindex: '-1' }
})
export class SheetDialogDirective implements AfterViewInit, OnDestroy {
  readonly dismissed = output<void>();
  private readonly sheet = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly opener = document.activeElement as HTMLElement | null;

  ngAfterViewInit(): void {
    this.sheet.focus();
  }

  ngOnDestroy(): void {
    if (this.opener?.isConnected) this.opener.focus();
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    // Un app-modal abierto encima (la confirmacion de borrar) manda sobre la hoja.
    if (event.defaultPrevented || document.querySelector('.modal-overlay')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.dismissed.emit();
    } else if (event.key === 'Tab') {
      this.keepFocusInside(event);
    }
  }

  private keepFocusInside(event: KeyboardEvent): void {
    const items = Array.from(this.sheet.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (item) => item.offsetParent !== null
    );
    const active = document.activeElement;
    const inside = this.sheet.contains(active) && active !== this.sheet;
    const edge = event.shiftKey ? items[0] : items[items.length - 1];
    if (items.length && inside && active !== edge) return;
    event.preventDefault();
    (event.shiftKey ? items[items.length - 1] : items[0])?.focus();
  }
}
