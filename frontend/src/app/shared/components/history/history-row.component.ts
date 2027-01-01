import { Component, Input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';
import { BadgeComponent } from '../ui/badge/badge.component';
import { IconComponent } from '../ui/icon/icon.component';
import type { IconName } from '../ui/icon/icon-paths';

export type HistoryRowVariant = 'primary' | 'success' | 'warning' | 'error' | 'neutral';

/** One entry of a history: what it was, its details and how it ended. */
@Component({
  selector: 'app-history-row',
  standalone: true,
  imports: [RouterLink, NgTemplateOutlet, BadgeComponent, IconComponent],
  template: `
    <div class="ticket">
      @if (link) {
        <a class="ticket__main" [routerLink]="link" [state]="linkState">
          <ng-container [ngTemplateOutlet]="content" />
        </a>
      } @else {
        <div class="ticket__main"><ng-container [ngTemplateOutlet]="content" /></div>
      }
      <div class="ticket__lado">
        @if (amount) {
          <span class="ticket__total">{{ amount }}</span>
        }
        <app-badge [variant]="variant">{{ status }}</app-badge>
      </div>
    </div>
    <ng-template #content>
      @if (image) {
        <img class="ticket__icono" alt="" loading="lazy" [src]="image" />
      } @else {
        <span class="ticket__icono"><app-icon [name]="icon" [size]="20" [label]="null" /></span>
      }
      <span class="ticket__datos">
        <span class="ticket__nombre">{{ title }}</span>
        <span class="ticket__meta">
          @for (detail of details; track $index) {
            <span class="ticket__detalle">{{ detail }}</span
            >{{ $last ? '' : ' · ' }}
          }
        </span>
      </span>
    </ng-template>
  `,
  styles: [
    `
      .ticket {
        display: flex;
        align-items: center;
        gap: var(--space-3, 12px);
        padding: var(--space-3, 12px);
        border: 1px solid var(--border-default, #e2e5ea);
        border-radius: var(--radius-lg, 12px);
        background: var(--bg-primary, #fff);
      }

      .ticket__main {
        flex: 1;
        min-width: 0;
        min-height: 44px;
        display: flex;
        align-items: center;
        gap: var(--space-3, 12px);
        text-decoration: none;
        color: inherit;
      }

      .ticket__icono {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 40px;
        height: 40px;
        flex: none;
        object-fit: cover;
        border-radius: var(--radius-md, 10px);
        background: var(--bg-tertiary, #eef0f3);
        color: var(--text-secondary);
      }

      .ticket__datos {
        display: grid;
        gap: 2px;
        min-width: 0;
      }

      .ticket__nombre {
        font-size: var(--text-base, 16px);
        font-weight: var(--font-medium, 500);
        color: var(--text-primary);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .ticket__meta {
        font-size: var(--text-xs, 12px);
        color: var(--text-secondary);
      }

      .ticket__detalle {
        display: inline-block;
      }

      .ticket__lado {
        display: flex;
        align-items: center;
        gap: var(--space-2, 8px);
        flex: none;
      }

      .ticket__total {
        font-size: var(--text-sm, 14px);
        font-weight: var(--font-semibold, 600);
        color: var(--text-primary);
      }

      @media (max-width: 480px) {
        .ticket__lado {
          flex-direction: column;
          align-items: flex-end;
          gap: 4px;
        }
      }
    `
  ]
})
export class HistoryRowComponent {
  @Input({ required: true }) icon!: IconName;
  @Input({ required: true }) title = '';
  @Input({ required: true }) details: string[] = [];
  @Input({ required: true }) status = '';
  @Input() variant: HistoryRowVariant = 'neutral';
  @Input() amount: string | null = null;
  @Input() image: string | null = null;
  @Input() link: string[] | null = null;
  @Input() linkState?: Record<string, unknown>;
}
