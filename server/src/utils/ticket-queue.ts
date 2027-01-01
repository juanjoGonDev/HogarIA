/**
 * Dispatcher único de consumo de IA (HOGARIA-SPEC §12an).
 *
 * `ai_jobs` conserva metadatos y cola; el texto pedido y contestado va a `ai_job_details`
 * (HISTORY-SPEC.md). Los adjuntos y las claves nunca se guardan. Los jobs genéricos dependen de una closure en RAM y pasan a `INPUT_EXPIRED` al reiniciar;
 * los tickets pueden recuperarse desde su recibo/archivo. Por ello se requiere una instancia Node
 * por base SQLite; no se comparte un dispatcher entre procesos. La concurrencia es POR CONFIGURACIÓN,
 * no por usuario: un proveedor lento no consume el cupo de otro.
 *
 * Cada ticket lee el archivo, adjunta el inventario completo y espera la respuesta del modelo
 * mediante Responses background. Al completarse, valida el objeto, registra la tienda detectada
 * si no existe y deja el ticket en `review`; no simula streaming.
 *
 * Solo la cancelación explícita aborta el trabajo servidor y solicita cancelar el response remoto.
 * Una desconexión HTTP no llega a ese controlador. Reintentar devuelve el ticket a la cola y
 * limpia las líneas parciales de intentos anteriores.
 */

import { randomUUID } from 'node:crypto';
import type { Database as SqlDb } from 'better-sqlite3';
import { nanoid } from 'nanoid';
import { getDatabase } from '../config/database.js';
import { activeHouseholdId } from './household-context.js';
import {
  createCategory,
  ensureDefaultCategories,
  findCategoryByNameOrKey,
  isBakeryProduct,
  pantryCategoryKey
} from './pantry-categories.js';
import {
  aiConfigByIdInScope,
  aiConfigForPinnedJob,
  aiConfigScopeForUser
} from './ai-config-scope.js';
import {
  activeAiConfig,
  activeAiConfigForFunction,
  activeAiConfigForFunctionInScope,
  AiCallError,
  callAIWithConfig,
  callAIStreamingWithConfig,
  extractJsonObject,
  pingDeConexionTransport
} from './ai-client.js';
import { aiFunctionForJobKind } from './ai-function-providers.js';
import {
  isPermanentProviderClientError,
  sanitizeProviderErrorFields
} from './ai-provider-diagnostic.js';
import type {
  AiConfigRow,
  AiConnectionTestDiagnostic,
  AiJobKind,
  AiMessage,
  AiMessagePart,
  AiProviderRequestOptions
} from './ai-client.js';
import type { AiResponseFormat } from '../schemas/ai-response-format.js';
import {
  buildInventarioJson,
  buildTicketPrompt,
  type InventarioParaPrompt
} from './ticket-prompt.js';
import { saveAiAnswer, saveAiRequest } from './ai-job-details.js';
import { deduplicateTicketLines } from './ticket-lines-dedup.js';
import { isFuturePurchaseDate, ticketAnswerSchema } from '../schemas/receipts.schema.js';
import { RECEIPT_RESPONSE_FORMAT } from '../schemas/ai-generated-output.schema.js';
import { runWithHouseholdLogs } from './log-store.js';
import { listProductNames } from './product-catalog.js';
import { ficherosDeTicket, leerTicket } from './ticket-files.js';
import { aiJobLeaseSeconds } from './ai-timeout.js';
import { findStore, normalizeStoreAddress, type StoreGeocodeResult } from './store-geocoder.js';
import { storeGeocoder } from './store-geocoder-runtime.js';

// The queue is local to this process/database. Jobs wake it directly; the slow
// interval is only a recovery sweep for durable rows changed outside the API.
const QUEUE_RECONCILIATION_INTERVAL_MS = 30_000;
const MAX_NEW_RECEIPT_CATEGORIES = 12;
const AI_JOB_TRACE_LIMIT = 32;
const AI_JOB_TRACE_ANCHOR_STAGES = new Set([
  'worker_claimed',
  'worker_started',
  'runtime_started',
  'provider_submitting'
]);
const AI_JOB_TRACE_COALESCED_STAGES = new Set(['provider_queued', 'provider_polling']);
const AI_JOB_TRACE_STAGES = new Set([
  'worker_claimed',
  'worker_started',
  'runtime_started',
  'runtime_finished',
  'runtime_failed',
  'worker_exception',
  'worker_stalled',
  'worker_runtime_missing',
  'worker_scope_mismatch',
  'provider_submitting',
  'provider_queued',
  'provider_polling',
  'provider_completed',
  'provider_failed',
  'provider_timed_out',
  'provider_cancelled'
]);
const AI_JOB_TRACE_WORKER_CODES = new Set([
  'WORKER_EXCEPTION',
  'WORKER_STALLED',
  'INPUT_EXPIRED',
  'JOB_SCOPE_MISMATCH',
  'CONFIG_UNAVAILABLE',
  'CONFIG_DISABLED',
  'CONNECTION_FAILED',
  'CANCELLED',
  'TIMEOUT',
  'BAD_JSON',
  'NO_CONFIG',
  'PROVIDER',
  'FILE_MISSING',
  'RECEIPT_NOT_FOUND'
]);

export type AiJobDiagnosticTraceEvent = Readonly<{
  at: string;
  attempt: number;
  claimGeneration: number;
  stage: string;
  code?: string;
  httpStatus?: number;
  responseId?: string;
  elapsedMs?: number;
}>;

type AiJobDiagnosticTraceInput = Readonly<{
  stage: string;
  code?: string;
  httpStatus?: number | null;
  responseId?: string | null;
  elapsedMs?: number | null;
}>;

/** SQLite legacy schemas may return INTEGER generations as decimal TEXT (for example, `1.0`). */
function normalizeClaimGeneration(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  if (!/^\d+(?:\.0+)?$/.test(normalized)) return null;
  const generation = Number(normalized);
  return Number.isSafeInteger(generation) && generation >= 0 ? generation : null;
}

function safeAiJobTraceCode(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (AI_JOB_TRACE_WORKER_CODES.has(value)) return value;
  return sanitizeProviderErrorFields({ code: value }).code;
}

/** Parse only the bounded, allowlisted lifecycle trace; never return arbitrary stored JSON. */
export function sanitizeAiJobDiagnosticTrace(value: unknown): AiJobDiagnosticTraceEvent[] {
  let parsed = value;
  if (typeof parsed === 'string') {
    if (parsed.length > 32_768) return [];
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];

  return parsed.slice(-AI_JOB_TRACE_LIMIT).flatMap((candidate): AiJobDiagnosticTraceEvent[] => {
    if (!candidate || typeof candidate !== 'object') return [];
    const event = candidate as Record<string, unknown>;
    const timestamp = typeof event.at === 'string' ? Date.parse(event.at) : Number.NaN;
    const attempt = Number(event.attempt);
    const claimGeneration = Number(event.claimGeneration);
    const stage = typeof event.stage === 'string' ? event.stage : '';
    if (
      !Number.isFinite(timestamp) ||
      !Number.isSafeInteger(attempt) ||
      attempt < 0 ||
      attempt > 1000 ||
      !Number.isSafeInteger(claimGeneration) ||
      claimGeneration < 1 ||
      claimGeneration > 1_000_000_000 ||
      !AI_JOB_TRACE_STAGES.has(stage)
    ) {
      return [];
    }

    const safe: AiJobDiagnosticTraceEvent = {
      at: new Date(timestamp).toISOString(),
      attempt,
      claimGeneration,
      stage
    };
    const code = safeAiJobTraceCode(event.code);
    if (code) Object.assign(safe, { code });
    if (
      Number.isInteger(event.httpStatus) &&
      Number(event.httpStatus) >= 100 &&
      Number(event.httpStatus) <= 599
    ) {
      Object.assign(safe, { httpStatus: Number(event.httpStatus) });
    }
    if (
      typeof event.responseId === 'string' &&
      /^resp_[A-Za-z0-9_-]{1,128}$/.test(event.responseId)
    ) {
      Object.assign(safe, { responseId: event.responseId });
    }
    if (
      Number.isSafeInteger(event.elapsedMs) &&
      Number(event.elapsedMs) >= 0 &&
      Number(event.elapsedMs) <= 1_209_600_000
    ) {
      Object.assign(safe, { elapsedMs: Number(event.elapsedMs) });
    }
    return [safe];
  });
}

function boundAiJobDiagnosticTrace(
  events: readonly AiJobDiagnosticTraceEvent[]
): AiJobDiagnosticTraceEvent[] {
  const currentClaimGeneration = events.at(-1)?.claimGeneration;
  const anchoredStages = new Set<string>();
  const anchors = events.filter((event) => {
    if (
      event.claimGeneration !== currentClaimGeneration ||
      !AI_JOB_TRACE_ANCHOR_STAGES.has(event.stage) ||
      anchoredStages.has(event.stage)
    ) {
      return false;
    }
    anchoredStages.add(event.stage);
    return true;
  });
  const recent = events.slice(-Math.max(0, AI_JOB_TRACE_LIMIT - anchors.length));
  const retained = new Set([...anchors, ...recent]);
  return events.filter((event) => retained.has(event)).slice(-AI_JOB_TRACE_LIMIT);
}

function elapsedSinceJobStart(startedAt: string | null): number | undefined {
  if (!startedAt) return undefined;
  const timestamp = Date.parse(
    startedAt.includes('T') ? startedAt : `${startedAt.replace(' ', 'T')}Z`
  );
  return Number.isFinite(timestamp) ? Math.max(0, Date.now() - timestamp) : undefined;
}

/** Caller already owns the SQLite write transaction. */
function appendAiJobTraceEventInTransaction(
  db: SqlDb,
  jobId: string,
  claimGeneration: number,
  input: AiJobDiagnosticTraceInput
): boolean {
  if (!AI_JOB_TRACE_STAGES.has(input.stage)) return false;
  const row = db
    .prepare(
      `SELECT attempts, started_at, worker_trace_json FROM ai_jobs
       WHERE id = ? AND status = 'running' AND claim_generation = ?`
    )
    .get(jobId, claimGeneration) as
    { attempts: number; started_at: string | null; worker_trace_json: string | null } | undefined;
  if (!row) return false;

  const event: AiJobDiagnosticTraceEvent = {
    at: new Date().toISOString(),
    attempt: Math.max(0, Math.trunc(row.attempts)),
    claimGeneration,
    stage: input.stage,
    ...(safeAiJobTraceCode(input.code) ? { code: safeAiJobTraceCode(input.code) } : {}),
    ...(Number.isInteger(input.httpStatus) &&
    Number(input.httpStatus) >= 100 &&
    Number(input.httpStatus) <= 599
      ? { httpStatus: Number(input.httpStatus) }
      : {}),
    ...(typeof input.responseId === 'string' && /^resp_[A-Za-z0-9_-]{1,128}$/.test(input.responseId)
      ? { responseId: input.responseId }
      : {}),
    ...(Number.isSafeInteger(input.elapsedMs) && Number(input.elapsedMs) >= 0
      ? { elapsedMs: Math.min(Number(input.elapsedMs), 1_209_600_000) }
      : elapsedSinceJobStart(row.started_at) !== undefined
        ? { elapsedMs: elapsedSinceJobStart(row.started_at) }
        : {})
  };
  const existing = sanitizeAiJobDiagnosticTrace(row.worker_trace_json);
  const last = existing.at(-1);
  const coalesce =
    last?.claimGeneration === event.claimGeneration &&
    last.stage === event.stage &&
    AI_JOB_TRACE_COALESCED_STAGES.has(event.stage);
  const trace = boundAiJobDiagnosticTrace(
    coalesce ? [...existing.slice(0, -1), event] : [...existing, event]
  );
  return (
    db
      .prepare(
        `UPDATE ai_jobs SET worker_trace_json = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'running' AND claim_generation = ?`
      )
      .run(JSON.stringify(trace), jobId, claimGeneration).changes === 1
  );
}

function appendAiJobTraceEventBestEffortInTransaction(
  db: SqlDb,
  jobId: string,
  claimGeneration: number,
  input: AiJobDiagnosticTraceInput
): void {
  try {
    if (!appendAiJobTraceEventInTransaction(db, jobId, claimGeneration, input)) {
      console.warn('[AI queue] Job trace update was skipped', {
        jobId,
        claimGeneration,
        stage: AI_JOB_TRACE_STAGES.has(input.stage) ? input.stage : 'unknown',
        reason: 'TRACE_UPDATE_SKIPPED'
      });
    }
  } catch {
    console.error('[AI queue] Could not persist job trace', {
      jobId,
      claimGeneration,
      stage: AI_JOB_TRACE_STAGES.has(input.stage) ? input.stage : 'unknown',
      reason: 'TRACE_WRITE_FAILED'
    });
  }
}

function appendAiJobTraceEvent(
  db: SqlDb,
  jobId: string,
  claimGeneration: number,
  input: AiJobDiagnosticTraceInput
): boolean {
  try {
    const written = db
      .transaction(() => appendAiJobTraceEventInTransaction(db, jobId, claimGeneration, input))
      .immediate();
    if (!written) {
      console.warn('[AI queue] Job trace update was skipped', {
        jobId,
        claimGeneration,
        stage: AI_JOB_TRACE_STAGES.has(input.stage) ? input.stage : 'unknown',
        reason: 'TRACE_UPDATE_SKIPPED'
      });
    }
    return written;
  } catch {
    console.error('[AI queue] Could not persist job trace', {
      jobId,
      claimGeneration,
      stage: AI_JOB_TRACE_STAGES.has(input.stage) ? input.stage : 'unknown',
      reason: 'TRACE_WRITE_FAILED'
    });
    return false;
  }
}

type Trabajador = {
  temporizador: NodeJS.Timeout;
  despertador: NodeJS.Timeout | null;
  corriendo: Set<string>;
  señales: Map<string, AbortController>;
};

type AiRuntime<T = unknown> = {
  userId: string;
  householdId: string | null;
  configId: string | null;
  config: AiConfigRow | null;
  run: (
    config: AiConfigRow | null,
    signal: AbortSignal,
    jobId: string,
    claimGeneration: number
  ) => Promise<T>;
  failureCode?: (result: T) => string | null;
  payloadBytes: number;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
  settled: boolean;
  claimGeneration: number | null;
  removeExternalAbort?: () => void;
  retryWindowTimer?: NodeJS.Timeout;
  retryError?: unknown;
  retryFallback?: unknown;
  retryFallbackSet?: boolean;
};

export type AiJobHandle<T> = { id: string; result: Promise<T> };

type SubmitAiTask<T> = {
  db: SqlDb;
  userId: string;
  /** Optional stable id shared with a domain row created before the worker can claim the job. */
  id?: string;
  /** Explicit scope for durable work such as receipts; otherwise captured at admission. */
  householdId?: string | null;
  config: AiConfigRow | null;
  /** Null for an unsaved connection check: metadata is queued, credentials remain volatile. */
  configId?: string | null;
  kind: string;
  /** Short name of what it works on, shown in the AI activity; never the request itself. */
  subject?: string | null;
  run: (
    config: AiConfigRow | null,
    signal: AbortSignal,
    jobId: string,
    claimGeneration: number
  ) => Promise<T>;
  failureCode?: (result: T) => string | null;
  payloadBytes?: number;
  externalSignal?: AbortSignal;
};

let trabajador: Trabajador | null = null;
const trabajosEnMemoria = new Map<string, AiRuntime<any>>();
const BYTES_MAXIMOS_POR_USUARIO = 32 * 1024 * 1024;
const TRABAJOS_MAXIMOS_POR_USUARIO = 100;
const VENTANA_REINTENTO_MANUAL_MS = 5 * 60 * 1000;
/** Only photo searches keep their own result; any other caller is waiting for the failure to act. */
const SELF_STORED_KIND = 'product_image_search';
/** Nobody waits for these: they go last in their lane and never show as the user's own AI work. */
const BACKGROUND_PHOTO_KINDS = "('product_image_search', 'photo_generation')";

/** Coalesces local queue changes without polling SQLite on every short interval. */
function despertarWorker(): void {
  const estado = trabajador;
  if (!estado || estado.despertador) return;
  estado.despertador = setTimeout(() => {
    if (trabajador !== estado) return;
    estado.despertador = null;
    runWithHouseholdLogs(null, paso);
  }, 0);
  estado.despertador.unref?.();
}

function resolver<T>(runtime: AiRuntime<T>, value: T): void {
  if (runtime.settled) return;
  clearTimeout(runtime.retryWindowTimer);
  runtime.removeExternalAbort?.();
  runtime.settled = true;
  runtime.resolve(value);
}

function rechazar(runtime: AiRuntime, error: unknown): void {
  if (runtime.settled) return;
  clearTimeout(runtime.retryWindowTimer);
  runtime.removeExternalAbort?.();
  runtime.settled = true;
  runtime.reject(error);
}

function liberarRuntime(jobId: string, borrar: boolean): void {
  const runtime = trabajosEnMemoria.get(jobId);
  if (!runtime || !borrar) return;
  runtime.removeExternalAbort?.();
  trabajosEnMemoria.delete(jobId);
}

function maxIntentos(config: AiConfigRow | null, kind?: string): number {
  if (kind === 'connection_test') return 1;
  const retries = Number(config?.retry_attempts ?? 3);
  return (Number.isInteger(retries) && retries >= 0 ? Math.min(retries, 5) : 3) + 1;
}

function siguienteOrden(db: SqlDb, configId: string | null): number {
  const fila = db
    .prepare(
      `SELECT COALESCE(MAX(queue_order), -1) AS maximo FROM ai_jobs
        WHERE config_id IS ? AND status = 'queued'`
    )
    .get(configId) as { maximo: number };
  return fila.maximo + 1;
}

/**
 * Encola metadatos durables y mantiene la operación en RAM; los genéricos pierden su input al reiniciar.
 */
export function submitAiTask<T>(input: SubmitAiTask<T>): AiJobHandle<T> {
  const db = input.db;
  const householdId =
    input.householdId === undefined ? activeHouseholdId(db, input.userId) : input.householdId;
  const payloadBytes = Math.max(0, Math.trunc(input.payloadBytes ?? 0));
  const configId = input.configId === undefined ? (input.config?.id ?? null) : input.configId;
  const vivos = [...trabajosEnMemoria.values()].filter(
    (job) => job.userId === input.userId && job.configId === configId
  );
  const bytesVivos = vivos.reduce((total, job) => total + job.payloadBytes, 0);
  if (
    vivos.length >= TRABAJOS_MAXIMOS_POR_USUARIO ||
    bytesVivos + payloadBytes > BYTES_MAXIMOS_POR_USUARIO
  ) {
    throw new AiCallError(
      'PROVIDER',
      'La cola de IA está llena; inténtalo de nuevo más tarde',
      'QUEUE_CAPACITY'
    );
  }

  ensureWorker();
  const id = input.id ?? nanoid();
  const resolveRef: { current: (value: T) => void } = { current: () => undefined };
  const rejectRef: { current: (reason: unknown) => void } = { current: () => undefined };
  const result = new Promise<T>((resolve, reject) => {
    resolveRef.current = resolve;
    rejectRef.current = reject;
  });
  const runtime: AiRuntime<T> = {
    userId: input.userId,
    householdId,
    configId,
    config: input.config ? { ...input.config } : null,
    run: input.run,
    claimGeneration: null,
    failureCode: input.failureCode,
    payloadBytes,
    resolve: resolveRef.current,
    reject: rejectRef.current,
    settled: false
  };
  db.prepare(
    `INSERT INTO ai_jobs (id, user_id, household_id, config_id, kind, subject, status, max_attempts, queue_order)
     VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?)`
  ).run(
    id,
    input.userId,
    householdId,
    configId,
    input.kind.slice(0, 64),
    input.subject ?? null,
    maxIntentos(input.config, input.kind),
    siguienteOrden(db, configId)
  );
  trabajosEnMemoria.set(id, runtime);
  if (input.externalSignal) {
    const cancelar = () => void cancelarTrabajo(db, input.userId, configId ?? '', id);
    if (input.externalSignal.aborted) cancelar();
    else {
      input.externalSignal.addEventListener('abort', cancelar, { once: true });
      runtime.removeExternalAbort = () =>
        input.externalSignal?.removeEventListener('abort', cancelar);
    }
  }
  despertarWorker();
  return { id, result };
}

/** Cola pública para todos los callers de IA: captura una vez el proveedor/configuración activa. */
export function dispatchAI(
  userId: string,
  messages: AiMessage[],
  db: SqlDb,
  responseFormat: AiResponseFormat,
  kind: AiJobKind = 'recipe',
  _externalSignal?: AbortSignal,
  householdId?: string | null
): Promise<string> {
  // Callers with a captured household scope must never resolve configuration from a later
  // `users.household_id` selection; otherwise a switch while building the prompt can cross homes.
  const functionKey = aiFunctionForJobKind(kind);
  const config = functionKey
    ? householdId === undefined
      ? activeAiConfigForFunction(db, userId, functionKey)
      : activeAiConfigForFunctionInScope(db, userId, householdId, functionKey)
    : undefined;
  if (!config)
    return Promise.reject(new AiCallError('NO_CONFIG', 'No active AI configuration found'));
  const payloadBytes = Buffer.byteLength(
    JSON.stringify({ messages, response_format: responseFormat }),
    'utf8'
  );
  return submitAiTask({
    db,
    userId,
    householdId,
    config,
    kind,
    payloadBytes,
    run: (_fixedConfig, signal, jobId, claimGeneration) =>
      callAIWithConfig(
        config,
        messages,
        responseFormat,
        signal,
        aiJobRequestOptions(db, jobId, claimGeneration)
      )
  }).result;
}

export function dispatchAIStreaming(
  userId: string,
  messages: AiMessage[],
  db: SqlDb,
  onDelta: (text: string) => void,
  responseFormat: AiResponseFormat,
  _externalSignal: AbortSignal
): Promise<string> {
  const config = activeAiConfigForFunction(db, userId, 'shopping_pantry');
  if (!config)
    return Promise.reject(new AiCallError('NO_CONFIG', 'No active AI configuration found'));
  return submitAiTask({
    db,
    userId,
    config,
    kind: 'receipt',
    payloadBytes: Buffer.byteLength(
      JSON.stringify({ messages, response_format: responseFormat }),
      'utf8'
    ),
    run: (_fixedConfig, signal, jobId, claimGeneration) =>
      callAIStreamingWithConfig(
        config,
        messages,
        onDelta,
        responseFormat,
        signal,
        aiJobRequestOptions(db, jobId, claimGeneration)
      )
  }).result;
}

export function dispatchPingDeConexion(
  probe: { base_url: string; api_key: string; model: string; timeout?: number | null },
  context: { db: SqlDb; userId: string; config: AiConfigRow; configId: string | null }
): Promise<
  { ok: true; latency: number; message: string } | { ok: false; latency: number; error: string }
> {
  const jobId = nanoid();
  return submitAiTask({
    db: context.db,
    id: jobId,
    userId: context.userId,
    config: context.config,
    configId: context.configId,
    kind: 'connection_test',
    run: (_fixedConfig, signal, _jobId, claimGeneration) =>
      pingDeConexionTransport({
        ...probe,
        jobId,
        signal,
        onDiagnostic: (diagnostic) =>
          persistAiProviderDiagnostic(context.db, jobId, diagnostic, claimGeneration)
      }),
    failureCode: (result) => (result.ok ? null : 'PROVIDER')
  }).result;
}

const PROVIDER_FINAL_STAGES = new Set(['completed', 'failed', 'timed_out', 'cancelled']);

/**
 * Providers answer a repeated id with the stored answer, so it only repeats while none has arrived.
 */
export function providerRequestId(db: SqlDb, jobId: string): string {
  const row = db.prepare('SELECT provider_request FROM ai_jobs WHERE id = ?').get(jobId) as
    { provider_request: number } | undefined;
  return row?.provider_request ? `${jobId}-${row.provider_request}` : jobId;
}

/** What every queued request needs: its id, its diagnostics and a record of what was said. */
export function aiJobRequestOptions(
  db: SqlDb,
  jobId: string,
  claimGeneration: number
): AiProviderRequestOptions {
  return {
    jobId: providerRequestId(db, jobId),
    onDiagnostic: (diagnostic) =>
      persistAiProviderDiagnostic(db, jobId, diagnostic, claimGeneration),
    onRequest: (messages) => saveAiRequest(db, jobId, messages),
    onAnswer: (text) => saveAiAnswer(db, jobId, text)
  };
}

export function persistAiProviderDiagnostic(
  db: SqlDb,
  jobId: string,
  diagnostic: AiConnectionTestDiagnostic,
  claimGeneration: number
): void {
  const responseId =
    diagnostic.providerResponseId &&
    /^resp_[A-Za-z0-9_-]{1,128}$/.test(diagnostic.providerResponseId)
      ? diagnostic.providerResponseId
      : null;
  const transport =
    diagnostic.providerTransport === 'responses_background' ||
    diagnostic.providerTransport === 'chat_completions'
      ? diagnostic.providerTransport
      : null;
  const status =
    Number.isInteger(diagnostic.providerHttpStatus) &&
    Number(diagnostic.providerHttpStatus) >= 100 &&
    Number(diagnostic.providerHttpStatus) <= 599
      ? diagnostic.providerHttpStatus
      : null;
  const elapsedMs = Number.isSafeInteger(diagnostic.elapsedMs)
    ? Math.max(0, diagnostic.elapsedMs)
    : 0;
  const stage = new Set([
    'submitting',
    'queued',
    'polling',
    'completed',
    'failed',
    'timed_out',
    'cancelled'
  ]).has(diagnostic.diagnosticStage)
    ? diagnostic.diagnosticStage
    : 'failed';
  const providerError = sanitizeProviderErrorFields({
    type: diagnostic.providerErrorType,
    code: diagnostic.providerErrorCode,
    param: diagnostic.providerErrorParam
  });
  let updated = 0;
  try {
    updated = db
      .prepare(
        `UPDATE ai_jobs SET provider_response_id = ?, provider_transport = ?, provider_http_status = ?,
           provider_error_type = ?, provider_error_code = ?, provider_error_param = ?,
           elapsed_ms = ?, diagnostic_stage = ?, provider_request = provider_request + ?,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'running' AND claim_generation = ?`
      )
      .run(
        responseId,
        transport,
        status,
        providerError.type ?? null,
        providerError.code ?? null,
        providerError.param ?? null,
        elapsedMs,
        stage,
        status !== null && PROVIDER_FINAL_STAGES.has(stage) ? 1 : 0,
        jobId,
        claimGeneration
      ).changes;
  } catch {
    console.error('[AI queue] Could not persist provider diagnostic', {
      jobId,
      claimGeneration,
      stage,
      reason: 'DIAGNOSTIC_WRITE_FAILED'
    });
    return;
  }

  if (updated !== 1) {
    console.warn('[AI queue] Provider diagnostic ignored for stale job claim', {
      jobId,
      claimGeneration,
      stage,
      reason: 'STALE_CLAIM'
    });
    return;
  }

  const traceStage: Record<AiConnectionTestDiagnostic['diagnosticStage'], string> = {
    submitting: 'provider_submitting',
    queued: 'provider_queued',
    polling: 'provider_polling',
    completed: 'provider_completed',
    failed: 'provider_failed',
    timed_out: 'provider_timed_out',
    cancelled: 'provider_cancelled'
  };
  appendAiJobTraceEvent(db, jobId, claimGeneration, {
    stage: traceStage[diagnostic.diagnosticStage],
    code: providerError.code,
    httpStatus: status,
    responseId,
    elapsedMs
  });
}

/** Tickets keep their durable file/receipt reference while sharing the same provider scheduler. */
export function encolarTicket(db: SqlDb, userId: string, receiptId: string): string {
  const receipt = db
    .prepare('SELECT household_id FROM receipts WHERE id = ? AND user_id = ?')
    .get(receiptId, userId) as { household_id: string | null } | undefined;
  if (!receipt) throw new AiCallError('PROVIDER', 'Receipt not found', 'RECEIPT_NOT_FOUND');
  const householdId = receipt.household_id;
  const config =
    activeAiConfigForFunctionInScope(db, userId, householdId, 'shopping_pantry') ?? null;
  const id = nanoid();
  const configId = config?.id ?? null;
  db.prepare(
    `INSERT INTO ai_jobs
      (id, user_id, household_id, config_id, kind, receipt_id, status, max_attempts, queue_order)
     VALUES (?, ?, ?, ?, 'receipt', ?, 'queued', ?, ?)`
  ).run(
    id,
    userId,
    householdId,
    configId,
    receiptId,
    maxIntentos(config),
    siguienteOrden(db, configId)
  );
  ensureWorker();
  despertarWorker();
  return id;
}

/** Arranca la cola si no estaba arrancada (idempotente) y devuelve su estado. */
export function ensureWorker(): Trabajador {
  if (trabajador) return trabajador;
  barrerArranque();
  const estado: Trabajador = {
    temporizador: setInterval(
      () => runWithHouseholdLogs(null, paso),
      QUEUE_RECONCILIATION_INTERVAL_MS
    ),
    despertador: null,
    corriendo: new Set(),
    señales: new Map()
  };
  estado.temporizador.unref?.();
  trabajador = estado;
  // Recover durable receipt jobs on startup without waiting for the safety sweep.
  despertarWorker();
  return estado;
}

/** Stop the local worker (test/process teardown); active requests are aborted, never detached. */
export function stopWorker(): void {
  if (!trabajador) return;
  const estado = trabajador;
  clearInterval(estado.temporizador);
  if (estado.despertador) clearTimeout(estado.despertador);
  for (const controller of estado.señales.values()) controller.abort();
  for (const runtime of trabajosEnMemoria.values()) {
    rechazar(runtime, new AiCallError('PROVIDER', 'Queue worker stopped', 'CANCELLED'));
    clearTimeout(runtime.retryWindowTimer);
  }
  trabajador = null;
  trabajosEnMemoria.clear();
}

/** Reconciles restart-safe receipts; generic payloads cannot be restored from metadata alone. */
export function barrerArranque(db: SqlDb = getDatabase()): number {
  const info = db
    .prepare(
      `UPDATE ai_jobs SET status = 'queued', claim_generation = claim_generation + 1, updated_at = CURRENT_TIMESTAMP
       WHERE kind = 'receipt' AND status = 'running'`
    )
    .run();
  const genericos = db
    .prepare(`SELECT id FROM ai_jobs WHERE kind != 'receipt' AND status IN ('queued', 'running')`)
    .all() as { id: string }[];
  let inputsPerdidos = 0;
  for (const { id } of genericos) {
    if (trabajosEnMemoria.has(id)) continue;
    const fallo = db
      .prepare(
        `UPDATE ai_jobs SET status = 'failed', error_code = 'INPUT_EXPIRED', error_detail = NULL,
           finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status IN ('queued', 'running')`
      )
      .run(id);
    inputsPerdidos += fallo.changes;
  }
  // A saved provider test is not resumable: its request closure and response are volatile. Release
  // its durable lock on restart so the UI cannot remain stuck at `testing` forever.
  const pruebasInterrumpidas = db
    .prepare(
      `UPDATE ai_configs SET test_status = 'failed',
         test_error = 'La prueba se interrumpió al reiniciar el servidor.',
         last_tested = CURRENT_TIMESTAMP
       WHERE test_status = 'testing'`
    )
    .run();
  if (info.changes > 0) {
    db.prepare(
      `UPDATE receipts SET status = 'queued', updated_at = CURRENT_TIMESTAMP WHERE status = 'analyzing'`
    ).run();
  }
  return info.changes + inputsPerdidos + pruebasInterrumpidas.changes;
}

/** Máximo de trabajos IA en vuelo; `0` significa que no hay un límite configurado. */
export function concurrenciaDe(db: SqlDb, userId: string): number {
  const activa = activeAiConfig(db, userId);
  const tope = Number(activa?.concurrency ?? 0);
  if (tope === 0) return Number.POSITIVE_INFINITY;
  return Number.isInteger(tope) && tope > 0 ? Math.min(tope, 8) : 0;
}

/** Un paso del bucle: lanza trabajos hasta llenar la concurrencia de cada configuracion. */
function paso(): void {
  const estado = trabajador;
  if (!estado) return;
  let db: SqlDb;
  try {
    db = getDatabase();
    if (!db.open) return;
  } catch {
    return;
  }
  try {
    recuperarLeasesVencidas(db);
  } catch {
    console.error('[AI queue] Could not scan expired jobs');
  }
  const grupos = db
    .prepare(`SELECT DISTINCT config_id FROM ai_jobs WHERE status = 'queued' ORDER BY config_id`)
    .all() as { config_id: string | null }[];
  for (const { config_id: configId } of grupos) {
    const config = configId
      ? (db.prepare('SELECT * FROM ai_configs WHERE id = ?').get(configId) as
          AiConfigRow | undefined)
      : undefined;
    if (configId && !config) {
      const orphaned = db
        .prepare("SELECT id FROM ai_jobs WHERE config_id = ? AND status = 'queued'")
        .all(configId) as { id: string }[];
      db.prepare(
        `UPDATE ai_jobs SET status = 'stopped', error_code = 'CONFIG_UNAVAILABLE',
           finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE config_id = ? AND status = 'queued'`
      ).run(configId);
      db.prepare(
        `UPDATE receipts SET status = 'stopped', error_code = 'CONFIG_UNAVAILABLE',
           updated_at = CURRENT_TIMESTAMP
         WHERE id IN (SELECT receipt_id FROM ai_jobs WHERE config_id = ? AND status = 'stopped')
           AND status = 'queued'`
      ).run(configId);
      for (const { id } of orphaned) {
        const runtime = trabajosEnMemoria.get(id);
        if (!runtime) continue;
        rechazar(
          runtime,
          new AiCallError(
            'PROVIDER',
            'AI provider configuration is unavailable',
            'CONFIG_UNAVAILABLE'
          )
        );
        liberarRuntime(id, true);
      }
      continue;
    }

    const maximo = config ? limiteDe(config.concurrency) : configId ? 0 : 1;
    const enMarcha = (
      db
        .prepare("SELECT COUNT(*) AS n FROM ai_jobs WHERE config_id IS ? AND status = 'running'")
        .get(configId) as { n: number }
    ).n;
    const disponibles = maximo === Number.POSITIVE_INFINITY ? 100 : Math.max(0, maximo - enMarcha);
    if (disponibles === 0) continue;
    const enCola = db
      .prepare(
        `SELECT id, user_id, kind, receipt_id FROM ai_jobs WHERE status = 'queued' AND config_id IS ?
         ORDER BY kind IN ${BACKGROUND_PHOTO_KINDS}, queue_order, created_at, id LIMIT ?`
      )
      .all(configId, Math.min(100, disponibles)) as {
      id: string;
      user_id: string;
      kind: string;
      receipt_id: string | null;
    }[];
    for (const trabajo of enCola) {
      const durableReceipt = trabajo.kind === 'receipt' && Boolean(trabajo.receipt_id);
      // Generic payload closures exist only in this process. A different worker sharing SQLite
      // must never claim them and turn a live caller's job into INPUT_EXPIRED.
      if (!durableReceipt && !trabajosEnMemoria.has(trabajo.id)) continue;
      const runtime = trabajosEnMemoria.get(trabajo.id);
      const timeoutMs = runtime ? runtime.config?.timeout : config?.timeout;
      const claimGeneration = reclamarTrabajo(
        db,
        trabajo.id,
        aiJobLeaseSeconds(timeoutMs, trabajo.kind)
      );
      if (!claimGeneration) {
        const persisted = db.prepare('SELECT status FROM ai_jobs WHERE id = ?').get(trabajo.id) as
          { status: string } | undefined;
        const runtime = trabajosEnMemoria.get(trabajo.id);
        if (persisted?.status === 'stopped' && runtime) {
          rechazar(
            runtime,
            new AiCallError(
              'PROVIDER',
              'AI provider configuration is unavailable',
              'CONFIG_DISABLED'
            )
          );
          liberarRuntime(trabajo.id, true);
        }
        continue;
      }
      lanzar(db, trabajo.id, trabajo.user_id, claimGeneration);
    }
  }
}

function recuperarFalloWorker(
  db: SqlDb,
  jobId: string,
  userId: string,
  señal: AbortController,
  claimGeneration: number,
  error: unknown
): void {
  const nombreError = nombreErrorSeguro(error);
  let trabajo: { kind: string; receipt_id: string | null; config_id: string | null } | null = null;
  let persistenciaFallida = false;

  try {
    trabajo = db
      .transaction(() => {
        const fila = db
          .prepare(
            `SELECT kind, receipt_id, config_id FROM ai_jobs
             WHERE id = ? AND user_id = ? AND status = 'running' AND claim_generation = ?`
          )
          .get(jobId, userId, claimGeneration) as
          { kind: string; receipt_id: string | null; config_id: string | null } | undefined;
        if (!fila) return null;

        appendAiJobTraceEventBestEffortInTransaction(db, jobId, claimGeneration, {
          stage: 'worker_exception',
          code: 'WORKER_EXCEPTION'
        });

        const updated = db
          .prepare(
            `UPDATE ai_jobs SET status = 'failed', error_code = 'WORKER_EXCEPTION',
               error_detail = NULL, diagnostic_stage = 'failed', finished_at = CURRENT_TIMESTAMP,
               lease_until = NULL, updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND user_id = ? AND status = 'running' AND claim_generation = ?`
          )
          .run(jobId, userId, claimGeneration);
        if (!updated.changes) return null;

        if (fila.receipt_id) {
          db.prepare(
            `UPDATE receipts SET status = 'failed', error_code = 'WORKER_EXCEPTION',
               error_detail = NULL, updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND status IN ('queued', 'analyzing')`
          ).run(fila.receipt_id);
        }
        if (fila.kind === 'connection_test' && fila.config_id) {
          marcarTestConexionFallido(
            db,
            fila.config_id,
            jobId,
            'La ejecución interna del test falló antes de terminar.'
          );
        }
        return fila;
      })
      .immediate();
  } catch {
    persistenciaFallida = true;
    console.error('[AI queue] Could not persist worker failure', {
      jobId,
      claimGeneration,
      errorName: nombreError
    });
  }

  if (trabajo) {
    console.error('[AI queue] Worker failed before terminal state', {
      jobId,
      kind: trabajo.kind,
      claimGeneration,
      errorName: nombreError
    });
  }

  señal.abort();
  if (!trabajo && !persistenciaFallida) return;
  const runtime = trabajosEnMemoria.get(jobId);
  if (runtime?.claimGeneration === claimGeneration) {
    rechazar(
      runtime,
      new AiCallError('PROVIDER', 'AI worker failed unexpectedly', 'WORKER_EXCEPTION')
    );
    liberarRuntime(jobId, true);
  }
}

function nombreErrorSeguro(error: unknown): string {
  const name = error instanceof Error ? error.name : 'UnknownError';
  return /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(name) ? name : 'UnknownError';
}

function marcarTestConexionFallido(
  db: SqlDb,
  configId: string,
  jobId: string,
  testError: string
): void {
  const otraPruebaActiva = db
    .prepare(
      `SELECT 1 FROM ai_jobs WHERE config_id = ? AND id != ?
         AND kind = 'connection_test' AND status IN ('queued', 'running') LIMIT 1`
    )
    .get(configId, jobId);
  if (otraPruebaActiva) return;

  db.prepare(
    `UPDATE ai_configs SET test_status = 'failed', test_error = ?,
       test_started_at = NULL, last_tested = CURRENT_TIMESTAMP
     WHERE id = ? AND test_status = 'testing'`
  ).run(testError, configId);
}

function recuperarLeasesVencidas(db: SqlDb): number {
  const vencidos = db
    .prepare(
      `SELECT id, user_id, config_id, receipt_id, kind, claim_generation FROM ai_jobs
       WHERE status = 'running' AND (lease_until IS NULL OR lease_until <= CURRENT_TIMESTAMP)`
    )
    .all() as {
    id: string;
    user_id: string;
    config_id: string | null;
    receipt_id: string | null;
    kind: string;
    claim_generation: number | string;
  }[];

  let recuperados = 0;
  for (const job of vencidos) {
    const claimGeneration = normalizeClaimGeneration(job.claim_generation);
    if (claimGeneration === null) {
      console.error('[AI queue] Cannot recover job with invalid claim generation', {
        jobId: job.id,
        reason: 'INVALID_CLAIM_GENERATION'
      });
      continue;
    }
    let recuperado = false;
    try {
      recuperado = db
        .transaction(() => {
          appendAiJobTraceEventBestEffortInTransaction(db, job.id, claimGeneration, {
            stage: 'worker_stalled',
            code: 'WORKER_STALLED'
          });
          const updated = db
            .prepare(
              `UPDATE ai_jobs SET status = 'failed', error_code = 'WORKER_STALLED',
                 error_detail = NULL, diagnostic_stage = 'failed', finished_at = CURRENT_TIMESTAMP,
                 lease_until = NULL, updated_at = CURRENT_TIMESTAMP
               WHERE id = ? AND status = 'running' AND claim_generation = ?
                 AND (lease_until IS NULL OR lease_until <= CURRENT_TIMESTAMP)`
            )
            .run(job.id, claimGeneration);
          if (!updated.changes) return false;

          if (job.receipt_id) {
            db.prepare(
              `UPDATE receipts SET status = 'failed', error_code = 'WORKER_STALLED',
                 error_detail = NULL, updated_at = CURRENT_TIMESTAMP
               WHERE id = ? AND status IN ('queued', 'analyzing')`
            ).run(job.receipt_id);
          }
          if (job.kind === 'connection_test' && job.config_id) {
            marcarTestConexionFallido(
              db,
              job.config_id,
              job.id,
              'La ejecución superó el plazo interno del worker.'
            );
          }
          return true;
        })
        .immediate();
    } catch {
      console.error('[AI queue] Could not recover expired job', {
        jobId: job.id,
        claimGeneration
      });
      continue;
    }
    if (!recuperado) continue;

    recuperados += 1;
    const estado = trabajador;
    const señal = estado?.señales.get(job.id);
    señal?.abort();
    estado?.señales.delete(job.id);
    estado?.corriendo.delete(job.id);

    const runtime = trabajosEnMemoria.get(job.id);
    if (runtime?.claimGeneration === claimGeneration) {
      rechazar(runtime, new AiCallError('PROVIDER', 'AI worker lease expired', 'WORKER_STALLED'));
      liberarRuntime(job.id, true);
    }
    console.error('[AI queue] Recovered stalled job', {
      jobId: job.id,
      kind: job.kind,
      claimGeneration,
      reason: 'WORKER_STALLED'
    });
  }
  return recuperados;
}

function limiteDe(value: unknown): number {
  const tope = Number(value ?? 0);
  if (tope === 0) return Number.POSITIVE_INFINITY;
  return Number.isInteger(tope) && tope > 0 ? Math.min(tope, 8) : 0;
}

function esperarReintentoManual(
  db: SqlDb,
  jobId: string,
  runtime: AiRuntime,
  error: unknown,
  fallback?: unknown
): boolean {
  const config = runtime.configId
    ? (aiConfigForPinnedJob(db, runtime.configId, runtime.userId, runtime.householdId) as
        { concurrency: number | null } | undefined)
    : undefined;
  if (!config || limiteDe(config.concurrency) === Number.POSITIVE_INFINITY) return false;
  clearTimeout(runtime.retryWindowTimer);
  runtime.retryError = error;
  runtime.retryFallback = fallback;
  runtime.retryFallbackSet = fallback !== undefined;
  runtime.retryWindowTimer = setTimeout(() => {
    db.prepare(
      `UPDATE ai_jobs SET error_code = 'INPUT_EXPIRED', error_detail = NULL,
         updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'failed'`
    ).run(jobId);
    if (runtime.retryFallbackSet) resolver(runtime, runtime.retryFallback);
    else rechazar(runtime, runtime.retryError);
    trabajosEnMemoria.delete(jobId);
  }, VENTANA_REINTENTO_MANUAL_MS);
  runtime.retryWindowTimer.unref?.();
  return true;
}

/** Atomically enforces the provider cap inside this process's shared dispatcher. */
function reclamarTrabajo(db: SqlDb, jobId: string, leaseSeconds: number): number | null {
  return db
    .transaction(() => {
      const fila = db
        .prepare(
          "SELECT id, config_id, user_id, household_id, kind, claim_generation FROM ai_jobs WHERE id = ? AND status = 'queued'"
        )
        .get(jobId) as
        | {
            id: string;
            config_id: string | null;
            user_id: string;
            household_id: string | null;
            kind: string;
            claim_generation: number | string | null;
          }
        | undefined;
      if (!fila) return null;
      if (fila.config_id) {
        const config = aiConfigForPinnedJob(db, fila.config_id, fila.user_id, fila.household_id) as
          { concurrency: number | null; is_active: number } | undefined;
        if (!config) {
          db.prepare(
            `UPDATE ai_jobs SET status = 'stopped', error_code = 'CONFIG_UNAVAILABLE',
             finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'queued'`
          ).run(jobId);
          return null;
        }
        if (config.is_active !== 1 && fila.kind !== 'connection_test') {
          db.prepare(
            `UPDATE ai_jobs SET status = 'stopped', error_code = 'CONFIG_DISABLED',
             finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'queued'`
          ).run(jobId);
          return null;
        }
        const cap = limiteDe(config.concurrency);
        const activos = (
          db
            .prepare("SELECT COUNT(*) AS n FROM ai_jobs WHERE config_id = ? AND status = 'running'")
            .get(fila.config_id) as { n: number }
        ).n;
        if (cap !== Number.POSITIVE_INFINITY && activos >= cap) return null;
      }
      // Legacy queued rows may have NULL because the column was added to an older schema.
      // Treat that one state as the initial generation; active claims remain fail-closed.
      const previousClaimGeneration =
        fila.claim_generation === null ? 0 : normalizeClaimGeneration(fila.claim_generation);
      if (previousClaimGeneration === null) {
        console.error('[AI queue] Cannot claim job with invalid claim generation', {
          jobId,
          reason: 'INVALID_CLAIM_GENERATION'
        });
        return null;
      }
      const claimGeneration = previousClaimGeneration + 1;
      if (!Number.isSafeInteger(claimGeneration)) {
        console.error('[AI queue] Cannot claim job with exhausted claim generation', {
          jobId,
          reason: 'CLAIM_GENERATION_EXHAUSTED'
        });
        return null;
      }
      const changed = db
        .prepare(
          `UPDATE ai_jobs SET status = 'running', attempts = attempts + 1, claim_generation = ?,
           provider_response_id = NULL, provider_transport = NULL, provider_http_status = NULL,
           provider_error_type = NULL, provider_error_code = NULL, provider_error_param = NULL,
           elapsed_ms = NULL, diagnostic_stage = NULL,
           started_at = CURRENT_TIMESTAMP, lease_until = datetime('now', ?),
           updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'queued'`
        )
        .run(claimGeneration, `+${leaseSeconds} seconds`, jobId).changes;
      if (changed !== 1) return null;
      appendAiJobTraceEventBestEffortInTransaction(db, jobId, claimGeneration, {
        stage: 'worker_claimed'
      });
      return claimGeneration;
    })
    .immediate();
}

function lanzar(db: SqlDb, jobId: string, userId: string, claimGeneration: number): void {
  const job = db.prepare('SELECT household_id FROM ai_jobs WHERE id = ?').get(jobId) as
    { household_id: string | null } | undefined;
  runWithHouseholdLogs(job?.household_id ?? null, () =>
    lanzarEnSuHogar(db, jobId, userId, claimGeneration)
  );
}

function lanzarEnSuHogar(db: SqlDb, jobId: string, userId: string, claimGeneration: number): void {
  const estado = ensureWorker();
  estado.corriendo.add(jobId);
  const señal = new AbortController();
  estado.señales.set(jobId, señal);
  const runtime = trabajosEnMemoria.get(jobId);
  if (runtime) runtime.claimGeneration = claimGeneration;
  appendAiJobTraceEvent(db, jobId, claimGeneration, { stage: 'worker_started' });
  void correr(db, jobId, userId, señal, claimGeneration)
    .catch((error) => recuperarFalloWorker(db, jobId, userId, señal, claimGeneration, error))
    .finally(() => {
      if (estado.señales.get(jobId) === señal) {
        estado.corriendo.delete(jobId);
        estado.señales.delete(jobId);
      }
      if (trabajador === estado) despertarWorker();
    });
}

async function correr(
  db: SqlDb,
  jobId: string,
  userId: string,
  señal: AbortController,
  claimGeneration: number
): Promise<void> {
  const metadata = db
    .prepare(
      'SELECT kind, config_id, household_id, receipt_id, status, claim_generation FROM ai_jobs WHERE id = ?'
    )
    .get(jobId) as
    | {
        kind: string;
        config_id: string | null;
        household_id: string | null;
        receipt_id: string | null;
        status: string;
        claim_generation: number | string;
      }
    | undefined;
  const storedClaimGeneration = normalizeClaimGeneration(metadata?.claim_generation);
  if (metadata?.status !== 'running' || storedClaimGeneration !== claimGeneration) {
    console.warn('[AI queue] Worker claim is no longer active', {
      jobId,
      claimGeneration,
      status: metadata?.status ?? 'missing',
      currentGeneration: storedClaimGeneration
    });
    return;
  }
  if (metadata.kind !== 'receipt' || !metadata.receipt_id) {
    await correrTrabajoGenerico(
      db,
      jobId,
      metadata.config_id,
      metadata.household_id,
      metadata.kind,
      señal.signal,
      claimGeneration
    );
    return;
  }

  appendAiJobTraceEvent(db, jobId, claimGeneration, { stage: 'runtime_started' });
  const recibo = db
    .prepare(
      `SELECT r.* FROM receipts r JOIN ai_jobs j ON j.receipt_id = r.id
       WHERE j.id = ? AND r.household_id IS j.household_id`
    )
    .get(jobId) as
    | {
        id: string;
        household_id: string | null;
        file_url: string;
        file_kind: 'png' | 'jpeg' | 'webp' | 'pdf';
        extra_files: string;
        ai_output_language: 'es' | 'en';
        status: string;
      }
    | undefined;
  if (!recibo) {
    appendAiJobTraceEvent(db, jobId, claimGeneration, {
      stage: 'runtime_failed',
      code: 'RECEIPT_NOT_FOUND'
    });
    db.prepare(
      `UPDATE ai_jobs SET status = 'failed', error_code = 'RECEIPT_NOT_FOUND',
         finished_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'running' AND claim_generation = ?`
    ).run(jobId, claimGeneration);
    return;
  }
  const iniciado = db.transaction(() => {
    const vigente = db
      .prepare(`SELECT 1 FROM ai_jobs WHERE id = ? AND status = 'running' AND claim_generation = ?`)
      .get(jobId, claimGeneration);
    if (!vigente) return false;
    db.prepare(
      `UPDATE receipts SET status = 'analyzing', updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(recibo.id);
    // Una lectura que empieza, empieza limpia: las lineas de un intento anterior no se mezclan.
    db.prepare('DELETE FROM receipt_items WHERE receipt_id = ?').run(recibo.id);
    return true;
  })();
  if (!iniciado) return;

  try {
    const configuracion = metadata.config_id
      ? (aiConfigForPinnedJob(db, metadata.config_id, userId, metadata.household_id) as
          AiConfigRow | undefined)
      : undefined;
    if (!configuracion)
      throw new AiCallError('NO_CONFIG', 'No AI configuration was pinned to this job');

    const paginas = ficherosDeTicket(recibo);
    const ticketParts = paginas.map(({ url, kind }, indice): AiMessagePart => {
      const fichero = leerTicket(url);
      if (!fichero)
        throw new AiCallError(
          'PROVIDER',
          'El fichero del ticket ya no esta en el servidor',
          'FILE_MISSING'
        );
      const datos = fichero.toString('base64');
      return kind === 'pdf'
        ? {
            type: 'file',
            file: {
              filename: indice === 0 ? 'ticket.pdf' : `ticket-${indice + 1}.pdf`,
              file_data: `data:application/pdf;base64,${datos}`
            }
          }
        : {
            type: 'image_url',
            image_url: { url: `data:image/${kind};base64,${datos}`, detail: 'high' }
          };
    });

    const inventarioJson = buildInventarioJson(inventarioDeLaCasa(db, userId, recibo.household_id));
    const { system, user } = buildTicketPrompt({
      esPdf: recibo.file_kind === 'pdf',
      paginas: paginas.length,
      language: recibo.ai_output_language === 'en' ? 'en' : 'es'
    });
    const inventarioPart: AiMessagePart = {
      type: 'file',
      file: {
        filename: 'inventario.json',
        file_data: `data:application/json;base64,${Buffer.from(inventarioJson, 'utf8').toString('base64')}`
      }
    };
    const contenido: AiMessagePart[] = [
      { type: 'text', text: user },
      ...ticketParts,
      inventarioPart
    ];

    const mensajes: AiMessage[] = [
      { role: 'system', content: system },
      { role: 'user', content: contenido }
    ];
    const respuesta = await callAIWithConfig(
      configuracion,
      mensajes,
      RECEIPT_RESPONSE_FORMAT,
      señal.signal,
      aiJobRequestOptions(db, jobId, claimGeneration)
    );

    const validado = ticketAnswerSchema.safeParse(extractJsonObject(respuesta));
    if (!validado.success) {
      throw new AiCallError(
        'BAD_JSON',
        'La respuesta del modelo no cuadra con lo que se le pidio',
        JSON.stringify(validado.error.issues.slice(0, 4))
      );
    }

    const direccionIA = normalizeStoreAddress(validado.data.storeAddress ?? '') || null;
    const ubicacionManual = db
      .prepare('SELECT store_address_manual FROM receipts WHERE id = ?')
      .get(recibo.id) as { store_address_manual?: number } | undefined;
    const ubicacionGeocodificada =
      direccionIA && ubicacionManual?.store_address_manual !== 1
        ? await storeGeocoder.geocode(direccionIA)
        : null;

    // Solo se persiste el objeto completo después de validar el esquema y el job vigente.
    db.transaction(() => {
      const sigueActivo = db
        .prepare(
          "SELECT 1 AS activo FROM ai_jobs WHERE id = ? AND status = 'running' AND claim_generation = ?"
        )
        .get(jobId, claimGeneration);
      if (!sigueActivo) return;
      db.prepare('DELETE FROM receipt_items WHERE receipt_id = ?').run(recibo.id);
      let posicion = 0;
      const categoriasCreadas = new Set<string>();
      for (const linea of deduplicateTicketLines(validado.data.lines, validado.data.totalMinor)) {
        const lineaNormalizada = linea as unknown as Record<string, unknown>;
        const category = resolverCategoriaTicket(
          db,
          userId,
          recibo.household_id,
          lineaNormalizada,
          categoriasCreadas
        );
        insertarLinea(db, recibo.id, { ...lineaNormalizada, category }, posicion);
        posicion += 1;
      }

      const tienda = validado.data.store?.trim() || null;
      db.prepare(
        `UPDATE receipts SET status = 'review',
           store = CASE WHEN store_manual = 1 THEN store ELSE ? END,
           store_address = CASE WHEN store_address_manual = 1 THEN store_address ELSE ? END,
           store_latitude = CASE WHEN store_address_manual = 1 THEN store_latitude ELSE ? END,
           store_longitude = CASE WHEN store_address_manual = 1 THEN store_longitude ELSE ? END,
           store_attribution = CASE WHEN store_address_manual = 1 THEN store_attribution ELSE ? END,
           store_attribution_url = CASE WHEN store_address_manual = 1 THEN store_attribution_url ELSE ? END,
           purchase_date = CASE WHEN purchase_date_manual = 1 THEN purchase_date ELSE ? END,
           currency = ?, total_minor = ?,
           warnings = ?, error_code = NULL, error_detail = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'analyzing'`
      ).run(
        tienda,
        direccionIA,
        ubicacionGeocodificada?.status === 'resolved' ? ubicacionGeocodificada.latitude : null,
        ubicacionGeocodificada?.status === 'resolved' ? ubicacionGeocodificada.longitude : null,
        ubicacionGeocodificada?.status === 'resolved'
          ? ubicacionGeocodificada.attribution.text
          : null,
        ubicacionGeocodificada?.status === 'resolved'
          ? ubicacionGeocodificada.attribution.url
          : null,
        validado.data.purchaseDate && !isFuturePurchaseDate(validado.data.purchaseDate)
          ? validado.data.purchaseDate
          : null,
        validado.data.currency ?? 'EUR',
        validado.data.totalMinor ?? null,
        JSON.stringify(validado.data.warnings ?? []),
        recibo.id
      );
      appendAiJobTraceEventBestEffortInTransaction(db, jobId, claimGeneration, {
        stage: 'runtime_finished'
      });
      const tiendaFinal = db
        .prepare(
          `SELECT store, store_address, store_latitude, store_longitude,
                  store_attribution, store_attribution_url
           FROM receipts WHERE id = ?`
        )
        .get(recibo.id) as
        | {
            store: string | null;
            store_address: string | null;
            store_latitude: number | null;
            store_longitude: number | null;
            store_attribution: string | null;
            store_attribution_url: string | null;
          }
        | undefined;
      const storeId = tiendaFinal?.store
        ? registrarTienda(db, userId, tiendaFinal.store, recibo.household_id, {
            address: tiendaFinal.store_address,
            latitude: tiendaFinal.store_latitude,
            longitude: tiendaFinal.store_longitude,
            attribution: {
              text: tiendaFinal.store_attribution ?? '',
              url: tiendaFinal.store_attribution_url ?? ''
            }
          })
        : null;
      db.prepare('UPDATE receipts SET store_id = ? WHERE id = ?').run(storeId, recibo.id);
      db.prepare(
        `UPDATE ai_jobs SET status = 'done', finished_at = CURRENT_TIMESTAMP, lease_until = NULL
         WHERE id = ? AND status = 'running' AND claim_generation = ?`
      ).run(jobId, claimGeneration);
    })();
  } catch (error) {
    const cancelado = señal.signal.aborted;
    const ficheroAusente = error instanceof AiCallError && error.detail === 'FILE_MISSING';
    const codigo = cancelado
      ? 'CANCELLED'
      : ficheroAusente
        ? 'FILE_MISSING'
        : error instanceof AiCallError
          ? error.code
          : 'PROVIDER';
    appendAiJobTraceEvent(db, jobId, claimGeneration, {
      stage: 'runtime_failed',
      code: ficheroAusente ? 'FILE_MISSING' : codigo
    });
    const detalle = cancelado
      ? 'Parado por la persona'
      : String((error as Error)?.message ?? error).slice(0, 300);
    const fila = db
      .prepare(
        "SELECT attempts, max_attempts, receipt_id, config_id FROM ai_jobs WHERE id = ? AND status = 'running' AND claim_generation = ?"
      )
      .get(jobId, claimGeneration) as
      | {
          attempts: number;
          max_attempts: number;
          receipt_id: string | null;
          config_id: string | null;
        }
      | undefined;
    const reintentosQuedan =
      !!fila &&
      !cancelado &&
      fila.attempts < fila.max_attempts &&
      codigo !== 'BAD_JSON' &&
      codigo !== 'NO_CONFIG' &&
      codigo !== 'FILE_MISSING' &&
      !(error instanceof AiCallError && !error.retryable);
    const actualizado = db
      .prepare(
        `UPDATE ai_jobs SET status = ?, error_code = ?, error_detail = ?, updated_at = CURRENT_TIMESTAMP,
         finished_at = ${reintentosQuedan ? 'NULL' : 'CURRENT_TIMESTAMP'}, lease_until = NULL,
         queue_order = CASE WHEN ? = 'queued' THEN ? ELSE queue_order END
       WHERE id = ? AND status = 'running' AND claim_generation = ?`
      )
      .run(
        reintentosQuedan ? 'queued' : 'failed',
        codigo,
        detalle,
        reintentosQuedan ? 'queued' : 'failed',
        siguienteOrden(db, fila?.config_id ?? null),
        jobId,
        claimGeneration
      );
    if (actualizado.changes > 0 && fila?.receipt_id) {
      db.prepare(
        `UPDATE receipts SET status = ?, error_code = ?, error_detail = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
      ).run(
        reintentosQuedan ? 'queued' : cancelado ? 'stopped' : 'failed',
        codigo,
        detalle,
        fila.receipt_id
      );
    }
  }
}

async function correrTrabajoGenerico(
  db: SqlDb,
  jobId: string,
  configId: string | null,
  householdId: string | null,
  kind: string,
  signal: AbortSignal,
  claimGeneration: number
): Promise<void> {
  const runtime = trabajosEnMemoria.get(jobId);
  if (!runtime) {
    appendAiJobTraceEvent(db, jobId, claimGeneration, {
      stage: 'worker_runtime_missing',
      code: 'INPUT_EXPIRED'
    });
    db.prepare(
      `UPDATE ai_jobs SET status = 'failed', error_code = 'INPUT_EXPIRED', error_detail = NULL,
         finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'running' AND claim_generation = ?`
    ).run(jobId, claimGeneration);
    return;
  }
  if (runtime.configId !== configId || runtime.householdId !== householdId) {
    appendAiJobTraceEvent(db, jobId, claimGeneration, {
      stage: 'worker_scope_mismatch',
      code: 'JOB_SCOPE_MISMATCH'
    });
    db.prepare(
      `UPDATE ai_jobs SET status = 'failed', error_code = 'JOB_SCOPE_MISMATCH', error_detail = NULL,
         finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'running' AND claim_generation = ?`
    ).run(jobId, claimGeneration);
    rechazar(runtime, new AiCallError('PROVIDER', 'AI job scope changed', 'JOB_SCOPE_MISMATCH'));
    liberarRuntime(jobId, true);
    return;
  }
  const row = db
    .prepare('SELECT attempts, max_attempts, status, claim_generation FROM ai_jobs WHERE id = ?')
    .get(jobId) as
    | {
        attempts: number;
        max_attempts: number;
        status: string;
        claim_generation: number | string;
      }
    | undefined;
  const storedClaimGeneration = normalizeClaimGeneration(row?.claim_generation);
  if (!row || row.status !== 'running' || storedClaimGeneration !== claimGeneration) {
    console.warn('[AI queue] Runtime did not start for an inactive job claim', {
      jobId,
      claimGeneration,
      status: row?.status ?? 'missing',
      currentGeneration: storedClaimGeneration,
      reason: 'CLAIM_NOT_ACTIVE'
    });
    return;
  }

  try {
    appendAiJobTraceEvent(db, jobId, claimGeneration, { stage: 'runtime_started' });
    const result = await runtime.run(runtime.config, signal, jobId, claimGeneration);
    const vigente = db
      .prepare('SELECT status, claim_generation FROM ai_jobs WHERE id = ?')
      .get(jobId) as { status: string; claim_generation: number | string } | undefined;
    if (normalizeClaimGeneration(vigente?.claim_generation) !== claimGeneration) return;
    if (signal.aborted || vigente?.status !== 'running') {
      rechazar(runtime, new AiCallError('PROVIDER', 'AI job cancelled', 'CANCELLED'));
      liberarRuntime(jobId, true);
      return;
    }

    const errorCode = runtime.failureCode?.(result) ?? null;
    appendAiJobTraceEvent(db, jobId, claimGeneration, {
      stage: 'runtime_finished',
      code: errorCode ?? undefined
    });
    if (errorCode && row.attempts < row.max_attempts) {
      db.prepare(
        `UPDATE ai_jobs SET status = 'queued', error_code = NULL, error_detail = NULL,
           queue_order = ?, lease_until = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'running' AND claim_generation = ?`
      ).run(siguienteOrden(db, configId), jobId, claimGeneration);
      return;
    }

    const status = errorCode ? 'failed' : 'done';
    const finalizado = db
      .prepare(
        `UPDATE ai_jobs SET status = ?, error_code = ?, error_detail = NULL,
         finished_at = CURRENT_TIMESTAMP, lease_until = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'running' AND claim_generation = ?`
      )
      .run(status, errorCode, jobId, claimGeneration);
    if (!finalizado.changes) return;
    if (!errorCode) {
      resolver(runtime, result);
      liberarRuntime(jobId, true);
    } else if (
      kind !== SELF_STORED_KIND ||
      !esperarReintentoManual(db, jobId, runtime, null, result)
    ) {
      resolver(runtime, result);
      liberarRuntime(jobId, true);
    }
  } catch (error) {
    const vigente = db
      .prepare('SELECT status, claim_generation FROM ai_jobs WHERE id = ?')
      .get(jobId) as { status: string; claim_generation: number | string } | undefined;
    if (normalizeClaimGeneration(vigente?.claim_generation) !== claimGeneration) return;
    if (signal.aborted || vigente?.status !== 'running') {
      rechazar(runtime, error);
      liberarRuntime(jobId, true);
      return;
    }

    const errorCode = error instanceof AiCallError ? error.code : 'PROVIDER';
    appendAiJobTraceEvent(db, jobId, claimGeneration, {
      stage: 'runtime_failed',
      code: errorCode
    });
    const reintentable =
      errorCode !== 'NO_CONFIG' &&
      errorCode !== 'BAD_JSON' &&
      !(error instanceof AiCallError && !error.retryable) &&
      !(error instanceof AiCallError && error.detail === 'BACKGROUND_UNSUPPORTED');
    if (kind !== 'connection_test' && reintentable && row.attempts < row.max_attempts) {
      db.prepare(
        `UPDATE ai_jobs SET status = 'queued', error_code = NULL, error_detail = NULL,
           queue_order = ?, lease_until = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'running' AND claim_generation = ?`
      ).run(siguienteOrden(db, configId), jobId, claimGeneration);
      return;
    }
    db.prepare(
      `UPDATE ai_jobs SET status = 'failed', error_code = ?, error_detail = NULL,
         finished_at = CURRENT_TIMESTAMP, lease_until = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'running' AND claim_generation = ?`
    ).run(errorCode, jobId, claimGeneration);
    const permanentProviderClientError =
      error instanceof AiCallError &&
      error.code === 'PROVIDER' &&
      isPermanentProviderClientError(error.providerHttpStatus);
    if (
      kind !== SELF_STORED_KIND ||
      permanentProviderClientError ||
      !esperarReintentoManual(db, jobId, runtime, error)
    ) {
      rechazar(runtime, error);
      liberarRuntime(jobId, true);
    }
  }
}

function insertarLinea(
  db: SqlDb,
  receiptId: string,
  linea: Record<string, unknown>,
  posicion: number
): void {
  const nombre = String(linea.name ?? '').trim();
  if (!nombre) return;
  const cantidad = Number(linea.quantity);
  const precio =
    linea.priceMinor === null || linea.priceMinor === undefined ? null : Number(linea.priceMinor);
  const oferta = (linea.offer ?? null) as { buy?: number; take?: number } | null;
  const descuento = (linea.discount ?? null) as {
    kind?: 'amount' | 'percent';
    valueMinor?: number | null;
    percentBps?: number | null;
    units?: number | null;
  } | null;
  db.prepare(
    `INSERT INTO receipt_items
       (id, receipt_id, name, quantity, unit, category, price_minor, offer_buy, offer_take,
        discount_kind, discount_value_minor, discount_percent_bps, discount_units,
        note, confidence, position, product_proposal)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    nanoid(),
    receiptId,
    nombre,
    Number.isFinite(cantidad) && cantidad > 0 ? cantidad : 1,
    linea.unit ? String(linea.unit) : null,
    linea.category ? String(linea.category).trim().slice(0, 64) || 'other' : 'other',
    Number.isFinite(precio as number) && (precio as number) >= 0
      ? Math.trunc(precio as number)
      : null,
    oferta?.buy ?? null,
    oferta?.take ?? null,
    descuento?.kind ?? null,
    descuento?.kind === 'amount' ? (descuento.valueMinor ?? null) : null,
    descuento?.kind === 'percent' ? (descuento.percentBps ?? null) : null,
    descuento?.units ?? null,
    linea.note ? String(linea.note) : null,
    Number.isFinite(Number(linea.confidence)) ? Number(linea.confidence) : null,
    posicion,
    linea.product ? JSON.stringify(linea.product) : null
  );
}

/** El «inventario.json» de la casa: tiendas, categorias de la despensa y sus productos. */
/** Rescate determinista de familias no alimentarias que OCR/abreviaturas suelen dejar como «other». */
function categoriaReconociblePorNombre(nombre: unknown): string | null {
  if (typeof nombre !== 'string') return null;
  const normalizado = nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

  if (
    /\b(?:aloe|hidratante|dent(?:al|ifrico|ifrica)?|colgate|champu|shampoo|desodorante|desmaquillante|limpiador facial|nivea|jabon)\b/u.test(
      normalizado
    ) ||
    /\b(?:crema|gel)\s+(?:facial|hidratante|corporal|de manos|solar|de ducha|aloe)\b/u.test(
      normalizado
    ) ||
    /\bpasta\s+dental\b/u.test(normalizado)
  ) {
    return 'Cuidado personal';
  }
  if (
    /\b(?:detergente|lejia|suavizante|lavavajillas|limpiador|limpieza|desengrasante|limpiacristales|fregasuelos|estropajo|bayeta)\b/u.test(
      normalizado
    )
  ) {
    return 'Limpieza del hogar';
  }
  if (
    /\b(?:papel higienico|papel de cocina|servilleta|servilletas|panuelo|panuelos|kleenex|celulosa)\b/u.test(
      normalizado
    ) ||
    /\brollo\s+(?:multi|(?:de\s+)?cocina)\b/u.test(normalizado)
  ) {
    return 'Papel y desechables';
  }
  if (isBakeryProduct(nombre)) return 'Panadería';
  return null;
}

function crearCategoriaTicketSiCabe(
  db: SqlDb,
  scope: { userId: string; householdId: string | null },
  propuesta: string,
  categoriasCreadas: Set<string>
): string {
  // Algunos modelos devuelven una clave legible por máquina; conviértela en etiqueta sencilla.
  const nombre = propuesta.replace(/[_-]+/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (nombre.length < 3 || nombre.length > 64 || !/\p{L}/u.test(nombre)) return 'other';

  const clave = pantryCategoryKey(nombre);
  if (clave === 'other' || clave === 'otros') return 'other';
  const existente = findCategoryByNameOrKey(db, scope, clave);
  if (existente) return existente.key;
  if (categoriasCreadas.has(clave)) return clave;
  if (categoriasCreadas.size >= MAX_NEW_RECEIPT_CATEGORIES) return 'other';

  try {
    const creada = createCategory(db, {
      ...scope,
      name: nombre,
      idFactory: () => `pcat-${nanoid()}`
    });
    categoriasCreadas.add(creada.key);
    return creada.key;
  } catch (error) {
    // Una propuesta mal formada no debe hacer fallar el resto del ticket.
    if (error instanceof RangeError) return 'other';
    throw error;
  }
}

/**
 * Resuelve la salida IA contra el catálogo del hogar. Una categoría explícita válida prevalece;
 * si el modelo devuelve «other»/desconocida para una familia reconocible, el servidor la crea.
 */
function resolverCategoriaTicket(
  db: SqlDb,
  userId: string,
  householdId: string | null,
  linea: Record<string, unknown>,
  categoriasCreadas: Set<string>
): string {
  const propuesta = typeof linea.category === 'string' ? linea.category.trim() : '';
  const scope = { userId, householdId };
  const claveLiteral = propuesta ? pantryCategoryKey(propuesta) : '';
  const existente = claveLiteral ? findCategoryByNameOrKey(db, scope, claveLiteral) : undefined;
  const propuestaReservada = claveLiteral === 'other' || claveLiteral === 'otros';

  if (existente?.key === 'grains' && isBakeryProduct(String(linea.name ?? ''))) {
    return findCategoryByNameOrKey(db, scope, 'Panadería')?.key ?? existente.key;
  }
  if (existente && existente.key !== 'other') return existente.key;
  if (linea.createCategory === true && propuesta && !propuestaReservada) {
    return crearCategoriaTicketSiCabe(db, scope, propuesta, categoriasCreadas);
  }

  const sugerida = categoriaReconociblePorNombre(linea.name);
  if (sugerida) return crearCategoriaTicketSiCabe(db, scope, sugerida, categoriasCreadas);

  if (linea.createCategory === true && propuesta) {
    return crearCategoriaTicketSiCabe(db, scope, propuesta, categoriasCreadas);
  }
  return existente?.key ?? 'other';
}

export function inventarioDeLaCasa(
  db: SqlDb,
  userId: string,
  householdId = activeHouseholdId(db, userId)
): InventarioParaPrompt {
  ensureDefaultCategories(db, userId, householdId);

  const tiendas = (
    db
      .prepare(
        `SELECT DISTINCT name FROM stores
           WHERE household_id = ? OR (household_id IS NULL AND user_id = ?)
         UNION SELECT DISTINCT store AS name FROM shopping_lists
           WHERE (household_id = ? OR (household_id IS NULL AND user_id = ?))
             AND store IS NOT NULL AND TRIM(store) <> ''
         ORDER BY name LIMIT 200`
      )
      .all(householdId, userId, householdId, userId) as { name: string }[]
  ).map((fila) => fila.name);

  const categorias = (
    db
      .prepare(
        `SELECT key, name, parent_key FROM pantry_categories
         WHERE household_id = ? OR (household_id IS NULL AND user_id = ?)
         ORDER BY position`
      )
      .all(householdId, userId) as { key: string; name: string; parent_key: string | null }[]
  ).map((fila) => ({ clave: fila.key, nombre: fila.name, padre: fila.parent_key }));

  const productos = (
    db
      .prepare(
        `SELECT name, category, unit FROM ingredients
         WHERE household_id = ? OR (household_id IS NULL AND user_id = ?)
         ORDER BY name`
      )
      .all(householdId, userId) as { name: string; category: string; unit: string }[]
  ).map((fila) => ({ categoria: fila.category, nombre: fila.name, unidad: fila.unit }));

  return {
    tiendas,
    categorias,
    productos,
    productosGenericos: listProductNames(db, userId, householdId)
  };
}

/** Registrar una tienda que no existe: la deteccion de un ticket la deja escrita. */
export function registrarTienda(
  db: SqlDb,
  userId: string,
  nombre: string,
  householdId = activeHouseholdId(db, userId),
  location?: {
    address?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    attribution?: StoreGeocodeResult['attribution'] | null;
  }
): string | null {
  const limpia = nombre.trim().replace(/\s+/gu, ' ');
  if (!limpia) return null;
  const address = normalizeStoreAddress(location?.address ?? '') || null;
  const normalizedAddress = address?.toLocaleLowerCase('es-ES') ?? null;
  const validCoordinates =
    address !== null &&
    Number.isFinite(location?.latitude) &&
    Number.isFinite(location?.longitude) &&
    Number(location?.latitude) >= -90 &&
    Number(location?.latitude) <= 90 &&
    Number(location?.longitude) >= -180 &&
    Number(location?.longitude) <= 180;
  const latitude = validCoordinates ? Number(location!.latitude) : null;
  const longitude = validCoordinates ? Number(location!.longitude) : null;
  const attribution = validCoordinates ? (location?.attribution?.text ?? null) : null;
  const attributionUrl = validCoordinates ? (location?.attribution?.url ?? null) : null;
  const ya = findStore(
    db
      .prepare(
        `SELECT id, name, address, latitude, longitude FROM stores
         WHERE household_id = ? OR (household_id IS NULL AND user_id = ?)
         ORDER BY created_at, id`
      )
      .all(householdId, userId) as {
      id: string;
      name: string;
      address: string | null;
      latitude: number | null;
      longitude: number | null;
    }[],
    limpia,
    address
  );
  if (ya) {
    db.prepare(
      `UPDATE stores SET
         address = COALESCE(?, address),
         latitude = COALESCE(?, latitude),
         longitude = COALESCE(?, longitude),
         attribution = COALESCE(?, attribution),
         attribution_url = COALESCE(?, attribution_url)
       WHERE id = ? AND user_id = ?
         AND (household_id = ? OR (household_id IS NULL AND user_id = ?))`
    ).run(
      address,
      latitude,
      longitude,
      attribution,
      attributionUrl,
      ya.id,
      userId,
      householdId,
      userId
    );
    return ya.id;
  }
  const id = randomUUID();
  db.prepare(
    `INSERT INTO stores
       (id, user_id, household_id, name, address, normalized_address, latitude, longitude, attribution, attribution_url)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    userId,
    householdId,
    limpia,
    address,
    normalizedAddress,
    latitude,
    longitude,
    attribution,
    attributionUrl
  );
  return id;
}

export type AiQueueJobDto = {
  id: string;
  configId: string;
  kind: string;
  status: 'queued' | 'running' | 'failed';
  attempts: number;
  maxAttempts: number;
  error: string | null;
  retryable: boolean;
  createdAt: string;
  queueOrder: number;
  providerResponseId: string | null;
  providerTransport: 'responses_background' | 'chat_completions' | null;
  providerHttpStatus: number | null;
  providerErrorType: ReturnType<typeof sanitizeProviderErrorFields>['type'] | null;
  providerErrorCode: ReturnType<typeof sanitizeProviderErrorFields>['code'] | null;
  providerErrorParam: ReturnType<typeof sanitizeProviderErrorFields>['param'] | null;
  elapsedMs: number | null;
  diagnosticStage: AiConnectionTestDiagnostic['diagnosticStage'] | null;
  diagnosticTrace: AiJobDiagnosticTraceEvent[];
};

export type AiActiveJobDto = {
  id: string;
  kind: string;
  status: 'queued' | 'running';
  createdAt: string;
  startedAt: string | null;
};

/** User-scoped activity indicator DTO; intentionally omits provider and payload diagnostics. */
export function activeAiJobsForUser(db: SqlDb, userId: string): AiActiveJobDto[] {
  const rows = db
    .prepare(
      `SELECT id, kind, status, created_at, started_at FROM ai_jobs
       WHERE user_id = ? AND status IN ('queued', 'running') AND kind NOT IN ${BACKGROUND_PHOTO_KINDS}
       ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END, created_at, id`
    )
    .all(userId) as Array<{
    id: string;
    kind: string;
    status: 'queued' | 'running';
    created_at: string;
    started_at: string | null;
  }>;

  const jobs = rows.map(({ id, kind, status, created_at, started_at }) => ({
    id,
    kind,
    status,
    createdAt: created_at,
    startedAt: started_at
  }));

  // Planning automation has its own durable ledger instead of `ai_jobs`. Include only active
  // runs in households where the caller is still an active member; this keeps retry/scheduled
  // work visible after closing the initiating tab without exposing another household's state.
  const automationRuns = db
    .prepare(
      `SELECT runs.id, runs.created_at FROM household_planning_automation_runs runs
       JOIN household_members members ON members.household_id = runs.household_id
       WHERE members.user_id = ? AND members.is_active = 1 AND runs.status = 'in_progress'
       ORDER BY runs.created_at, runs.id`
    )
    .all(userId) as Array<{ id: string; created_at: string }>;
  jobs.push(
    ...automationRuns.map(({ id, created_at }) => ({
      id: `planning-automation:${id}`,
      kind: 'household_automation',
      status: 'running' as const,
      createdAt: created_at,
      startedAt: created_at
    }))
  );
  return jobs.sort(
    (left, right) =>
      Number(right.status === 'running') - Number(left.status === 'running') ||
      left.createdAt.localeCompare(right.createdAt) ||
      left.id.localeCompare(right.id)
  );
}

/** DTO whitelist: no key, prompts, attachments, result, or provider error body. */
export function queueForConfig(db: SqlDb, userId: string, configId: string): AiQueueJobDto[] {
  const scope = aiConfigScopeForUser(db, userId);
  const config = aiConfigByIdInScope(db, configId, scope) as
    { is_active: number; concurrency: number | null } | undefined;
  if (!config) return [];
  const managerEnabled =
    config?.is_active === 1 &&
    limiteDe(config.concurrency) !== Number.POSITIVE_INFINITY &&
    Number(config.concurrency ?? 0) > 0;
  return (
    db
      .prepare(
        `SELECT id, config_id, kind, status, attempts, max_attempts, error_code, created_at, queue_order,
           provider_response_id, provider_transport, provider_http_status, provider_error_type,
           provider_error_code, provider_error_param, elapsed_ms, diagnostic_stage, worker_trace_json
         FROM ai_jobs WHERE user_id = ? AND household_id IS ? AND config_id = ?
           AND dismissed_at IS NULL
           AND status IN ('queued', 'running', 'failed')
         ORDER BY CASE status WHEN 'queued' THEN 0 WHEN 'running' THEN 1 ELSE 2 END,
           queue_order, created_at, id`
      )
      .all(userId, scope.householdId, configId) as Array<Record<string, unknown>>
  ).map((row) => {
    const jobId = String(row.id);
    const kind = String(row.kind);
    const status = row.status as AiQueueJobDto['status'];
    const runtime = trabajosEnMemoria.get(jobId);
    const providerError =
      kind === 'connection_test'
        ? sanitizeProviderErrorFields({
            type: row.provider_error_type,
            code: row.provider_error_code,
            param: row.provider_error_param
          })
        : {};
    return {
      id: jobId,
      configId: String(row.config_id),
      kind,
      status,
      attempts: Number(row.attempts),
      maxAttempts: Number(row.max_attempts),
      error: (row.error_code as string | null) ?? null,
      retryable:
        status === 'failed' &&
        kind !== 'connection_test' &&
        managerEnabled &&
        (kind === 'receipt' || Boolean(runtime?.retryWindowTimer)),
      createdAt: String(row.created_at),
      queueOrder: Number(row.queue_order),
      providerResponseId:
        kind === 'connection_test' &&
        typeof row.provider_response_id === 'string' &&
        /^resp_[A-Za-z0-9_-]{1,128}$/.test(row.provider_response_id)
          ? row.provider_response_id
          : null,
      providerTransport:
        kind === 'connection_test' &&
        (row.provider_transport === 'responses_background' ||
          row.provider_transport === 'chat_completions')
          ? row.provider_transport
          : null,
      providerHttpStatus:
        kind === 'connection_test' &&
        Number.isInteger(row.provider_http_status) &&
        Number(row.provider_http_status) >= 100 &&
        Number(row.provider_http_status) <= 599
          ? Number(row.provider_http_status)
          : null,
      providerErrorType: providerError.type ?? null,
      providerErrorCode: providerError.code ?? null,
      providerErrorParam: providerError.param ?? null,
      elapsedMs:
        kind === 'connection_test' &&
        Number.isSafeInteger(row.elapsed_ms) &&
        Number(row.elapsed_ms) >= 0
          ? Number(row.elapsed_ms)
          : null,
      diagnosticStage:
        kind === 'connection_test' &&
        [
          'submitting',
          'queued',
          'polling',
          'completed',
          'failed',
          'timed_out',
          'cancelled',
          'fallback'
        ].includes(String(row.diagnostic_stage))
          ? (row.diagnostic_stage as AiConnectionTestDiagnostic['diagnosticStage'])
          : null,
      diagnosticTrace: sanitizeAiJobDiagnosticTrace(row.worker_trace_json)
    };
  });
}

/** Requires the complete current waiting set, preventing partial/cross-provider reorder races. */
export function reordenarCola(
  db: SqlDb,
  userId: string,
  configId: string,
  jobIds: string[]
): boolean {
  const scope = aiConfigScopeForUser(db, userId);
  return db
    .transaction(() => {
      const queued = db
        .prepare(
          `SELECT id FROM ai_jobs WHERE user_id = ? AND household_id IS ?
           AND config_id = ? AND status = 'queued'
         ORDER BY queue_order, created_at, id`
        )
        .all(userId, scope.householdId, configId) as { id: string }[];
      if (new Set(jobIds).size !== jobIds.length || jobIds.length !== queued.length) return false;
      const expected = new Set(queued.map(({ id }) => id));
      if (jobIds.some((id) => !expected.has(id))) return false;
      const update = db.prepare(
        `UPDATE ai_jobs SET queue_order = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ? AND household_id IS ? AND config_id = ? AND status = 'queued'`
      );
      jobIds.forEach((id, index) => update.run(index, id, userId, scope.householdId, configId));
      return true;
    })
    .immediate();
}

/** Atomically stop a queued/running job, abort its real provider fetch, and fence late writes. */
export function cancelarTrabajo(
  db: SqlDb,
  userId: string,
  configId: string,
  jobId: string
): boolean {
  const pinnedConfigId = configId || null;
  const row = db
    .transaction(() => {
      const job = db
        .prepare(
          `SELECT receipt_id, status FROM ai_jobs WHERE id = ? AND user_id = ? AND config_id IS ?
           AND status IN ('queued', 'running')`
        )
        .get(jobId, userId, pinnedConfigId) as
        { receipt_id: string | null; status: string } | undefined;
      if (!job) return null;
      const changed = db
        .prepare(
          `UPDATE ai_jobs SET status = 'stopped', claim_generation = claim_generation + 1, error_code = 'CANCELLED', error_detail = NULL,
           finished_at = CURRENT_TIMESTAMP, lease_until = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ? AND config_id IS ? AND status IN ('queued', 'running')`
        )
        .run(jobId, userId, pinnedConfigId).changes;
      if (!changed) return null;
      if (job.receipt_id) {
        db.prepare(
          `UPDATE receipts SET status = 'stopped', error_code = 'CANCELLED', error_detail = NULL,
           updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('queued', 'analyzing')`
        ).run(job.receipt_id);
      }
      return job;
    })
    .immediate();
  if (!row) return false;

  trabajador?.señales.get(jobId)?.abort();
  const runtime = trabajosEnMemoria.get(jobId);
  if (runtime) {
    rechazar(runtime, new AiCallError('PROVIDER', 'AI job cancelled', 'CANCELLED'));
    liberarRuntime(jobId, true);
  }
  return true;
}

/** Deactivation/deletion cancels only jobs for that owned provider; other config queues continue. */
export function cancelarColaDeConfiguracion(
  db: SqlDb,
  userId: string,
  configId: string
): { cancelados: number; detenidos: number } {
  const ids = db
    .prepare(
      `SELECT id, status FROM ai_jobs WHERE user_id = ? AND config_id = ?
         AND status IN ('queued', 'running')`
    )
    .all(userId, configId) as { id: string; status: string }[];
  let cancelados = 0;
  let detenidos = 0;
  for (const job of ids) {
    if (cancelarTrabajo(db, userId, configId, job.id)) {
      if (job.status === 'running') cancelados += 1;
      else detenidos += 1;
    }
  }
  cerrarVentanasReintentoConfiguracion(db, userId, configId, 'CONFIG_DISABLED');
  return { cancelados, detenidos };
}

/** Resolve stale synchronous callers when a provider becomes unavailable or its manager is hidden. */
export function cerrarVentanasReintentoConfiguracion(
  db: SqlDb,
  userId: string,
  configId: string,
  code = 'CONFIG_DISABLED'
): void {
  const failed = db
    .prepare(`SELECT id FROM ai_jobs WHERE user_id = ? AND config_id = ? AND status = 'failed'`)
    .all(userId, configId) as { id: string }[];
  for (const { id } of failed) {
    const runtime = trabajosEnMemoria.get(id);
    if (!runtime?.retryWindowTimer) continue;
    if (runtime.retryFallbackSet) resolver(runtime, runtime.retryFallback);
    else rechazar(runtime, new AiCallError('PROVIDER', 'AI provider configuration changed', code));
    liberarRuntime(id, true);
  }
}

export type RetryAiJobResult =
  'queued' | 'not-found' | 'not-failed' | 'input-expired' | 'config-unavailable';

/** Manual retry always starts a fresh attempts budget; generic inputs must still be in RAM. */
export function reintentarTrabajo(
  db: SqlDb,
  userId: string,
  configId: string,
  jobId: string
): RetryAiJobResult {
  const scope = aiConfigScopeForUser(db, userId);
  if (!aiConfigByIdInScope(db, configId, scope)) return 'not-found';
  const row = db
    .prepare(
      `SELECT kind, receipt_id, household_id, status FROM ai_jobs
       WHERE id = ? AND user_id = ? AND household_id IS ? AND config_id = ?`
    )
    .get(jobId, userId, scope.householdId, configId) as
    | {
        kind: string;
        receipt_id: string | null;
        household_id: string | null;
        status: string;
      }
    | undefined;
  if (!row) return 'not-found';
  if (row.status !== 'failed') return 'not-failed';
  const runtime = trabajosEnMemoria.get(jobId);
  if (row.kind !== 'receipt' && (!runtime || !runtime.retryWindowTimer)) return 'input-expired';
  const config = aiConfigByIdInScope(db, configId, scope) as
    { retry_attempts: number | null; concurrency: number | null; is_active: number } | undefined;
  if (!config || config.is_active !== 1 || Number(config.concurrency ?? 0) <= 0)
    return 'config-unavailable';
  const info = db
    .transaction(() => {
      const changed = db
        .prepare(
          `UPDATE ai_jobs SET status = 'queued', attempts = 0, provider_request = provider_request + 1,
           max_attempts = ?, error_code = NULL,
           error_detail = NULL, provider_response_id = NULL, provider_transport = NULL,
           provider_http_status = NULL, provider_error_type = NULL, provider_error_code = NULL,
           provider_error_param = NULL, elapsed_ms = NULL, diagnostic_stage = NULL,
           dismissed_at = NULL,
           finished_at = NULL, lease_until = NULL, queue_order = ?,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ? AND household_id IS ? AND config_id = ? AND status = 'failed'`
        )
        .run(
          maxIntentos({ retry_attempts: config.retry_attempts } as AiConfigRow, row.kind),
          siguienteOrden(db, configId),
          jobId,
          userId,
          scope.householdId,
          configId
        );
      if (!changed.changes) return false;
      if (row.receipt_id) {
        db.prepare(
          `UPDATE receipts SET status = 'queued', error_code = NULL, error_detail = NULL,
           updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'failed'`
        ).run(row.receipt_id);
      }
      return true;
    })
    .immediate();
  if (!info) return 'not-failed';
  if (runtime) {
    clearTimeout(runtime.retryWindowTimer);
    runtime.retryWindowTimer = undefined;
    runtime.retryError = undefined;
    runtime.retryFallback = undefined;
    runtime.retryFallbackSet = false;
  }
  ensureWorker();
  despertarWorker();
  return 'queued';
}

/** Legacy ticket route permits retrying stopped/review tickets; it also resets the retry budget. */
export function reencolar(jobId: string): boolean {
  const db = getDatabase();
  const row = db
    .prepare(
      'SELECT user_id, household_id, config_id, status, kind, receipt_id FROM ai_jobs WHERE id = ?'
    )
    .get(jobId) as
    | {
        user_id: string;
        household_id: string | null;
        config_id: string | null;
        status: string;
        kind: string;
        receipt_id: string | null;
      }
    | undefined;
  if (!row || !['failed', 'stopped', 'done'].includes(row.status)) return false;
  if (activeHouseholdId(db, row.user_id) !== row.household_id) return false;
  if (row.kind !== 'receipt' && !trabajosEnMemoria.has(jobId)) return false;
  const config = row.config_id
    ? (aiConfigForPinnedJob(db, row.config_id, row.user_id, row.household_id) as
        { retry_attempts: number | null } | undefined)
    : undefined;
  const changed = db
    .prepare(
      `UPDATE ai_jobs SET status = 'queued', attempts = 0, provider_request = provider_request + 1,
           max_attempts = ?, error_code = NULL,
         error_detail = NULL, provider_response_id = NULL, provider_transport = NULL,
         provider_http_status = NULL, provider_error_type = NULL, provider_error_code = NULL,
         provider_error_param = NULL, elapsed_ms = NULL, diagnostic_stage = NULL,
         dismissed_at = NULL,
         finished_at = NULL, queue_order = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status IN ('failed', 'stopped', 'done')`
    )
    .run(
      config ? maxIntentos({ retry_attempts: config.retry_attempts } as AiConfigRow, row.kind) : 1,
      siguienteOrden(db, row.config_id),
      jobId
    ).changes;
  if (!changed) return false;
  if (row.receipt_id) {
    db.prepare(
      `UPDATE receipts SET status = 'queued', error_code = NULL, error_detail = NULL,
         updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('failed', 'stopped', 'review', 'confirmed')`
    ).run(row.receipt_id);
  }
  ensureWorker();
  despertarWorker();
  return true;
}

/** Legacy ticket-stop compatibility, now backed by persisted cancellation and fetch abort. */
export function pararTrabajo(jobId: string): boolean {
  const db = getDatabase();
  const row = db
    .prepare('SELECT user_id, household_id, config_id FROM ai_jobs WHERE id = ?')
    .get(jobId) as
    { user_id: string; household_id: string | null; config_id: string | null } | undefined;
  if (!row) return false;
  if (activeHouseholdId(db, row.user_id) !== row.household_id) return false;
  if (!row.config_id) {
    const changed = db
      .prepare(
        `UPDATE ai_jobs SET status = 'stopped', claim_generation = claim_generation + 1, error_code = 'CANCELLED',
         finished_at = CURRENT_TIMESTAMP, lease_until = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ? AND status IN ('queued', 'running')`
      )
      .run(jobId, row.user_id).changes;
    if (!changed) return false;
    trabajador?.señales.get(jobId)?.abort();
    const runtime = trabajosEnMemoria.get(jobId);
    if (runtime) {
      rechazar(runtime, new AiCallError('PROVIDER', 'AI job cancelled', 'CANCELLED'));
      liberarRuntime(jobId, true);
    }
    return true;
  }
  return cancelarTrabajo(db, row.user_id, row.config_id, jobId);
}

/** Stop every queued/running job belonging to a user, including generic model requests. */
export function pararTodo(userId: string): { cancelados: number; detenidos: number } {
  const db = getDatabase();
  const householdId = activeHouseholdId(db, userId);
  const jobs = db
    .prepare(
      `SELECT id, config_id, household_id, status FROM ai_jobs WHERE user_id = ?
         AND (household_id IS ? OR household_id IS NULL)
         AND status IN ('queued', 'running')`
    )
    .all(userId, householdId) as {
    id: string;
    config_id: string | null;
    household_id: string | null;
    status: string;
  }[];
  let cancelados = 0;
  let detenidos = 0;
  for (const job of jobs) {
    if (!job.config_id) {
      const changed = db
        .prepare(
          `UPDATE ai_jobs SET status = 'stopped', claim_generation = claim_generation + 1, error_code = 'CANCELLED',
             finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND user_id = ? AND status IN ('queued', 'running')`
        )
        .run(job.id, userId).changes;
      if (changed) {
        trabajador?.señales.get(job.id)?.abort();
        const runtime = trabajosEnMemoria.get(job.id);
        if (runtime) {
          rechazar(runtime, new AiCallError('PROVIDER', 'AI job cancelled', 'CANCELLED'));
          liberarRuntime(job.id, true);
        }
      }
      if (changed) {
        if (job.status === 'running') cancelados += 1;
        else detenidos += 1;
      }
      continue;
    }
    if (cancelarTrabajo(db, userId, job.config_id, job.id)) {
      if (job.status === 'running') cancelados += 1;
      else detenidos += 1;
    }
  }
  return { cancelados, detenidos };
}
