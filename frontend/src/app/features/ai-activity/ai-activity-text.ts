import type { TranslationKey } from '../../core/i18n';
import type { I18nService } from '../../core/services/i18n.service';
import { parseInstant } from '../../core/time';
import type { HistoryRowVariant } from '../../shared/components/history/history-row.component';
import {
  AI_JOB_ERROR_KEYS,
  AI_JOB_KIND_KEYS,
  type AiActivity
} from '../../shared/models/ai-job.model';

export const AI_ACTIVITY_STATUSES: Record<
  AiActivity['status'],
  { label: TranslationKey; variant: HistoryRowVariant }
> = {
  queued: { label: 'history.en_cola', variant: 'neutral' },
  running: { label: 'history.en_curso', variant: 'primary' },
  done: { label: 'history.hecho', variant: 'success' },
  failed: { label: 'history.fallo', variant: 'error' },
  stopped: { label: 'history.cancelado', variant: 'neutral' }
};

export function aiActivityTitle(i18n: I18nService, job: AiActivity): string {
  const kind = i18n.t(
    job.reviewsPhoto
      ? 'history.revision_foto'
      : (AI_JOB_KIND_KEYS[job.kind] ?? 'ai_config.queue_kind_unknown')
  );
  return job.about ? `${kind}: ${job.about}` : kind;
}

export function aiActivityDuration(
  i18n: I18nService,
  { startedAt, finishedAt }: AiActivity
): string | null {
  const from = parseInstant(startedAt);
  const to = parseInstant(finishedAt);
  if (!from || !to || to < from) return null;
  const seconds = Math.round((to.getTime() - from.getTime()) / 1000);
  return seconds < 60
    ? i18n.t('history.segundos', { n: seconds })
    : i18n.t('history.minutos', { n: Math.round(seconds / 60) });
}

export function aiActivityError(i18n: I18nService, job: AiActivity): string | null {
  const key = job.errorCode ? AI_JOB_ERROR_KEYS[job.errorCode] : undefined;
  return job.status === 'failed' && key ? i18n.t(key) : null;
}
