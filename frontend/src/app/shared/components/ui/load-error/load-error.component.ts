import { Component, EventEmitter, Input, Output } from '@angular/core';
import { TranslatePipe } from '../../../../core/pipes/translate.pipe';
import { ButtonComponent } from '../button/button.component';

@Component({
  selector: 'app-load-error',
  standalone: true,
  imports: [ButtonComponent, TranslatePipe],
  template: `
    <section class="load-error" role="alert">
      <p class="load-error__message">{{ message }}</p>
      <app-button
        variant="primary"
        type="button"
        [touchTarget]="true"
        (onClick)="retry.emit()"
        data-test="load-retry"
      >
        {{ 'common.retry' | t }}
      </app-button>
    </section>
  `,
  styles: [
    `
      .load-error {
        display: grid;
        justify-items: start;
        gap: var(--space-3);
      }

      .load-error__message {
        margin: 0;
        padding: var(--space-2) var(--space-3);
        border-radius: var(--radius-md);
        background: var(--error-subtle);
        color: var(--color-error-700);
        font-size: var(--text-sm);
      }
    `
  ]
})
export class LoadErrorComponent {
  @Input({ required: true }) message = '';
  @Output() retry = new EventEmitter<void>();
}
