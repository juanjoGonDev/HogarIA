import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import { getDatabase } from '../config/database.js';
import { authMiddleware } from '../middleware/auth.middleware.js';
import { requirePermission } from '../middleware/household-permission.middleware.js';
import type { AppEnv } from '../types/hono-env.js';
import {
  createReceiptItemSchema,
  duplicateAnswerSchema,
  updateReceiptItemSchema,
  updateReceiptSchema
} from '../schemas/receipts.schema.js';
import { addPantryStock } from '../utils/pantry-stock.js';
import {
  archivedOriginal,
  findDuplicateReceipt,
  findSameFiles
} from '../utils/receipt-duplicates.js';
import { syncReceiptPriceDates } from '../utils/receipt-price-dates.js';
import {
  deleteUpload,
  detectarKindTicket,
  signedUploadUrl,
  storeTicket
} from '../utils/uploads.js';
import { ficherosDeTicket, type TicketFile } from '../utils/ticket-files.js';
import { ensureDefaultCategories as ensurePantryCategories } from '../utils/pantry-categories.js';
import { productKeyOf } from '../utils/product-key.js';
import { isProductNameLinked } from '../utils/product-catalog.js';
import { proposeAction } from '../utils/pending-actions.js';
import {
  historyRetentionDays,
  historyRetentionSchema,
  joinFilters,
  matchesText,
  readPage,
  retainedSince,
  saveHistoryRetention,
  type SqlFilter
} from '../utils/history.js';
import { activeHouseholdId } from '../utils/household-context.js';
import { queueProductImageSearch } from '../utils/product-image-search.js';
import {
  isSafeProviderErrorCode,
  isSafeProviderErrorParam,
  isSafeProviderErrorType
} from '../utils/ai-provider-diagnostic.js';
import {
  encolarTicket,
  pararTrabajo,
  reencolar,
  registrarTienda,
  sanitizeAiJobDiagnosticTrace
} from '../utils/ticket-queue.js';
import { normalizeStoreAddress } from '../utils/store-geocoder.js';
import { storeGeocoder } from '../utils/store-geocoder-runtime.js';

/**
 * La lectura de tickets por IA (HOGARIA-SPEC ## 12aj).
 *
 * El ciclo entero de un ticket: se sube (imagen o PDF, validado por firma), entra en la cola
 * local de IA, el modelo va devolviendo la estructura JSON directamente —SIN OCR: el parte dice
 * que lee mal la imagen y no aporta—, las lineas se ven llegar poco a poco, y nada toca el
 * inventario hasta que la persona lo CONFIRMA. La revision edita cada linea entera (categoria,
 * precio, cantidad, oferta, nota), y el confirm hace tres cosas: registra la tienda si no
 * existe, apunta los precios con su tienda y sube la compra al inventario.
 */

const receiptsRoutes = new Hono<AppEnv>();
receiptsRoutes.use('*', authMiddleware);
receiptsRoutes.use('*', requirePermission('pantry.view', 'pantry.edit'));

const RECEIPT_JOB_STATUSES = new Set(['queued', 'running', 'done', 'failed', 'stopped']);
const RECEIPT_JOB_ERROR_CODES = new Set([
  'NO_CONFIG',
  'PROVIDER',
  'BAD_JSON',
  'TIMEOUT',
  'FILE_MISSING',
  'CANCELLED',
  'INPUT_EXPIRED',
  'RECEIPT_NOT_FOUND',
  'CONFIG_UNAVAILABLE',
  'CONFIG_DISABLED',
  'JOB_SCOPE_MISMATCH',
  'WORKER_STALLED',
  'WORKER_EXCEPTION'
]);
const PROVIDER_TRANSPORTS = new Set(['responses_background', 'chat_completions']);
const PROVIDER_DIAGNOSTIC_STAGES = new Set([
  'submitting',
  'queued',
  'polling',
  'completed',
  'failed',
  'timed_out',
  'cancelled',
  'fallback'
]);

type ReceiptJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'stopped';

interface ReceiptJobRow {
  id: unknown;
  status: unknown;
  attempts: unknown;
  max_attempts: unknown;
  error_code: unknown;
  created_at: unknown;
  provider_response_id: unknown;
  provider_transport: unknown;
  provider_http_status: unknown;
  provider_error_type: unknown;
  provider_error_code: unknown;
  provider_error_param: unknown;
  elapsed_ms: unknown;
  diagnostic_stage: unknown;
  worker_trace_json: unknown;
}

function receiptJobForResponse(row: ReceiptJobRow | undefined) {
  if (!row) return null;
  if (
    typeof row.id !== 'string' ||
    !/^[-A-Za-z0-9_.:]{1,128}$/.test(row.id) ||
    typeof row.status !== 'string' ||
    !RECEIPT_JOB_STATUSES.has(row.status)
  ) {
    return null;
  }

  const attempts =
    typeof row.attempts === 'number' &&
    Number.isSafeInteger(row.attempts) &&
    row.attempts >= 0 &&
    row.attempts <= 1000
      ? row.attempts
      : null;
  const maxAttempts =
    typeof row.max_attempts === 'number' &&
    Number.isSafeInteger(row.max_attempts) &&
    row.max_attempts >= 1 &&
    row.max_attempts <= 1000
      ? row.max_attempts
      : null;
  const errorCode =
    typeof row.error_code === 'string' && RECEIPT_JOB_ERROR_CODES.has(row.error_code)
      ? row.error_code
      : row.error_code == null
        ? null
        : 'PROVIDER';
  const createdAt =
    typeof row.created_at === 'string' &&
    row.created_at.length <= 64 &&
    /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})?$/.test(
      row.created_at
    ) &&
    !Number.isNaN(Date.parse(row.created_at))
      ? row.created_at
      : null;

  return {
    id: row.id,
    status: row.status as ReceiptJobStatus,
    attempts,
    max_attempts: maxAttempts,
    error_code: errorCode,
    created_at: createdAt,
    provider_response_id:
      typeof row.provider_response_id === 'string' &&
      /^resp_[A-Za-z0-9_-]{1,128}$/.test(row.provider_response_id)
        ? row.provider_response_id
        : null,
    provider_transport:
      typeof row.provider_transport === 'string' && PROVIDER_TRANSPORTS.has(row.provider_transport)
        ? row.provider_transport
        : null,
    provider_http_status:
      typeof row.provider_http_status === 'number' &&
      Number.isInteger(row.provider_http_status) &&
      row.provider_http_status >= 100 &&
      row.provider_http_status <= 599
        ? row.provider_http_status
        : null,
    provider_error_type: isSafeProviderErrorType(row.provider_error_type)
      ? row.provider_error_type
      : null,
    provider_error_code: isSafeProviderErrorCode(row.provider_error_code)
      ? row.provider_error_code
      : null,
    provider_error_param: isSafeProviderErrorParam(row.provider_error_param)
      ? row.provider_error_param
      : null,
    elapsed_ms:
      typeof row.elapsed_ms === 'number' &&
      Number.isSafeInteger(row.elapsed_ms) &&
      row.elapsed_ms >= 0
        ? row.elapsed_ms
        : null,
    diagnostic_stage:
      typeof row.diagnostic_stage === 'string' &&
      PROVIDER_DIAGNOSTIC_STAGES.has(row.diagnostic_stage)
        ? row.diagnostic_stage
        : null,
    diagnosticTrace: sanitizeAiJobDiagnosticTrace(row.worker_trace_json)
  };
}

/** El techo de un ticket subido: diez megas, que un PDF escaneado pesa. */
const MAX_TICKET_BYTES = 10 * 1024 * 1024;
const MAX_TICKET_FILES = 6;

function filaDeRecibo(db: ReturnType<typeof getDatabase>, userId: string, id: string) {
  const householdId = activeHouseholdId(db, userId);
  return db
    .prepare(
      `SELECT * FROM receipts WHERE id = ?
       AND (household_id = ? OR (household_id IS NULL AND user_id = ?))`
    )
    .get(id, householdId, userId) as Record<string, unknown> | undefined;
}

function pintar(recibo: Record<string, any>, items: number) {
  return {
    id: recibo.id,
    status: recibo.status,
    store: recibo.store,
    storeId: recibo.store_id ?? null,
    storeAddress: recibo.store_address ?? null,
    storeLatitude: recibo.store_latitude ?? null,
    storeLongitude: recibo.store_longitude ?? null,
    storeAttribution: recibo.store_attribution ?? null,
    storeAttributionUrl: recibo.store_attribution_url ?? null,
    purchaseDate: recibo.purchase_date ?? null,
    currency: recibo.currency,
    totalMinor: recibo.total_minor,
    notes: recibo.notes,
    fileUrl: signedUploadUrl(String(recibo.file_url)),
    fileKind: recibo.file_kind,
    files: ficherosDeTicket(recibo).map((file) => ({ ...file, url: signedUploadUrl(file.url) })),
    fileName: recibo.file_name,
    error: recibo.error_code,
    warnings: JSON.parse(String(recibo.warnings ?? '[]')) as string[],
    createdAt: recibo.created_at,
    updatedAt: recibo.updated_at,
    confirmedAt: recibo.confirmed_at,
    archivedAsDuplicate: recibo.duplicate_of != null,
    items
  };
}

function contarItems(db: ReturnType<typeof getDatabase>, receiptId: string): number {
  return (
    db.prepare('SELECT COUNT(*) AS n FROM receipt_items WHERE receipt_id = ?').get(receiptId) as {
      n: number;
    }
  ).n;
}

// ── subir ──
receiptsRoutes.post('/', async (c) => {
  const userId = c.get('userId');
  const db = getDatabase();

  const cuerpo = await c.req.parseBody({ all: true }).catch(() => null);
  const recibidos = [cuerpo?.file ?? []].flat();
  const ficheros = recibidos.filter((fichero): fichero is File => typeof fichero !== 'string');
  if (ficheros.length === 0 || ficheros.length !== recibidos.length) {
    return c.json(
      { success: false, error: 'NO_FILE', message: 'Falta el fichero del ticket' },
      400
    );
  }
  if (ficheros.length > MAX_TICKET_FILES) {
    return c.json({ success: false, error: 'TOO_MANY_FILES', message: 'Maximo 6 archivos' }, 413);
  }
  // Se validan todos antes de escribir ninguno: un ticket a medias no debe llegar a existir.
  const validados: { bytes: Buffer; kind: TicketFile['kind'] }[] = [];
  for (const fichero of ficheros) {
    const bytes = Buffer.from(await fichero.arrayBuffer());
    if (bytes.byteLength === 0)
      return c.json({ success: false, error: 'EMPTY_FILE', message: 'El fichero esta vacio' }, 400);
    if (bytes.byteLength > MAX_TICKET_BYTES) {
      return c.json({ success: false, error: 'FILE_TOO_LARGE', message: 'Maximo 10 MB' }, 413);
    }
    // La firma manda: lo que diga el Content-Type del formulario es una opinion.
    const kind = detectarKindTicket(bytes);
    if (!kind) {
      return c.json(
        { success: false, error: 'BAD_FILE_TYPE', message: 'Solo imagen (PNG, JPEG, WebP) o PDF' },
        415
      );
    }
    validados.push({ bytes, kind });
  }

  const householdId = activeHouseholdId(db, userId);
  const uploadAnyway = cuerpo?.uploadAnyway === 'true';
  const duplicate = uploadAnyway
    ? null
    : findSameFiles(
        db,
        { userId, householdId },
        validados.map(({ bytes }) => bytes)
      );
  if (duplicate) {
    return c.json(
      {
        success: false,
        error: 'RECEIPT_DUPLICATE',
        message: 'Este ticket ya está subido',
        data: duplicate
      },
      409
    );
  }

  const [principal, ...adicionales] = validados.map(({ bytes, kind }) => ({
    url: storeTicket(userId, bytes, kind),
    kind
  }));
  const id = nanoid();
  db.prepare(
    `INSERT INTO receipts
       (id, user_id, household_id, status, file_url, file_kind, extra_files, file_name, file_bytes,
        ai_output_language, duplicate_ignored)
     VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    userId,
    householdId,
    principal.url,
    principal.kind,
    JSON.stringify(adicionales),
    (ficheros[0].name || '').slice(0, 120),
    validados.reduce((total, { bytes }) => total + bytes.byteLength, 0),
    c.get('appLanguage'),
    uploadAnyway ? 1 : 0
  );
  encolarTicket(db, userId, id);

  return c.json({ success: true, data: pintar(filaDeRecibo(db, userId, id)!, 0) }, 201);
});

// ── la cola, para el icono de la cabecera ──
receiptsRoutes.get('/queue', async (c) => {
  const userId = c.get('userId');
  const db = getDatabase();
  const householdId = activeHouseholdId(db, userId);
  const trabajos = db
    .prepare(
      `SELECT j.id, j.status, j.attempts, j.max_attempts, j.error_code, j.created_at,
              r.id AS receipt_id, r.store, r.file_name, r.status AS receipt_status,
              (SELECT COUNT(*) FROM receipt_items WHERE receipt_id = r.id) AS items
       FROM ai_jobs j LEFT JOIN receipts r ON r.id = j.receipt_id
       WHERE j.user_id = ? AND j.kind = 'receipt'
       AND (r.household_id = ? OR (r.household_id IS NULL AND r.user_id = ?))
       AND j.dismissed_at IS NULL
       AND j.status IN ('queued', 'running', 'failed', 'stopped')
       ORDER BY j.created_at DESC LIMIT 50`
    )
    .all(userId, householdId, userId) as any[];
  return c.json({
    success: true,
    data: {
      jobs: trabajos,
      counts: {
        queued: trabajos.filter((t) => t.status === 'queued').length,
        running: trabajos.filter((t) => t.status === 'running').length,
        failed: trabajos.filter((t) => t.status === 'failed').length
      }
    }
  });
});

receiptsRoutes.delete('/queue/:jobId', async (c) => {
  const userId = c.get('userId');
  const jobId = c.req.param('jobId');
  const db = getDatabase();
  const householdId = activeHouseholdId(db, userId);
  const visibleJob = `SELECT j.status, j.dismissed_at
    FROM ai_jobs j JOIN receipts r ON r.id = j.receipt_id
    WHERE j.id = ? AND j.user_id = ? AND j.kind = 'receipt'
      AND (r.household_id = ? OR (r.household_id IS NULL AND r.user_id = ?))`;

  const outcome = db
    .transaction(() => {
      const row = db.prepare(visibleJob).get(jobId, userId, householdId, userId) as
        { status: string; dismissed_at: string | null } | undefined;
      if (!row) return 'not-found';
      if (row.status === 'failed' || row.status === 'stopped') {
        if (row.dismissed_at) return 'dismissed';
        const changed = db
          .prepare(
            `UPDATE ai_jobs SET dismissed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND user_id = ? AND kind = 'receipt'
               AND status IN ('failed', 'stopped') AND dismissed_at IS NULL
               AND EXISTS (
                 SELECT 1 FROM receipts r WHERE r.id = ai_jobs.receipt_id
                   AND (r.household_id = ? OR (r.household_id IS NULL AND r.user_id = ?))
               )`
          )
          .run(jobId, userId, householdId, userId);
        if (changed.changes > 0) return 'dismissed';
      }

      const current = db.prepare(visibleJob).get(jobId, userId, householdId, userId) as
        { status: string; dismissed_at: string | null } | undefined;
      if (!current) return 'not-found';
      if ((current.status === 'failed' || current.status === 'stopped') && current.dismissed_at) {
        return 'dismissed';
      }
      return 'not-dismissible';
    })
    .immediate();

  if (outcome === 'not-found') {
    return c.json(
      { success: false, error: 'JOB_NOT_FOUND', message: 'Trabajo no encontrado' },
      404
    );
  }
  if (outcome === 'not-dismissible') {
    return c.json(
      {
        success: false,
        error: 'JOB_NOT_DISMISSABLE',
        message: 'Solo se pueden quitar trabajos fallidos o parados'
      },
      409
    );
  }
  return c.json({ success: true, data: { dismissed: true } });
});

receiptsRoutes.post('/queue/stop', async (c) => {
  const userId = c.get('userId');
  const db = getDatabase();
  const householdId = activeHouseholdId(db, userId);
  const jobs = db
    .prepare(
      `SELECT j.id, j.status FROM ai_jobs j JOIN receipts r ON r.id = j.receipt_id
       WHERE j.user_id = ? AND j.kind = 'receipt'
         AND (r.household_id = ? OR (r.household_id IS NULL AND r.user_id = ?))
         AND j.status IN ('queued', 'running')`
    )
    .all(userId, householdId, userId) as { id: string; status: string }[];
  const resultado = { cancelados: 0, detenidos: 0 };
  for (const job of jobs) {
    if (!pararTrabajo(job.id)) continue;
    if (job.status === 'running') resultado.cancelados += 1;
    else resultado.detenidos += 1;
  }
  return c.json({ success: true, data: resultado });
});

// ── lista y ficha ──
/** A receipt without a purchase date counts from the day it was uploaded. */
const RECEIPT_DAY = "COALESCE(NULLIF(TRIM(r.purchase_date), ''), date(r.created_at))";

function historyFilters(
  query: (name: string) => string | undefined,
  retentionDays: number | null
): SqlFilter[] {
  const status = query('status');
  const from = query('from');
  const to = query('to');
  return [
    { sql: "r.status IN ('review', 'confirmed', 'failed', 'stopped')", params: [] },
    ...(status ? [{ sql: 'r.status = ?', params: [status] }] : []),
    ...(from ? [{ sql: `${RECEIPT_DAY} >= ?`, params: [from] }] : []),
    ...(to ? [{ sql: `${RECEIPT_DAY} <= ?`, params: [to] }] : []),
    ...matchesText(
      `COALESCE(r.store, '') || char(10) || COALESCE(r.file_name, '') || char(10) ||
       COALESCE(r.notes, '') || char(10) ||
       COALESCE((SELECT group_concat(i.name, char(10)) FROM receipt_items i
                  WHERE i.receipt_id = r.id), '')`,
      query('q')
    ),
    ...retainedSince('COALESCE(r.confirmed_at, r.created_at)', retentionDays).map(
      // A receipt still waiting for its review is unfinished work.
      ({ sql, params }) => ({ sql: `r.status = 'review' OR ${sql}`, params })
    )
  ];
}

receiptsRoutes.get('/', async (c) => {
  const userId = c.get('userId');
  const db = getDatabase();
  const scope = c.req.query('scope') ?? 'all';
  if (scope !== 'all' && scope !== 'active' && scope !== 'history') {
    return c.json(
      { success: false, error: 'INVALID_SCOPE', message: 'Sección de tickets no válida' },
      400
    );
  }
  const isHistory = scope === 'history';
  const query = (name: string) => c.req.query(name);
  const { limit, offset } = readPage(query);
  const retentionDays = historyRetentionDays(db, userId, 'receipts');
  const where = joinFilters([
    {
      sql: 'r.household_id = ? OR (r.household_id IS NULL AND r.user_id = ?)',
      params: [activeHouseholdId(db, userId), userId]
    },
    ...(isHistory ? historyFilters(query, retentionDays) : []),
    ...(scope === 'active' ? [{ sql: "r.status IN ('queued', 'analyzing')", params: [] }] : [])
  ]);
  const rows = db
    .prepare(
      `SELECT r.*, (SELECT COUNT(*) FROM receipt_items i WHERE i.receipt_id = r.id) AS items
       FROM receipts r WHERE ${where.sql}
       ORDER BY ${isHistory ? `${RECEIPT_DAY} DESC, ` : ''}r.created_at DESC, r.rowid DESC
       LIMIT ? OFFSET ?`
    )
    .all(...where.params, isHistory ? limit : 100, scope === 'all' ? 0 : offset) as any[];
  const data = rows.map((recibo) => ({
    ...pintar(recibo, recibo.items),
    duplicate: recibo.status === 'review' ? findDuplicateReceipt(db, recibo) : null
  }));
  if (!isHistory) return c.json({ success: true, data });
  const total = db
    .prepare(`SELECT COUNT(*) FROM receipts r WHERE ${where.sql}`)
    .pluck()
    .get(...where.params) as number;
  return c.json({
    success: true,
    data,
    pagination: { offset, limit, total, hasMore: offset + data.length < total },
    retentionDays
  });
});

receiptsRoutes.put('/history/retention', async (c) => {
  const { days } = historyRetentionSchema.parse(await c.req.json());
  saveHistoryRetention(getDatabase(), c.get('userId'), 'receipts', days);
  return c.json({ success: true, data: { days } });
});

receiptsRoutes.get('/:id', async (c) => {
  const userId = c.get('userId');
  const db = getDatabase();
  const recibo = filaDeRecibo(db, userId, c.req.param('id'));
  if (!recibo)
    return c.json(
      { success: false, error: 'RECEIPT_NOT_FOUND', message: 'Ticket no encontrado' },
      404
    );
  const lineas = db
    .prepare('SELECT * FROM receipt_items WHERE receipt_id = ? ORDER BY position, created_at')
    .all(String(recibo.id)) as any[];
  const trabajo = db
    .prepare(
      `SELECT j.id, j.status, j.attempts, j.max_attempts, j.error_code, j.created_at,
              j.provider_response_id, j.provider_transport, j.provider_http_status,
              j.provider_error_type, j.provider_error_code, j.provider_error_param, j.elapsed_ms,
              j.diagnostic_stage, j.worker_trace_json
       FROM ai_jobs j JOIN receipts r ON r.id = j.receipt_id
       WHERE j.receipt_id = ? AND j.kind = 'receipt' AND j.user_id = r.user_id
         AND j.household_id IS r.household_id
       ORDER BY j.created_at DESC, j.id DESC LIMIT 1`
    )
    .get(String(recibo.id)) as ReceiptJobRow | undefined;
  return c.json({
    success: true,
    data: {
      ...pintar(recibo, lineas.length),
      duplicate:
        recibo.duplicate_of == null
          ? findDuplicateReceipt(db, recibo)
          : archivedOriginal(db, recibo),
      lines: lineas.map((linea) => ({
        id: linea.id,
        name: linea.name,
        quantity: linea.quantity,
        unit: linea.unit,
        category: linea.category,
        priceMinor: linea.price_minor,
        offer:
          linea.offer_buy && linea.offer_take
            ? { buy: linea.offer_buy, take: linea.offer_take }
            : null,
        discount:
          linea.discount_kind === 'amount'
            ? {
                kind: 'amount',
                valueMinor: linea.discount_value_minor ?? null,
                units: linea.discount_units ?? null
              }
            : linea.discount_kind === 'percent'
              ? {
                  kind: 'percent',
                  percentBps: linea.discount_percent_bps ?? null,
                  units: linea.discount_units ?? null
                }
              : null,
        note: linea.note,
        confidence: linea.confidence
      })),
      job: receiptJobForResponse(trabajo)
    }
  });
});

// ── encabezado corregible ──
receiptsRoutes.patch('/:id', async (c) => {
  const userId = c.get('userId');
  const db = getDatabase();
  const recibo = filaDeRecibo(db, userId, c.req.param('id'));
  if (!recibo)
    return c.json(
      { success: false, error: 'RECEIPT_NOT_FOUND', message: 'Ticket no encontrado' },
      404
    );
  // `formPartial` pierde el tipado fino a proposito (form.ts): el repo lo consume con casts tras
  // el parse, y aqui igual —la validez la garantizo el esquema, no el tipo.
  const input = updateReceiptSchema.parse(await c.req.json().catch(() => ({}))) as {
    store?: string | null;
    storeAddress?: string | null;
    purchaseDate?: string | null;
    notes?: string | null;
  };
  if (recibo.status === 'confirmed' && input.notes !== undefined) {
    return c.json(
      { success: false, error: 'RECEIPT_CONFIRMED', message: 'Un ticket confirmado no se retoca' },
      409
    );
  }
  const householdId = typeof recibo.household_id === 'string' ? recibo.household_id : null;
  const store =
    input.store !== undefined
      ? input.store?.trim().replace(/\s+/gu, ' ') || null
      : typeof recibo.store === 'string'
        ? recibo.store
        : null;
  const oldAddress = normalizeStoreAddress(String(recibo.store_address ?? '')) || null;
  const address =
    input.storeAddress !== undefined
      ? normalizeStoreAddress(input.storeAddress ?? '') || null
      : oldAddress;
  const addressChanged = input.storeAddress !== undefined && address !== oldAddress;
  const currentCoordinatesValid =
    typeof recibo.store_latitude === 'number' &&
    typeof recibo.store_longitude === 'number' &&
    Number.isFinite(recibo.store_latitude) &&
    Number.isFinite(recibo.store_longitude);
  const geocoded =
    address && (addressChanged || (input.storeAddress !== undefined && !currentCoordinatesValid))
      ? await storeGeocoder.geocode(address)
      : null;
  const resolved = geocoded?.status === 'resolved';
  const geocodedLocationChanged = addressChanged || geocoded !== null;
  const latitude = geocodedLocationChanged
    ? resolved
      ? geocoded.latitude
      : null
    : typeof recibo.store_latitude === 'number' && Number.isFinite(recibo.store_latitude)
      ? recibo.store_latitude
      : null;
  const longitude = geocodedLocationChanged
    ? resolved
      ? geocoded.longitude
      : null
    : typeof recibo.store_longitude === 'number' && Number.isFinite(recibo.store_longitude)
      ? recibo.store_longitude
      : null;
  const attribution = geocodedLocationChanged
    ? resolved
      ? geocoded.attribution
      : null
    : recibo.store_latitude != null && recibo.store_longitude != null
      ? {
          text: String(recibo.store_attribution ?? ''),
          url: String(recibo.store_attribution_url ?? '')
        }
      : null;
  const storeChanged = input.store !== undefined || input.storeAddress !== undefined;
  db.transaction(() => {
    const storeId = storeChanged
      ? store
        ? registrarTienda(db, userId, store, householdId, {
            address,
            latitude,
            longitude,
            attribution: attribution ?? { text: '', url: '' }
          })
        : null
      : (recibo.store_id ?? null);
    const sets: string[] = [];
    const valores: unknown[] = [];
    if (input.store !== undefined) {
      sets.push('store = ?', 'store_manual = 1');
      valores.push(store);
    }
    if (input.storeAddress !== undefined) {
      sets.push(
        'store_address = ?',
        'store_address_manual = 1',
        'store_latitude = ?',
        'store_longitude = ?',
        'store_attribution = ?',
        'store_attribution_url = ?'
      );
      valores.push(
        address,
        latitude,
        longitude,
        attribution?.text ?? null,
        attribution?.url ?? null
      );
    } else if (addressChanged) {
      sets.push(
        'store_address = ?',
        'store_latitude = ?',
        'store_longitude = ?',
        'store_attribution = ?',
        'store_attribution_url = ?'
      );
      valores.push(
        address,
        latitude,
        longitude,
        attribution?.text ?? null,
        attribution?.url ?? null
      );
    }
    if (storeChanged) {
      sets.push('store_id = ?');
      valores.push(storeId);
    }
    if (input.purchaseDate !== undefined) {
      sets.push('purchase_date = ?', 'purchase_date_manual = 1');
      valores.push(input.purchaseDate);
    }
    if (input.notes !== undefined) {
      sets.push('notes = ?');
      valores.push(input.notes?.trim() || null);
    }
    if (sets.length > 0) {
      db.prepare(
        `UPDATE receipts SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
      ).run(...valores, recibo.id);
    }
    if (recibo.status === 'confirmed' && storeChanged) {
      db.prepare(
        `UPDATE price_observations SET store_id = ?, store_name = ?
         WHERE receipt_id = ? AND source = 'receipt'`
      ).run(storeId, store, recibo.id);
    }
    if (recibo.status === 'confirmed' && input.purchaseDate !== undefined) {
      syncReceiptPriceDates(db, String(recibo.id));
    }
  })();
  return c.json({
    success: true,
    data: pintar(filaDeRecibo(db, userId, String(recibo.id))!, contarItems(db, String(recibo.id)))
  });
});

// ── las lineas, una a una ──
function permisoDeRevision(estado: unknown): boolean {
  return estado === 'review' || estado === 'failed' || estado === 'stopped';
}

receiptsRoutes.post('/:id/items', async (c) => {
  const userId = c.get('userId');
  const db = getDatabase();
  const recibo = filaDeRecibo(db, userId, c.req.param('id'));
  if (!recibo)
    return c.json(
      { success: false, error: 'RECEIPT_NOT_FOUND', message: 'Ticket no encontrado' },
      404
    );
  if (!permisoDeRevision(recibo.status)) {
    return c.json(
      { success: false, error: 'RECEIPT_NOT_EDITABLE', message: 'Este ticket no esta en revision' },
      409
    );
  }
  const input = createReceiptItemSchema.parse(await c.req.json()) as {
    name: string;
    quantity: number;
    unit?: string | null;
    category?: string | null;
    priceMinor?: number | null;
    offer?: { buy: number; take: number } | null;
    discount?: {
      kind: 'amount' | 'percent';
      valueMinor?: number | null;
      percentBps?: number | null;
      units?: number | null;
    } | null;
    note?: string | null;
  };
  const id = nanoid();
  const posicion = contarItems(db, String(recibo.id));
  db.prepare(
    `INSERT INTO receipt_items
       (id, receipt_id, name, quantity, unit, category, price_minor, offer_buy, offer_take,
        discount_kind, discount_value_minor, discount_percent_bps, discount_units, note, position)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    recibo.id,
    input.name,
    input.quantity,
    input.unit ?? null,
    input.category ?? 'other',
    input.priceMinor ?? null,
    input.offer?.buy ?? null,
    input.offer?.take ?? null,
    input.discount?.kind ?? null,
    input.discount?.kind === 'amount' ? (input.discount.valueMinor ?? null) : null,
    input.discount?.kind === 'percent' ? (input.discount.percentBps ?? null) : null,
    input.discount?.units ?? null,
    input.note ?? null,
    posicion
  );
  return c.json({ success: true, data: { id } }, 201);
});

receiptsRoutes.patch('/:id/items/:itemId', async (c) => {
  const userId = c.get('userId');
  const db = getDatabase();
  const recibo = filaDeRecibo(db, userId, c.req.param('id'));
  if (!recibo)
    return c.json(
      { success: false, error: 'RECEIPT_NOT_FOUND', message: 'Ticket no encontrado' },
      404
    );
  if (!permisoDeRevision(recibo.status)) {
    return c.json(
      { success: false, error: 'RECEIPT_NOT_EDITABLE', message: 'Este ticket no esta en revision' },
      409
    );
  }
  const linea = db
    .prepare('SELECT * FROM receipt_items WHERE id = ? AND receipt_id = ?')
    .get(c.req.param('itemId'), recibo.id) as
    | {
        id: string;
        quantity: number;
        offer_buy: number | null;
        offer_take: number | null;
        discount_kind: 'amount' | 'percent' | null;
        discount_value_minor: number | null;
        discount_percent_bps: number | null;
        discount_units: number | null;
      }
    | undefined;
  if (!linea)
    return c.json({ success: false, error: 'ITEM_NOT_FOUND', message: 'Linea no encontrada' }, 404);
  const input = updateReceiptItemSchema.parse(await c.req.json()) as Partial<{
    name: string;
    quantity: number;
    unit: string | null;
    category: string | null;
    priceMinor: number | null;
    offer: { buy: number; take: number } | null;
    discount: {
      kind: 'amount' | 'percent';
      valueMinor?: number | null;
      percentBps?: number | null;
      units?: number | null;
    } | null;
    note: string | null;
  }>;

  const effectiveQuantity = input.quantity ?? Number(linea.quantity);
  let effectiveOffer =
    input.offer !== undefined
      ? input.offer
      : linea.offer_buy && linea.offer_take
        ? { buy: linea.offer_buy, take: linea.offer_take }
        : null;
  let effectiveDiscount =
    input.discount !== undefined
      ? input.discount
      : linea.discount_kind === 'amount'
        ? {
            kind: 'amount' as const,
            valueMinor: linea.discount_value_minor,
            units: linea.discount_units
          }
        : linea.discount_kind === 'percent'
          ? {
              kind: 'percent' as const,
              percentBps: linea.discount_percent_bps,
              units: linea.discount_units
            }
          : null;
  if (input.offer != null) effectiveDiscount = null;
  if (input.discount != null) effectiveOffer = null;
  if (effectiveDiscount?.units != null && effectiveDiscount.units > effectiveQuantity) {
    return c.json(
      {
        success: false,
        error: 'INVALID_DISCOUNT_QUANTITY',
        message: 'La cantidad con descuento no puede superar la cantidad de la línea'
      },
      400
    );
  }

  const sets: string[] = [];
  const valores: unknown[] = [];
  if (input.name !== undefined) {
    sets.push('name = ?');
    valores.push(input.name);
  }
  if (input.quantity !== undefined) {
    sets.push('quantity = ?');
    valores.push(input.quantity);
  }
  if (input.unit !== undefined) {
    sets.push('unit = ?');
    valores.push(input.unit || null);
  }
  if (input.category !== undefined) {
    sets.push('category = ?');
    valores.push(input.category || 'other');
  }
  if (input.priceMinor !== undefined) {
    sets.push('price_minor = ?');
    valores.push(input.priceMinor);
  }
  if (input.offer !== undefined || input.discount !== undefined) {
    sets.push('offer_buy = ?');
    sets.push('offer_take = ?');
    sets.push('discount_kind = ?');
    sets.push('discount_value_minor = ?');
    sets.push('discount_percent_bps = ?');
    sets.push('discount_units = ?');
    valores.push(
      effectiveOffer?.buy ?? null,
      effectiveOffer?.take ?? null,
      effectiveDiscount?.kind ?? null,
      effectiveDiscount?.kind === 'amount' ? (effectiveDiscount.valueMinor ?? null) : null,
      effectiveDiscount?.kind === 'percent' ? (effectiveDiscount.percentBps ?? null) : null,
      effectiveDiscount?.units ?? null
    );
  }
  if (input.note !== undefined) {
    sets.push('note = ?');
    valores.push(input.note || null);
  }
  if (sets.length > 0) {
    db.prepare(
      `UPDATE receipt_items SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(...valores, linea.id);
  }
  return c.json({ success: true, data: { id: linea.id } });
});

receiptsRoutes.delete('/:id/items/:itemId', async (c) => {
  const userId = c.get('userId');
  const db = getDatabase();
  const recibo = filaDeRecibo(db, userId, c.req.param('id'));
  if (!recibo)
    return c.json(
      { success: false, error: 'RECEIPT_NOT_FOUND', message: 'Ticket no encontrado' },
      404
    );
  if (!permisoDeRevision(recibo.status)) {
    return c.json(
      { success: false, error: 'RECEIPT_NOT_EDITABLE', message: 'Este ticket no esta en revision' },
      409
    );
  }
  db.prepare('DELETE FROM receipt_items WHERE id = ? AND receipt_id = ?').run(
    c.req.param('itemId'),
    recibo.id
  );
  return c.json({ success: true, data: { ok: true } });
});

// ── confirmar: tienda + precios + inventario ──
receiptsRoutes.post('/:id/confirm', async (c) => {
  const userId = c.get('userId');
  const db = getDatabase();
  const recibo = filaDeRecibo(db, userId, c.req.param('id'));
  if (!recibo)
    return c.json(
      { success: false, error: 'RECEIPT_NOT_FOUND', message: 'Ticket no encontrado' },
      404
    );
  if (!permisoDeRevision(recibo.status)) {
    return c.json(
      {
        success: false,
        error: 'RECEIPT_NOT_CONFIRMABLE',
        message: 'Este ticket no esta listo para confirmar'
      },
      409
    );
  }
  const lineas = db
    .prepare('SELECT * FROM receipt_items WHERE receipt_id = ? ORDER BY position, created_at')
    .all(String(recibo.id)) as any[];
  if (lineas.length === 0) {
    return c.json(
      { success: false, error: 'NO_LINES', message: 'No hay lineas que confirmar' },
      409
    );
  }
  const duplicate = findDuplicateReceipt(db, recibo);
  if (duplicate || recibo.duplicate_of != null) {
    return c.json(
      {
        success: false,
        error: 'RECEIPT_DUPLICATE',
        message: 'Este ticket se parece a otro: di antes si es el mismo',
        data: duplicate
      },
      409
    );
  }

  const tienda = String(recibo.store ?? '').trim() || null;
  const householdId =
    typeof recibo.household_id === 'string' ? recibo.household_id : activeHouseholdId(db, userId);
  let storeId: string | null = null;
  let precios = 0;
  let pantryMoved = 0;
  let pantryMerged = 0;
  const productosParaBuscarImagen = new Set<string>();

  db.transaction(() => {
    if (householdId !== recibo.household_id) {
      db.prepare('UPDATE receipts SET household_id = ? WHERE id = ?').run(householdId, recibo.id);
      db.prepare('UPDATE ai_jobs SET household_id = ? WHERE receipt_id = ?').run(
        householdId,
        recibo.id
      );
    }
    ensurePantryCategories(db, userId, householdId);
    storeId = tienda
      ? registrarTienda(db, userId, tienda, householdId, {
          address: typeof recibo.store_address === 'string' ? recibo.store_address : null,
          latitude:
            typeof recibo.store_latitude === 'number' && Number.isFinite(recibo.store_latitude)
              ? recibo.store_latitude
              : null,
          longitude:
            typeof recibo.store_longitude === 'number' && Number.isFinite(recibo.store_longitude)
              ? recibo.store_longitude
              : null,
          attribution:
            recibo.store_attribution && recibo.store_attribution_url
              ? {
                  text: String(recibo.store_attribution),
                  url: String(recibo.store_attribution_url)
                }
              : undefined
        })
      : null;
    db.prepare('UPDATE receipts SET store_id = ? WHERE id = ?').run(storeId, recibo.id);
    const yaClasificado = isProductNameLinked(db, userId);
    const apuntaPrecio = db.prepare(
      `INSERT INTO price_observations
         (id, user_id, household_id, receipt_id, product_key, product_name, store_id, store_name,
          price_minor, quantity, unit, source, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'receipt', COALESCE(?, CURRENT_TIMESTAMP))`
    );
    for (const linea of lineas) {
      const cantidad = Number(linea.quantity) > 0 ? Number(linea.quantity) : 1;
      if (linea.price_minor !== null && linea.price_minor !== undefined) {
        apuntaPrecio.run(
          nanoid(),
          userId,
          householdId,
          recibo.id,
          productKeyOf(linea.name),
          linea.name,
          storeId,
          tienda,
          Math.trunc(Number(linea.price_minor)),
          cantidad,
          linea.unit ?? null,
          recibo.purchase_date ?? null
        );
        precios += 1;
      }

      const entrada = addPantryStock(
        db,
        { userId, householdId },
        {
          name: linea.name,
          quantity: cantidad,
          unit: linea.unit,
          category: linea.category
        }
      );
      if (entrada.outcome === 'merged') pantryMerged += 1;
      else pantryMoved += 1;
      const propuesta = JSON.parse(linea.product_proposal ?? 'null');
      if (propuesta && !yaClasificado(linea.name, tienda)) {
        proposeAction(db, userId, {
          kind: 'product_link',
          payload: { ...propuesta, name: linea.name, store: tienda },
          source: 'receipt'
        });
      }
      productosParaBuscarImagen.add(entrada.id);
    }

    db.prepare(
      `UPDATE receipts SET status = 'confirmed', confirmed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(recibo.id);
  })();

  for (const ingredientId of productosParaBuscarImagen) {
    try {
      queueProductImageSearch(db, userId, ingredientId);
    } catch {
      // La búsqueda de imagen no invalida la confirmación del ticket.
    }
  }

  return c.json({
    success: true,
    data: { pricesRecorded: precios, pantryMoved, pantryMerged, store: tienda }
  });
});

// ── duplicados ──
receiptsRoutes.post('/:id/duplicate', async (c) => {
  const { same } = duplicateAnswerSchema.parse(await c.req.json());
  const db = getDatabase();
  const recibo = filaDeRecibo(db, c.get('userId'), c.req.param('id'));
  if (!recibo)
    return c.json(
      { success: false, error: 'RECEIPT_NOT_FOUND', message: 'Ticket no encontrado' },
      404
    );
  const duplicate = findDuplicateReceipt(db, recibo);
  const answered = same ? duplicate !== null : duplicate !== null || recibo.duplicate_of != null;
  if (!answered) {
    return c.json(
      { success: false, error: 'RECEIPT_NOT_DUPLICATE', message: 'No hay aviso que contestar' },
      409
    );
  }
  db.prepare(
    `UPDATE receipts SET status = ?, duplicate_of = ?, duplicate_ignored = ?,
            updated_at = CURRENT_TIMESTAMP WHERE id = ?`
  ).run(
    same ? 'stopped' : recibo.duplicate_of == null ? recibo.status : 'review',
    same ? duplicate!.id : null,
    same ? 0 : 1,
    recibo.id
  );
  return c.json({ success: true, data: { archived: same } });
});

// ── parar y reintentar ──
receiptsRoutes.post('/:id/stop', async (c) => {
  const userId = c.get('userId');
  const db = getDatabase();
  const recibo = filaDeRecibo(db, userId, c.req.param('id'));
  if (!recibo)
    return c.json(
      { success: false, error: 'RECEIPT_NOT_FOUND', message: 'Ticket no encontrado' },
      404
    );
  const trabajo = db
    .prepare(
      `SELECT id FROM ai_jobs WHERE receipt_id = ? AND status IN ('queued', 'running') ORDER BY created_at DESC LIMIT 1`
    )
    .get(String(recibo.id)) as { id: string } | undefined;
  if (!trabajo) return c.json({ success: true, data: { stopped: 0 } });
  const cancelado = pararTrabajo(trabajo.id);
  if (!cancelado) {
    // estaba en cola sin correr: se marca parado a mano
    db.prepare(
      `UPDATE ai_jobs SET status = 'stopped', claim_generation = claim_generation + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(trabajo.id);
    db.prepare(
      `UPDATE receipts SET status = 'stopped', updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(recibo.id);
  }
  return c.json({ success: true, data: { stopped: 1 } });
});

receiptsRoutes.post('/:id/retry', async (c) => {
  const userId = c.get('userId');
  const db = getDatabase();
  const recibo = filaDeRecibo(db, userId, c.req.param('id'));
  if (!recibo)
    return c.json(
      { success: false, error: 'RECEIPT_NOT_FOUND', message: 'Ticket no encontrado' },
      404
    );
  if (recibo.status === 'queued' || recibo.status === 'analyzing') {
    return c.json({ success: true, data: { requeued: false, reason: 'already-running' } });
  }
  if (recibo.status === 'confirmed') {
    return c.json(
      {
        success: false,
        error: 'RECEIPT_ALREADY_CONFIRMED',
        message: 'Este ticket ya está confirmado'
      },
      409
    );
  }
  const trabajo = db
    .prepare('SELECT id FROM ai_jobs WHERE receipt_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(String(recibo.id)) as { id: string } | undefined;
  if (!trabajo)
    return c.json(
      { success: false, error: 'JOB_NOT_FOUND', message: 'No hay trabajo que reintentar' },
      404
    );
  db.prepare('UPDATE receipts SET duplicate_of = NULL WHERE id = ?').run(recibo.id);
  const reencolado = reencolar(trabajo.id);
  return c.json({ success: true, data: { requeued: reencolado } });
});

receiptsRoutes.delete('/:id', async (c) => {
  const userId = c.get('userId');
  const db = getDatabase();
  const recibo = filaDeRecibo(db, userId, c.req.param('id'));
  if (!recibo)
    return c.json(
      { success: false, error: 'RECEIPT_NOT_FOUND', message: 'Ticket no encontrado' },
      404
    );
  // Si su trabajo esta corriendo, se cancela antes: un fetch abortado es la unica forma
  // educada de borrar un ticket que la cola esta leyendo.
  const trabajo = db
    .prepare(
      `SELECT id, status FROM ai_jobs WHERE receipt_id = ? AND status IN ('queued', 'running') ORDER BY created_at DESC LIMIT 1`
    )
    .get(String(recibo.id)) as { id: string; status: string } | undefined;
  if (trabajo) pararTrabajo(trabajo.id);
  // Los CASCADE de SQLite solo corren con `PRAGMA foreign_keys = ON`, que esta base no promete:
  // las hijas se borran a mano y en ese orden, que es el que las deja sin huerfanas.
  db.prepare('DELETE FROM receipt_items WHERE receipt_id = ?').run(recibo.id);
  db.prepare('DELETE FROM ai_jobs WHERE receipt_id = ?').run(recibo.id);
  db.prepare('DELETE FROM receipts WHERE id = ?').run(recibo.id);
  for (const file of ficherosDeTicket(recibo)) deleteUpload(file.url);
  return c.json({ success: true, data: { ok: true } });
});

export { receiptsRoutes };
