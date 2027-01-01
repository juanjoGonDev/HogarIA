import { Component, computed, inject } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { AiActivityService } from '../../core/services/ai-activity.service';
import { I18nService } from '../../core/services/i18n.service';
import { formatDateTime } from '../../core/time';
import { onHouseholdContextChange } from '../../core/utils/household-context';
import {
  HistoryListComponent,
  type HistoryField
} from '../../shared/components/history/history-list.component';
import { HistoryRowComponent } from '../../shared/components/history/history-row.component';
import { AI_JOB_KIND_KEYS, type AiActivity } from '../../shared/models/ai-job.model';
import {
  AI_ACTIVITY_STATUSES,
  aiActivityDuration,
  aiActivityError,
  aiActivityTitle
} from './ai-activity-text';

@Component({
  selector: 'app-ai-activity',
  standalone: true,
  imports: [NgTemplateOutlet, TranslatePipe, HistoryListComponent, HistoryRowComponent],
  template: `
    <div class="ai-activity">
      <header class="ai-activity__section">
        <h1 class="ai-activity__title app-bar-title">{{ 'history.ia_titulo' | t }}</h1>
        <p class="ai-activity__text">{{ 'history.ia_subtitulo' | t }}</p>
      </header>

      <section class="ai-activity__section" aria-labelledby="ai-now" data-test="ai-running">
        <h2 class="ai-activity__heading" id="ai-now">{{ 'history.ahora' | t }}</h2>
        @if (service.runningError()) {
          <p class="ai-activity__text" role="alert">{{ 'history.ahora_error' | t }}</p>
        }
        @if (service.running(); as running) {
          @if (running.length === 0) {
            <p class="ai-activity__text">{{ 'history.ahora_nada' | t }}</p>
          }
          <ul class="ai-activity__items">
            @for (job of running; track job.id) {
              <li>
                <ng-container *ngTemplateOutlet="row; context: { $implicit: job }" />
              </li>
            }
          </ul>
        }
      </section>

      <section class="ai-activity__section" aria-labelledby="ai-history">
        <h2 class="ai-activity__heading" id="ai-history">{{ 'history.historial' | t }}</h2>
        <app-history-list
          [history]="service.history"
          [fields]="fields()"
          [searchHint]="'history.buscar_ia' | t"
          [retentionHint]="'history.borrado_ia' | t"
          [emptyText]="'history.ia_vacio' | t"
        >
          <ng-template #row let-job>
            <app-history-row
              data-test="ai-history-item"
              icon="smart_toy"
              [image]="job.photoId ? '/api/recipe-images/' + job.photoId : null"
              [link]="['/ai-activity', job.id]"
              [title]="titleOf(job)"
              [details]="detailsOf(job)"
              [variant]="statusOf(job).variant"
              [status]="statusOf(job).label | t"
            />
          </ng-template>
        </app-history-list>
      </section>
    </div>
  `,
  styles: [
    `
      .ai-activity,
      .ai-activity__section,
      .ai-activity__items {
        display: grid;
        gap: var(--space-4);
        min-width: 0;
      }

      .ai-activity {
        max-width: 760px;
        margin: 0 auto;
        padding-block: var(--container-padding);
      }

      .ai-activity__section {
        gap: var(--space-3);
      }

      .ai-activity__items {
        gap: var(--space-2);
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .ai-activity__title,
      .ai-activity__heading,
      .ai-activity__text {
        margin: 0;
        color: var(--text-primary);
      }

      .ai-activity__title {
        font-size: var(--text-2xl);
        font-weight: var(--font-bold);
      }

      .ai-activity__heading {
        font-size: var(--text-lg);
        font-weight: var(--font-semibold);
      }

      .ai-activity__text {
        color: var(--text-secondary);
        font-size: var(--text-sm);
      }
    `
  ]
})
export class AiActivityComponent {
  readonly service = inject(AiActivityService);
  private readonly i18n = inject(I18nService);

  readonly fields = computed<HistoryField[]>(() => {
    this.i18n.changeTick();
    return [
      {
        id: 'kind',
        label: this.i18n.t('history.tipo'),
        options: [
          { value: '', label: this.i18n.t('history.todos_los_tipos') },
          ...Object.entries(AI_JOB_KIND_KEYS).map(([value, key]) => ({
            value,
            label: this.i18n.t(key)
          }))
        ]
      },
      {
        id: 'status',
        label: this.i18n.t('history.estado'),
        options: [
          { value: '', label: this.i18n.t('history.todos_los_estados') },
          ...(['done', 'failed', 'stopped'] as const).map((value) => ({
            value,
            label: this.i18n.t(AI_ACTIVITY_STATUSES[value].label)
          }))
        ]
      }
    ];
  });

  constructor() {
    this.service.running.set(null);
    this.service.history.load();
    this.service.watch().pipe(takeUntilDestroyed()).subscribe();
    onHouseholdContextChange(() => {
      this.service.running.set(null);
      this.service.history.load();
    });
  }

  statusOf(job: AiActivity) {
    return AI_ACTIVITY_STATUSES[job.status];
  }

  titleOf(job: AiActivity): string {
    return aiActivityTitle(this.i18n, job);
  }

  detailsOf(job: AiActivity): string[] {
    if (!job.finishedAt) {
      return [
        job.startedAt
          ? this.i18n.t('history.empezo', { when: formatDateTime(job.startedAt) })
          : this.i18n.t('history.pedido', { when: formatDateTime(job.createdAt) })
      ];
    }
    return [
      formatDateTime(job.finishedAt),
      aiActivityDuration(this.i18n, job),
      aiActivityError(this.i18n, job)
    ].filter((detail) => detail !== null);
  }
}
