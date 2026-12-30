import {
  Component,
  computed,
  ElementRef,
  Input,
  OnChanges,
  OnDestroy,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { I18nService } from '../../core/services/i18n.service';
import { AiQueueService } from '../../core/services/ai-queue.service';
import { IconComponent } from '../../shared/components/ui/icon/icon.component';
import { safeAiJobDiagnosticTrace } from '../../shared/utils/ai-job-diagnostic';
import type { AIProviderConfig } from '../../shared/models/ai-config.model';
import type {
  AiQueueJob,
  AiQueueJobStatus,
  AiQueueState
} from '../../shared/models/ai-queue.model';
import type { TranslationKey } from '../../core/i18n';

const EMPTY_QUEUE: AiQueueState = {
  snapshot: null,
  loading: false,
  loadError: false,
  mutating: false,
  actionError: false
};

const KIND_KEYS: Record<string, TranslationKey> = {
  receipt: 'ai_config.queue_kind_receipt',
  recipe: 'ai_config.queue_kind_recipe',
  multiple_recipes: 'ai_config.queue_kind_multiple_recipes',
  recommendations: 'ai_config.queue_kind_recommendations',
  weekly_plan: 'ai_config.queue_kind_weekly_plan',
  shopping_photo: 'ai_config.queue_kind_shopping_photo',
  expiry_estimate: 'ai_config.queue_kind_expiry_estimate',
  product_scan: 'ai_config.queue_kind_product_scan',
  connection_test: 'ai_config.queue_kind_connection_test'
};

const ERROR_KEYS: Record<string, TranslationKey> = {
  PROVIDER: 'ai_config.queue_error_provider',
  BAD_JSON: 'ai_config.queue_error_bad_json',
  TIMEOUT: 'ai_config.queue_error_timeout',
  INPUT_EXPIRED: 'ai_config.queue_error_input_expired',
  CONFIG_UNAVAILABLE: 'ai_config.queue_error_config_unavailable',
  WORKER_STALLED: 'ai_config.queue_error_worker_stalled',
  WORKER_EXCEPTION: 'ai_config.queue_error_worker_exception'
};

const SAFE_DIAGNOSTIC_KINDS = new Set(Object.keys(KIND_KEYS));
const SAFE_DIAGNOSTIC_ERRORS = new Set(Object.keys(ERROR_KEYS));
const SAFE_DIAGNOSTIC_TRANSPORTS = new Set(['responses_background', 'chat_completions']);
const SAFE_DIAGNOSTIC_STAGES = new Set([
  'submitting',
  'queued',
  'polling',
  'completed',
  'failed',
  'timed_out',
  'cancelled',
  'fallback'
]);
const SAFE_PROVIDER_ERROR_TYPES = new Set([
  'api_error',
  'invalid_request_error',
  'authentication_error',
  'permission_error',
  'rate_limit_error',
  'server_error',
  'insufficient_quota'
]);
const SAFE_PROVIDER_ERROR_CODES = new Set([
  'unsupported_parameter',
  'unsupported_value',
  'invalid_value',
  'invalid_type',
  'model_not_found',
  'context_length_exceeded',
  'insufficient_quota',
  'rate_limit_exceeded',
  'invalid_api_key',
  'invalid_prompt',
  'responses_not_supported',
  'responses_endpoint_not_supported',
  'background_not_supported',
  'responses_input_unsupported',
  'bad_request',
  'idempotency_conflict',
  'idempotency_key_invalid',
  'internal_error',
  'payload_too_large',
  'response_cancelled',
  'response_not_cancellable',
  'response_not_found',
  'response_store_unavailable',
  'responses_attachment_reference_unsupported',
  'responses_text_format_required',
  'responses_background_required',
  'responses_field_unsupported',
  'responses_runtime_unavailable',
  'responses_storage_unavailable',
  'responses_tool_choice_unsupported',
  'responses_tools_unsupported',
  'responses_store_required',
  'responses_streaming_unsupported',
  'responses_unexpected_tool_output'
]);
const SAFE_PROVIDER_ERROR_PARAMS = new Set([
  'model',
  'temperature',
  'top_p',
  'max_output_tokens',
  'input',
  'input_image',
  'input_file',
  'text.format',
  'text.format.type',
  'background',
  'store',
  'reasoning.effort'
]);

type QueueJobDiagnosticMetadata = {
  providerResponseId?: unknown;
  providerTransport?: unknown;
  providerHttpStatus?: unknown;
  providerErrorType?: unknown;
  providerErrorCode?: unknown;
  providerErrorParam?: unknown;
  elapsedMs?: unknown;
  diagnosticStage?: unknown;
  diagnosticTrace?: unknown;
};

@Component({
  selector: 'app-ai-provider-queue',
  standalone: true,
  imports: [CommonModule, TranslatePipe, IconComponent],
  template: `
    @if (config.concurrency > 0) {
      <section
        class="ai-queue"
        [attr.aria-labelledby]="'ai-queue-title-' + config.id"
        [attr.aria-busy]="queueState().loading || queueState().mutating"
        data-test="ai-provider-queue"
      >
        <header class="ai-queue__header">
          <div class="ai-queue__heading">
            <h4 id="ai-queue-title-{{ config.id }}">{{ 'ai_config.queue_title' | t }}</h4>
            <span class="ai-queue__counts">
              {{
                'ai_config.queue_counts'
                  | t
                    : {
                        queued: queuedJobs().length,
                        running: runningJobs().length,
                        failed: failedJobs().length
                      }
              }}
            </span>
          </div>
          <button
            class="ai-queue__icon-button"
            type="button"
            [disabled]="queueState().loading"
            [attr.aria-label]="'ai_config.queue_refresh' | t"
            (click)="refresh()"
            data-test="ai-queue-refresh"
          >
            <app-icon name="refresh" [size]="18" [label]="null" />
          </button>
        </header>

        <div class="ai-queue__live" role="status" aria-live="polite" aria-atomic="true">
          {{ announcement() }}
        </div>

        @if (diagnosticCopyStatus()) {
          <p
            class="ai-queue__copy-feedback"
            [class.ai-queue__copy-feedback--error]="diagnosticCopyStatus() === 'failed'"
            aria-hidden="true"
          >
            {{ diagnosticCopyFeedback() }}
          </p>
        }

        @if (queueState().loadError) {
          <div class="ai-queue__alert" role="alert" aria-atomic="true">
            <p>{{ 'ai_config.queue_load_error' | t }}</p>
            <button class="ai-queue__text-button" type="button" (click)="refresh()">
              {{ 'ai_config.queue_retry_load' | t }}
            </button>
          </div>
        }

        @if (queueState().actionError) {
          <p class="ai-queue__alert" role="alert" data-test="ai-queue-action-error">
            {{ 'ai_config.queue_action_error' | t }}
          </p>
        }

        @if (queueState().loading && !queueState().snapshot) {
          <p class="ai-queue__state" role="status">{{ 'ai_config.queue_loading' | t }}</p>
        } @else if (queueState().snapshot && queueState().snapshot!.jobs.length === 0) {
          <p class="ai-queue__state" data-test="ai-queue-empty">
            {{ 'ai_config.queue_empty' | t }}
          </p>
        } @else if (queueState().snapshot) {
          @if (queuedJobs().length > 0) {
            <section class="ai-queue__group" [attr.aria-label]="'ai_config.queue_waiting' | t">
              <h5>{{ 'ai_config.queue_waiting' | t }}</h5>
              <p class="ai-queue__hint">{{ 'ai_config.queue_reorder_hint' | t }}</p>
              <ol class="ai-queue__jobs" data-test="ai-queue-waiting-list">
                @for (job of queuedJobs(); track job.id; let index = $index) {
                  <li
                    class="ai-queue__job"
                    tabindex="-1"
                    [attr.data-job-id]="job.id"
                    [attr.data-test]="'ai-queue-job-' + job.status"
                    (dragover)="allowDrop($event)"
                    (drop)="dropJob($event, job)"
                  >
                    <span
                      class="ai-queue__drag-handle"
                      draggable="true"
                      aria-hidden="true"
                      (dragstart)="startDrag($event, job)"
                      (dragend)="draggedJobId.set(null)"
                    >
                      <app-icon name="drag_indicator" [size]="18" [label]="null" />
                    </span>
                    <span class="ai-queue__job-copy">
                      <span class="ai-queue__job-title">{{ kindLabel(job.kind) }}</span>
                      <span class="ai-queue__job-meta">
                        {{ statusLabel(job.status) }} ·
                        {{
                          'ai_config.queue_attempts'
                            | t: { attempts: job.attempts, max: job.maxAttempts }
                        }}
                      </span>
                    </span>
                    <div class="ai-queue__job-actions">
                      <button
                        class="ai-queue__action-button"
                        type="button"
                        [attr.aria-label]="
                          'ai_config.queue_copy_diagnostic_job' | t: { job: kindLabel(job.kind) }
                        "
                        [attr.data-job-id]="job.id"
                        data-action="copy-diagnostic"
                        (click)="copyDiagnostic(job)"
                      >
                        <app-icon name="content_copy" [size]="16" [label]="null" />
                        {{ 'ai_config.queue_copy_diagnostic' | t }}
                      </button>
                      <button
                        class="ai-queue__icon-button"
                        type="button"
                        [disabled]="queueState().mutating || queueState().loadError || index === 0"
                        [attr.aria-label]="
                          'ai_config.queue_move_up' | t: { job: kindLabel(job.kind) }
                        "
                        [attr.data-job-id]="job.id"
                        data-action="move-up"
                        (click)="moveBy(job, -1)"
                      >
                        <app-icon name="expand_less" [size]="18" [label]="null" />
                      </button>
                      <button
                        class="ai-queue__icon-button"
                        type="button"
                        [disabled]="
                          queueState().mutating ||
                          queueState().loadError ||
                          index === queuedJobs().length - 1
                        "
                        [attr.aria-label]="
                          'ai_config.queue_move_down' | t: { job: kindLabel(job.kind) }
                        "
                        [attr.data-job-id]="job.id"
                        data-action="move-down"
                        (click)="moveBy(job, 1)"
                      >
                        <app-icon name="expand_more" [size]="18" [label]="null" />
                      </button>
                      <button
                        class="ai-queue__action-button"
                        type="button"
                        [disabled]="queueState().mutating || queueState().loadError"
                        [attr.aria-label]="
                          'ai_config.queue_cancel_job' | t: { job: kindLabel(job.kind) }
                        "
                        [attr.data-job-id]="job.id"
                        (click)="cancel(job)"
                      >
                        <app-icon name="close" [size]="16" [label]="null" />
                        {{ 'ai_config.queue_cancel' | t }}
                      </button>
                    </div>
                  </li>
                }
              </ol>
            </section>
          }

          @if (runningJobs().length > 0) {
            <section class="ai-queue__group" [attr.aria-label]="'ai_config.queue_running' | t">
              <h5>{{ 'ai_config.queue_running' | t }}</h5>
              <ul class="ai-queue__jobs">
                @for (job of runningJobs(); track job.id) {
                  <li
                    class="ai-queue__job"
                    [attr.data-job-id]="job.id"
                    [attr.data-test]="'ai-queue-job-' + job.status"
                  >
                    <span
                      class="ai-queue__status-dot ai-queue__status-dot--running"
                      aria-hidden="true"
                    ></span>
                    <span class="ai-queue__job-copy">
                      <span class="ai-queue__job-title">{{ kindLabel(job.kind) }}</span>
                      <span class="ai-queue__job-meta">{{ statusLabel(job.status) }}</span>
                    </span>
                    <div class="ai-queue__job-actions">
                      <button
                        class="ai-queue__action-button"
                        type="button"
                        [attr.aria-label]="
                          'ai_config.queue_copy_diagnostic_job' | t: { job: kindLabel(job.kind) }
                        "
                        [attr.data-job-id]="job.id"
                        data-action="copy-diagnostic"
                        (click)="copyDiagnostic(job)"
                      >
                        <app-icon name="content_copy" [size]="16" [label]="null" />
                        {{ 'ai_config.queue_copy_diagnostic' | t }}
                      </button>
                      <button
                        class="ai-queue__action-button"
                        type="button"
                        [disabled]="queueState().mutating || queueState().loadError"
                        [attr.aria-label]="
                          'ai_config.queue_cancel_job' | t: { job: kindLabel(job.kind) }
                        "
                        [attr.data-job-id]="job.id"
                        (click)="cancel(job)"
                      >
                        <app-icon name="close" [size]="16" [label]="null" />
                        {{ 'ai_config.queue_cancel' | t }}
                      </button>
                    </div>
                  </li>
                }
              </ul>
            </section>
          }

          @if (failedJobs().length > 0) {
            <section class="ai-queue__group" [attr.aria-label]="'ai_config.queue_failed' | t">
              <h5>{{ 'ai_config.queue_failed' | t }}</h5>
              <ul class="ai-queue__jobs">
                @for (job of failedJobs(); track job.id) {
                  <li
                    class="ai-queue__job ai-queue__job--failed"
                    [attr.data-job-id]="job.id"
                    [attr.data-test]="'ai-queue-job-' + job.status"
                  >
                    <span
                      class="ai-queue__status-dot ai-queue__status-dot--failed"
                      aria-hidden="true"
                    ></span>
                    <span class="ai-queue__job-copy">
                      <span class="ai-queue__job-title">{{ kindLabel(job.kind) }}</span>
                      <span class="ai-queue__job-meta">
                        {{ statusLabel(job.status) }} ·
                        {{
                          'ai_config.queue_attempts'
                            | t: { attempts: job.attempts, max: job.maxAttempts }
                        }}
                      </span>
                      @if (job.error) {
                        <span class="ai-queue__job-error">{{ errorLabel(job.error) }}</span>
                      }
                    </span>
                    <div class="ai-queue__job-actions">
                      <button
                        class="ai-queue__action-button"
                        type="button"
                        [attr.aria-label]="
                          'ai_config.queue_copy_diagnostic_job' | t: { job: kindLabel(job.kind) }
                        "
                        [attr.data-job-id]="job.id"
                        data-action="copy-diagnostic"
                        (click)="copyDiagnostic(job)"
                      >
                        <app-icon name="content_copy" [size]="16" [label]="null" />
                        {{ 'ai_config.queue_copy_diagnostic' | t }}
                      </button>
                      @if (job.retryable) {
                        <button
                          class="ai-queue__action-button ai-queue__action-button--retry"
                          type="button"
                          [disabled]="queueState().mutating || queueState().loadError"
                          [attr.aria-label]="
                            'ai_config.queue_retry_job' | t: { job: kindLabel(job.kind) }
                          "
                          [attr.data-job-id]="job.id"
                          (click)="retry(job)"
                        >
                          <app-icon name="refresh" [size]="16" [label]="null" />
                          {{ 'ai_config.queue_retry' | t }}
                        </button>
                      }
                    </div>
                  </li>
                }
              </ul>
            </section>
          }
        }
      </section>
    }
  `,
  styles: [
    `
      .ai-queue {
        min-width: 0;
        margin-top: var(--space-4);
        padding: var(--space-4);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        background: var(--bg-primary);
      }

      .ai-queue__header,
      .ai-queue__heading,
      .ai-queue__job,
      .ai-queue__job-actions {
        display: flex;
        align-items: center;
      }

      .ai-queue__header {
        justify-content: space-between;
        gap: var(--space-3);
      }

      .ai-queue__heading {
        min-width: 0;
        flex-wrap: wrap;
        gap: var(--space-2);
      }

      .ai-queue__heading h4,
      .ai-queue__group h5 {
        margin: 0;
        font-size: var(--text-sm);
        font-weight: var(--font-semibold);
      }

      .ai-queue__counts,
      .ai-queue__job-meta {
        color: var(--text-secondary);
        font-size: var(--text-xs);
      }

      .ai-queue__hint {
        margin: var(--space-1) 0 0;
        color: var(--text-tertiary);
        font-size: var(--text-xs);
      }

      .ai-queue__group {
        min-width: 0;
        margin-top: var(--space-3);
      }

      .ai-queue__jobs {
        display: grid;
        gap: var(--space-2);
        margin: var(--space-2) 0 0;
        padding: 0;
        list-style: none;
      }

      .ai-queue__job {
        min-width: 0;
        gap: var(--space-2);
        padding: var(--space-2);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-md);
        background: var(--bg-secondary);
      }

      .ai-queue__job:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }

      .ai-queue__job--failed {
        border-color: var(--error);
      }

      .ai-queue__job-copy {
        display: grid;
        flex: 1;
        min-width: 0;
        gap: 2px;
      }

      .ai-queue__job-title,
      .ai-queue__job-error {
        overflow-wrap: anywhere;
      }

      .ai-queue__job-title {
        font-size: var(--text-sm);
        font-weight: var(--font-medium);
      }

      .ai-queue__job-error {
        color: var(--error);
        font-size: var(--text-xs);
      }

      .ai-queue__job-actions {
        flex: none;
        gap: 2px;
      }

      .ai-queue__copy-feedback {
        margin: var(--space-2) 0 0;
        color: var(--color-success-700);
        font-size: var(--text-xs);
      }

      .ai-queue__copy-feedback--error {
        color: var(--error);
      }

      .ai-queue__icon-button,
      .ai-queue__action-button,
      .ai-queue__text-button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: var(--space-1);
        min-width: 44px;
        min-height: 44px;
        padding: 0 var(--space-2);
        border: 1px solid transparent;
        border-radius: var(--radius-md);
        color: var(--text-secondary);
        background: transparent;
        font: inherit;
        cursor: pointer;
      }

      .ai-queue__action-button,
      .ai-queue__text-button {
        font-size: var(--text-xs);
        white-space: nowrap;
      }

      .ai-queue__action-button--retry {
        color: var(--primary-dark);
      }

      .ai-queue__icon-button:hover:not(:disabled),
      .ai-queue__action-button:hover:not(:disabled),
      .ai-queue__text-button:hover {
        border-color: var(--border-strong);
        background: var(--bg-tertiary);
        color: var(--text-primary);
      }

      .ai-queue__icon-button:focus-visible,
      .ai-queue__action-button:focus-visible,
      .ai-queue__text-button:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }

      .ai-queue__icon-button:disabled,
      .ai-queue__action-button:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }

      .ai-queue__drag-handle {
        display: inline-flex;
        flex: none;
        padding: var(--space-1);
        color: var(--text-tertiary);
        cursor: grab;
        touch-action: none;
      }

      .ai-queue__drag-handle:active {
        cursor: grabbing;
      }

      .ai-queue__status-dot {
        width: 10px;
        height: 10px;
        flex: none;
        border-radius: 50%;
        background: var(--text-tertiary);
      }

      .ai-queue__status-dot--running {
        background: var(--primary-fill);
      }

      .ai-queue__status-dot--failed {
        background: var(--error);
      }

      .ai-queue__state,
      .ai-queue__alert {
        margin: var(--space-3) 0 0;
        font-size: var(--text-sm);
      }

      .ai-queue__alert {
        padding: var(--space-2) var(--space-3);
        border-radius: var(--radius-md);
        color: var(--text-primary);
        background: var(--error-subtle);
      }

      .ai-queue__alert p {
        margin: 0;
      }

      .ai-queue__live {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        clip-path: inset(50%);
      }

      @media (max-width: 480px) {
        .ai-queue {
          padding: var(--space-3);
        }

        .ai-queue__job {
          align-items: flex-start;
          flex-wrap: wrap;
        }

        .ai-queue__job-copy {
          flex-basis: calc(100% - 56px);
        }

        .ai-queue__job-actions {
          flex-wrap: wrap;
          justify-content: flex-end;
          width: 100%;
        }
      }
    `
  ]
})
export class AiProviderQueueComponent implements OnChanges, OnDestroy {
  @Input({ required: true }) config!: AIProviderConfig;

  readonly queueState = computed(() => {
    const id = this.configId();
    return id ? this.queueService.stateFor(id)() : EMPTY_QUEUE;
  });
  readonly queuedJobs = computed(() =>
    (this.queueState().snapshot?.jobs ?? [])
      .filter((job) => job.status === 'queued')
      .slice()
      .sort((a, b) => a.queueOrder - b.queueOrder)
  );
  readonly runningJobs = computed(() =>
    (this.queueState().snapshot?.jobs ?? []).filter((job) => job.status === 'running')
  );
  readonly failedJobs = computed(() =>
    (this.queueState().snapshot?.jobs ?? []).filter((job) => job.status === 'failed')
  );
  readonly announcement = signal('');
  readonly draggedJobId = signal<string | null>(null);
  readonly diagnosticCopyStatus = signal<'copied' | 'failed' | null>(null);

  private readonly configId = signal('');
  private stopWatching?: () => void;

  constructor(
    private readonly queueService: AiQueueService,
    private readonly i18n: I18nService,
    private readonly host: ElementRef<HTMLElement>
  ) {}

  ngOnChanges(): void {
    if (this.configId() !== this.config.id) {
      this.stopWatching?.();
      this.stopWatching = undefined;
      this.configId.set(this.config.id);
    }
    if (this.config.concurrency > 0 && !this.stopWatching) {
      this.stopWatching = this.queueService.watch(this.config.id);
    } else if (this.config.concurrency <= 0) {
      this.stopWatching?.();
      this.stopWatching = undefined;
    }
  }

  ngOnDestroy(): void {
    this.stopWatching?.();
  }

  kindLabel(kind: string): string {
    const key = KIND_KEYS[kind];
    return this.i18n.t(key ?? 'ai_config.queue_kind_unknown');
  }

  errorLabel(code: string | null): string {
    return this.i18n.t(ERROR_KEYS[code ?? ''] ?? 'ai_config.queue_error_unknown');
  }

  diagnosticCopyFeedback(): string {
    return this.i18n.t(
      this.diagnosticCopyStatus() === 'copied'
        ? 'ai_config.queue_copy_diagnostic_success'
        : 'ai_config.queue_copy_diagnostic_failed'
    );
  }

  async copyDiagnostic(job: AiQueueJob): Promise<void> {
    const serialized = JSON.stringify(this.safeDiagnosticFor(job), null, 2);
    this.diagnosticCopyStatus.set(null);
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(serialized);
      this.diagnosticCopyStatus.set('copied');
      this.announcement.set(this.i18n.t('ai_config.queue_copy_diagnostic_success'));
    } catch {
      this.diagnosticCopyStatus.set('failed');
      this.announcement.set(this.i18n.t('ai_config.queue_copy_diagnostic_failed'));
    }
  }

  statusLabel(status: AiQueueJobStatus): string {
    const keys: Record<AiQueueJobStatus, TranslationKey> = {
      queued: 'ai_config.queue_status_queued',
      running: 'ai_config.queue_status_running',
      failed: 'ai_config.queue_status_failed'
    };
    return this.i18n.t(keys[status]);
  }

  refresh(): void {
    this.queueService.refreshQueue(this.config.id).subscribe((snapshot) => {
      this.announcement.set(
        this.i18n.t(snapshot ? 'ai_config.queue_refreshed' : 'ai_config.queue_load_error')
      );
    });
  }

  moveBy(job: AiQueueJob, offset: -1 | 1): void {
    const jobs = this.queuedJobs();
    const currentIndex = jobs.findIndex((candidate) => candidate.id === job.id);
    const destinationIndex = currentIndex + offset;
    if (currentIndex < 0 || destinationIndex < 0 || destinationIndex >= jobs.length) return;
    const reordered = jobs.slice();
    reordered.splice(currentIndex, 1);
    reordered.splice(destinationIndex, 0, job);
    this.saveOrder(
      reordered.map((item) => item.id),
      job.id
    );
  }

  startDrag(event: DragEvent, job: AiQueueJob): void {
    if (this.queueState().mutating || !event.dataTransfer) {
      event.preventDefault();
      return;
    }
    this.draggedJobId.set(job.id);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', job.id);
  }

  allowDrop(event: DragEvent): void {
    if (!this.queueState().mutating && this.draggedJobId()) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    }
  }

  dropJob(event: DragEvent, target: AiQueueJob): void {
    event.preventDefault();
    const movingId = event.dataTransfer?.getData('text/plain') || this.draggedJobId();
    this.draggedJobId.set(null);
    if (!movingId || movingId === target.id || target.status !== 'queued') return;

    const jobs = this.queuedJobs();
    const from = jobs.findIndex((job) => job.id === movingId);
    const to = jobs.findIndex((job) => job.id === target.id);
    if (from < 0 || to < 0) return;
    const reordered = jobs.slice();
    const [moving] = reordered.splice(from, 1);
    reordered.splice(to, 0, moving);
    this.saveOrder(
      reordered.map((job) => job.id),
      movingId
    );
  }

  cancel(job: AiQueueJob): void {
    this.queueService.cancel(this.config.id, job.id).subscribe((success) => {
      this.announcement.set(
        this.i18n.t(success ? 'ai_config.queue_cancelled' : 'ai_config.queue_action_error')
      );
      if (success) this.restoreFocus(job.id);
    });
  }

  retry(job: AiQueueJob): void {
    this.queueService.retry(this.config.id, job.id).subscribe((success) => {
      this.announcement.set(
        this.i18n.t(success ? 'ai_config.queue_retried' : 'ai_config.queue_action_error')
      );
      if (success) this.restoreFocus(job.id);
    });
  }

  private safeDiagnosticFor(job: AiQueueJob): Record<string, unknown> {
    const metadata = job as AiQueueJob & QueueJobDiagnosticMetadata;
    const diagnostic: Record<string, unknown> = {
      jobId: this.safeIdentifier(job.id),
      kind: SAFE_DIAGNOSTIC_KINDS.has(job.kind) ? job.kind : 'unknown',
      status: job.status,
      attempts: this.safeCount(job.attempts),
      maxAttempts: this.safeCount(job.maxAttempts),
      createdAt: this.safeTimestamp(job.createdAt),
      error: SAFE_DIAGNOSTIC_ERRORS.has(job.error ?? '') ? job.error : null
    };

    if (
      typeof metadata.diagnosticStage === 'string' &&
      SAFE_DIAGNOSTIC_STAGES.has(metadata.diagnosticStage)
    ) {
      diagnostic['diagnosticStage'] = metadata.diagnosticStage;
    }

    const trace = safeAiJobDiagnosticTrace(metadata.diagnosticTrace);
    if (trace) diagnostic['trace'] = trace;

    const providerResponseId = this.safeIdentifier(metadata.providerResponseId);
    if (providerResponseId) diagnostic['providerResponseId'] = providerResponseId;

    if (
      typeof metadata.providerTransport === 'string' &&
      SAFE_DIAGNOSTIC_TRANSPORTS.has(metadata.providerTransport)
    ) {
      diagnostic['providerTransport'] = metadata.providerTransport;
    }

    if (
      typeof metadata.providerHttpStatus === 'number' &&
      Number.isInteger(metadata.providerHttpStatus) &&
      metadata.providerHttpStatus >= 100 &&
      metadata.providerHttpStatus <= 599
    ) {
      diagnostic['providerHttpStatus'] = metadata.providerHttpStatus;
    }

    if (
      job.kind === 'connection_test' &&
      typeof metadata.providerErrorType === 'string' &&
      SAFE_PROVIDER_ERROR_TYPES.has(metadata.providerErrorType)
    ) {
      diagnostic['providerErrorType'] = metadata.providerErrorType;
    }

    if (
      job.kind === 'connection_test' &&
      typeof metadata.providerErrorCode === 'string' &&
      SAFE_PROVIDER_ERROR_CODES.has(metadata.providerErrorCode)
    ) {
      diagnostic['providerErrorCode'] = metadata.providerErrorCode;
    }

    if (
      job.kind === 'connection_test' &&
      typeof metadata.providerErrorParam === 'string' &&
      SAFE_PROVIDER_ERROR_PARAMS.has(metadata.providerErrorParam)
    ) {
      diagnostic['providerErrorParam'] = metadata.providerErrorParam;
    }

    if (
      typeof metadata.elapsedMs === 'number' &&
      Number.isSafeInteger(metadata.elapsedMs) &&
      metadata.elapsedMs >= 0
    ) {
      diagnostic['elapsedMs'] = metadata.elapsedMs;
    }

    return diagnostic;
  }

  private safeIdentifier(value: unknown): string | null {
    if (typeof value !== 'string' || value.length > 128) return null;
    return /^[A-Za-z0-9._:-]+$/.test(value) ? value : null;
  }

  private safeCount(value: unknown): number | null {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1000
      ? value
      : null;
  }

  private safeTimestamp(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
  }

  private saveOrder(jobIds: string[], focusJobId: string): void {
    this.queueService.reorder(this.config.id, jobIds).subscribe((success) => {
      this.announcement.set(
        this.i18n.t(success ? 'ai_config.queue_reordered' : 'ai_config.queue_action_error')
      );
      if (success) this.restoreFocus(focusJobId);
    });
  }

  private restoreFocus(jobId: string): void {
    // Let Angular render the reordered list first: the previously focused move button
    // may become disabled at its new position and the browser would otherwise blur it.
    requestAnimationFrame(() => {
      const candidates =
        this.host.nativeElement.querySelectorAll<HTMLButtonElement>('button[data-job-id]');
      const action = Array.from(candidates).find(
        (button) => button.dataset['jobId'] === jobId && !button.disabled
      );
      const row = Array.from(
        this.host.nativeElement.querySelectorAll<HTMLElement>('.ai-queue__job[data-job-id]')
      ).find((element) => element.dataset['jobId'] === jobId);
      const refresh = this.host.nativeElement.querySelector<HTMLButtonElement>(
        '[data-test="ai-queue-refresh"]'
      );
      (action ?? row ?? refresh)?.focus();
    });
  }
}
