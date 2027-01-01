import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Subscription, switchMap, takeWhile, timer } from 'rxjs';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { AiActivityService } from '../../core/services/ai-activity.service';
import { ClipboardService } from '../../core/services/clipboard.service';
import { I18nService } from '../../core/services/i18n.service';
import { ToastService } from '../../core/services/toast.service';
import { formatDateTime } from '../../core/time';
import { BadgeComponent } from '../../shared/components/ui/badge/badge.component';
import { ButtonComponent } from '../../shared/components/ui/button/button.component';
import { IconComponent } from '../../shared/components/ui/icon/icon.component';
import { LoadErrorComponent } from '../../shared/components/ui/load-error/load-error.component';
import { LoadingComponent } from '../../shared/components/ui/loading/loading.component';
import type { AiActivityDetail } from '../../shared/models/ai-job.model';
import {
  AI_ACTIVITY_STATUSES,
  aiActivityDuration,
  aiActivityError,
  aiActivityTitle
} from './ai-activity-text';

const REFRESH_MS = 3_000;

function readable(answer: string): string {
  try {
    return JSON.stringify(JSON.parse(answer), null, 2);
  } catch {
    return answer;
  }
}

@Component({
  selector: 'app-ai-activity-detail',
  standalone: true,
  imports: [
    RouterLink,
    TranslatePipe,
    BadgeComponent,
    ButtonComponent,
    IconComponent,
    LoadErrorComponent,
    LoadingComponent
  ],
  template: `
    <div class="ai-detail">
      <a class="ai-detail__back" data-app-bar="back" routerLink="/ai-activity">
        <app-icon name="chevron_left" [size]="20" [label]="null" />
        <span>{{ 'nav.ai_activity' | t }}</span>
      </a>
      @if (error(); as message) {
        <app-load-error [message]="message | t" (retry)="load()" />
      }
      @if (job(); as job) {
        <header class="ai-detail__head">
          <h1 class="ai-detail__title">{{ title() }}</h1>
          <app-badge [variant]="status().variant">{{ status().label | t }}</app-badge>
        </header>

        @if (job.photoId) {
          <img
            class="ai-detail__photo"
            data-test="ai-detail-photo"
            width="1536"
            height="1024"
            [src]="'/api/recipe-images/' + job.photoId"
            [alt]="job.about ?? title()"
          />
        }
        @if (failure(); as failure) {
          <p class="ai-detail__error" role="status">{{ failure }}</p>
        }

        <dl class="ai-detail__facts" data-test="ai-detail-facts">
          @for (fact of facts(); track fact.label) {
            <div>
              <dt>{{ fact.label }}</dt>
              <dd>{{ fact.value }}</dd>
            </div>
          }
        </dl>

        @if (job.receiptId) {
          <a class="ai-detail__link" [routerLink]="['/receipts', job.receiptId]">
            {{ 'history.abrir_ticket' | t }}
          </a>
        }

        @if (!job.readable) {
          <p class="ai-detail__note">{{ 'history.texto_privado' | t }}</p>
        } @else if (texts().length === 0 && job.finishedAt) {
          <p class="ai-detail__note">{{ 'history.texto_no_guardado' | t }}</p>
        }
        @for (text of texts(); track text.id) {
          <details class="ai-detail__text" [open]="text.open" [attr.data-test]="'ai-' + text.id">
            <summary>{{ text.label }}</summary>
            <div class="ai-detail__body">
              <pre tabindex="0" [attr.aria-label]="text.label">{{ text.value }}</pre>
              <app-button
                variant="ghost"
                size="sm"
                [touchTarget]="true"
                (onClick)="copy(text.value)"
              >
                <app-icon name="content_copy" [size]="16" [label]="null" />
                {{ 'history.copiar' | t }}
              </app-button>
            </div>
          </details>
        }
      } @else if (!error()) {
        <app-loading />
      }
    </div>
  `,
  styles: [
    `
      .ai-detail {
        display: grid;
        gap: var(--space-4);
        max-width: 760px;
        margin: 0 auto;
        padding-block: var(--container-padding);
      }

      .ai-detail > * {
        min-width: 0;
      }

      .ai-detail__back,
      .ai-detail__link {
        display: inline-flex;
        align-items: center;
        justify-self: start;
        min-height: 44px;
        color: var(--text-secondary);
        font-size: var(--text-sm);
        text-decoration: none;
      }

      .ai-detail__back {
        min-height: 0;
        padding-block: var(--space-1);
      }

      .ai-detail__link {
        color: var(--primary-dark, var(--primary));
        font-weight: var(--font-medium);
      }

      .ai-detail__head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-3);
      }

      .ai-detail__title {
        min-width: 0;
        margin: 0;
        color: var(--text-primary);
        font-size: var(--text-2xl);
        font-weight: var(--font-bold);
        overflow-wrap: anywhere;
      }

      .ai-detail__photo {
        width: 100%;
        height: auto;
        max-height: 60vh;
        object-fit: contain;
        border-radius: var(--radius-lg);
        background: var(--bg-tertiary);
      }

      .ai-detail__error,
      .ai-detail__note {
        margin: 0;
        font-size: var(--text-sm);
        color: var(--text-secondary);
      }

      .ai-detail__error {
        padding: var(--space-2) var(--space-3);
        border-radius: var(--radius-md);
        background: var(--error-subtle);
        color: var(--color-error-700);
      }

      .ai-detail__facts {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
        gap: var(--space-3);
        margin: 0;
      }

      .ai-detail__facts dt {
        color: var(--text-secondary);
        font-size: var(--text-xs);
      }

      .ai-detail__facts dd {
        margin: 0;
        color: var(--text-primary);
        font-size: var(--text-sm);
        overflow-wrap: anywhere;
      }

      .ai-detail__text {
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        background: var(--bg-primary);
      }

      .ai-detail__text summary {
        min-height: 44px;
        padding: var(--space-3);
        color: var(--text-primary);
        font-size: var(--text-sm);
        font-weight: var(--font-medium);
        cursor: pointer;
      }

      .ai-detail__body {
        display: grid;
        justify-items: start;
        gap: var(--space-2);
        padding: 0 var(--space-3) var(--space-3);
      }

      .ai-detail__body pre {
        width: 100%;
        max-height: 50vh;
        margin: 0;
        overflow: auto;
        color: var(--text-primary);
        font-size: var(--text-xs);
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }
    `
  ]
})
export class AiActivityDetailComponent {
  private readonly service = inject(AiActivityService);
  private readonly i18n = inject(I18nService);
  private readonly clipboard = inject(ClipboardService);
  private readonly toast = inject(ToastService);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  private readonly untilDestroyed = takeUntilDestroyed<AiActivityDetail>();
  private reading?: Subscription;

  readonly job = signal<AiActivityDetail | null>(null);
  readonly error = signal<'history.detalle_error' | 'history.detalle_no_existe' | null>(null);

  readonly title = computed(() => {
    this.i18n.changeTick();
    const job = this.job();
    return job ? aiActivityTitle(this.i18n, job) : '';
  });
  readonly status = computed(() => AI_ACTIVITY_STATUSES[this.job()?.status ?? 'queued']);
  readonly failure = computed(() => {
    this.i18n.changeTick();
    const job = this.job();
    return job && aiActivityError(this.i18n, job);
  });

  readonly facts = computed(() => {
    this.i18n.changeTick();
    const job = this.job();
    if (!job) return [];
    const code = [job.httpStatus && `HTTP ${job.httpStatus}`, job.providerErrorCode];
    const facts: [string, string | null][] = [
      [this.i18n.t('history.dato_pedido'), formatDateTime(job.createdAt)],
      [this.i18n.t('history.dato_duracion'), aiActivityDuration(this.i18n, job)],
      [this.i18n.t('history.dato_proveedor'), job.provider],
      [this.i18n.t('history.dato_intentos'), job.attempts > 1 ? String(job.attempts) : null],
      [
        this.i18n.t('history.dato_error'),
        job.status === 'failed' ? code.filter(Boolean).join(' · ') : null
      ]
    ];
    return facts.flatMap(([label, value]) => (value ? [{ label, value }] : []));
  });

  readonly texts = computed(() => {
    this.i18n.changeTick();
    const job = this.job();
    if (!job) return [];
    const said = (system: boolean) =>
      job.request
        .filter(({ role }) => (role === 'system') === system)
        .flatMap(({ text, files }) => [
          text,
          ...(files.length ? [this.i18n.t('history.adjuntos', { files: files.join(', ') })] : [])
        ])
        .filter(Boolean)
        .join('\n\n');
    return [
      {
        id: 'answer',
        open: true,
        label: this.i18n.t('history.respuesta'),
        value: job.answer ? readable(job.answer) : ''
      },
      { id: 'prompt', open: true, label: this.i18n.t('history.prompt'), value: said(false) },
      {
        id: 'instructions',
        open: false,
        label: this.i18n.t('history.instrucciones'),
        value: said(true)
      }
    ].filter(({ value }) => value);
  });

  constructor() {
    this.load();
  }

  /** Keeps reading while the request is still on its way. */
  load(): void {
    this.reading?.unsubscribe();
    this.error.set(null);
    this.reading = timer(0, REFRESH_MS)
      .pipe(
        switchMap(() => this.service.detail(this.id)),
        takeWhile((job) => !job.finishedAt, true),
        this.untilDestroyed
      )
      .subscribe({
        next: (job) => this.job.set(job),
        error: (error: HttpErrorResponse) =>
          this.error.set(
            error.status === 404 ? 'history.detalle_no_existe' : 'history.detalle_error'
          )
      });
  }

  copy(text: string): void {
    this.clipboard.copy(text).then(
      () => this.toast.success(this.i18n.t('history.copiado'), ''),
      () => this.toast.error(this.i18n.t('ui.error'), this.i18n.t('history.copiar_error'))
    );
  }
}
