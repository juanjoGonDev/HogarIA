import type { TranslationKey } from '../../core/i18n';

export const AI_JOB_KIND_KEYS: Record<string, TranslationKey> = {
  receipt: 'ai_config.queue_kind_receipt',
  recipe: 'ai_config.queue_kind_recipe',
  multiple_recipes: 'ai_config.queue_kind_multiple_recipes',
  recommendations: 'ai_config.queue_kind_recommendations',
  weekly_plan: 'ai_config.queue_kind_weekly_plan',
  household_plan: 'ai_config.queue_kind_household_plan',
  shopping_photo: 'ai_config.queue_kind_shopping_photo',
  expiry_estimate: 'ai_config.queue_kind_expiry_estimate',
  product_scan: 'ai_config.queue_kind_product_scan',
  photo_generation: 'ai_config.queue_kind_photo_generation',
  assistant: 'ai_config.queue_kind_assistant',
  connection_test: 'ai_config.queue_kind_connection_test'
};

export const AI_JOB_ERROR_KEYS: Record<string, TranslationKey> = {
  PROVIDER: 'ai_config.queue_error_provider',
  BAD_JSON: 'ai_config.queue_error_bad_json',
  TIMEOUT: 'ai_config.queue_error_timeout',
  INPUT_EXPIRED: 'ai_config.queue_error_input_expired',
  CONFIG_UNAVAILABLE: 'ai_config.queue_error_config_unavailable',
  WORKER_STALLED: 'ai_config.queue_error_worker_stalled',
  WORKER_EXCEPTION: 'ai_config.queue_error_worker_exception'
};

export interface AiActivity {
  id: string;
  kind: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'stopped';
  /** What it worked on, when the server knows a short name for it. */
  about: string | null;
  errorCode: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** The photo it drew or checked. */
  photoId: string | null;
  reviewsPhoto: number;
}

export interface AiActivityDetail extends AiActivity {
  attempts: number;
  provider: string | null;
  receiptId: string | null;
  httpStatus: number | null;
  providerErrorCode: string | null;
  /** False when someone else asked: what they wrote stays theirs. */
  readable: boolean;
  request: { role: 'system' | 'user' | 'assistant'; text: string; files: string[] }[];
  answer: string | null;
}
