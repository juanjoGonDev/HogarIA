import { CommonModule } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { PlanningNavigationService } from './planning-navigation';
import { CalendarReplanComponent } from './calendar-replan.component';
import { addDays, parseISODate, startOfWeek, toISODate } from './calendar.util';

@Component({
  selector: 'app-weekly-replan-page',
  standalone: true,
  imports: [CommonModule, CalendarReplanComponent, TranslatePipe],
  template: `
    <main class="weekly-replan-page" data-test="weekly-replan-page">
      <p *ngIf="interrupted" class="weekly-replan-page__notice" role="status">
        {{ 'calendar.planning.interrupted' | t }}
      </p>
      <app-calendar-replan
        [weekStart]="week().start"
        [weekEnd]="week().end"
        [initialSelectedIds]="mealIds"
        [initialFeedback]="feedback"
        [fullPage]="true"
        [navigationReturnUrl]="backUrl"
        (closed)="close()"
        (applied)="close()"
      />
    </main>
  `,
  styles: [
    `
      :host,
      .weekly-replan-page {
        display: block;
        min-width: 0;
      }
      .weekly-replan-page__notice {
        margin: 12px auto;
        padding: 12px 16px;
        max-width: 900px;
        border-radius: 10px;
        background: var(--bg-tertiary);
        color: var(--text-secondary);
      }
    `
  ]
})
export class WeeklyReplanPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly planningNavigation = inject(PlanningNavigationService);
  readonly mealIds = (this.route.snapshot.queryParamMap.get('mealIds') ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, 28);
  readonly feedback = (this.route.snapshot.queryParamMap.get('feedback') ?? '').slice(0, 1000);
  readonly backUrl = this.safeReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'));
  readonly interrupted = this.planningNavigation.consumeInterruptedOperation();
  readonly week = computed(() => {
    const fallback = startOfWeek(new Date());
    const start = parseISODate(this.route.snapshot.queryParamMap.get('startDate')) ?? fallback;
    const monday = startOfWeek(start);
    return { start: toISODate(monday), end: toISODate(addDays(monday, 6)) };
  });

  close(): void {
    void this.router.navigateByUrl(this.backUrl);
  }

  private safeReturnUrl(value: string | null): string {
    if (
      value?.startsWith('/calendar/planning') &&
      !value.startsWith('//') &&
      !value.includes('\\')
    ) {
      return value;
    }
    return '/calendar/planning?tab=list';
  }
}
