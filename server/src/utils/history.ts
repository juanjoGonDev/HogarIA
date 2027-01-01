import type { Database } from 'better-sqlite3';
import { z } from 'zod';
import { activeHouseholdId, canManageHouseholdAiSettings } from './household-context.js';

const RETENTION_COLUMN = { receipts: 'receipt_history_days', ai: 'ai_history_days' } as const;
type HistoryName = keyof typeof RETENTION_COLUMN;

/** Null keeps everything in view. */
export const historyRetentionSchema = z
  .object({ days: z.number().int().min(1).max(3650).nullable() })
  .strict();

export function historyRetentionDays(
  db: Database,
  userId: string,
  history: HistoryName
): number | null {
  const days = db
    .prepare(`SELECT ${RETENTION_COLUMN[history]} FROM users WHERE id = ?`)
    .pluck()
    .get(userId) as number | null | undefined;
  return days ?? null;
}

export function saveHistoryRetention(
  db: Database,
  userId: string,
  history: HistoryName,
  days: number | null
): void {
  db.prepare(`UPDATE users SET ${RETENTION_COLUMN[history]} = ? WHERE id = ?`).run(days, userId);
}

export type SqlFilter = { sql: string; params: unknown[] };

/** Old entries are only left out of the list, so nothing that depends on them is lost. */
export function retainedSince(column: string, days: number | null): SqlFilter[] {
  return days === null
    ? []
    : [{ sql: `datetime(${column}) >= datetime('now', ?)`, params: [`-${days} days`] }];
}

export function matchesText(columns: string, text: string | undefined): SqlFilter[] {
  return text?.trim()
    ? [{ sql: `instr(search_text(${columns}), search_text(?)) > 0`, params: [text.trim()] }]
    : [];
}

export function joinFilters(filters: SqlFilter[]): SqlFilter {
  return {
    sql: filters.map(({ sql }) => `(${sql})`).join(' AND '),
    params: filters.flatMap(({ params }) => params)
  };
}

export function readPage(query: (name: string) => string | undefined) {
  const limit = Number(query('limit'));
  const offset = Number(query('offset'));
  return {
    limit: Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 50,
    offset: Number.isInteger(offset) && offset > 0 ? offset : 0
  };
}

/** Internet photo searches share the queue but ask no AI. */
const IS_AI = "j.kind <> 'product_image_search'";
const ABOUT = `COALESCE(j.subject, (SELECT COALESCE(NULLIF(TRIM(r.store), ''), r.file_name)
                                      FROM receipts r WHERE r.id = j.receipt_id))`;
const ACTIVITY_COLUMNS = `j.id, j.kind, j.status, ${ABOUT} AS about, j.error_code AS errorCode,
  j.created_at AS createdAt, j.started_at AS startedAt, j.finished_at AS finishedAt`;

/** Whoever manages the household's AI sees all of its use; anyone else sees their own. */
function activityScope(db: Database, userId: string): SqlFilter {
  const householdId = activeHouseholdId(db, userId);
  return householdId && canManageHouseholdAiSettings(db, userId)
    ? { sql: 'j.household_id = ?', params: [householdId] }
    : { sql: 'j.household_id IS ? AND j.user_id = ?', params: [householdId, userId] };
}

export function runningAiActivity(db: Database, userId: string) {
  const where = joinFilters([
    activityScope(db, userId),
    { sql: `${IS_AI} AND j.status IN ('queued', 'running')`, params: [] }
  ]);
  return db
    .prepare(
      `SELECT ${ACTIVITY_COLUMNS} FROM ai_jobs j WHERE ${where.sql}
        ORDER BY j.status = 'running' DESC, j.created_at, j.id LIMIT 100`
    )
    .all(...where.params);
}

export function aiActivityHistory(
  db: Database,
  userId: string,
  query: (name: string) => string | undefined
) {
  const { limit, offset } = readPage(query);
  const retentionDays = historyRetentionDays(db, userId, 'ai');
  const kind = query('kind');
  const status = query('status');
  const where = joinFilters([
    activityScope(db, userId),
    { sql: `${IS_AI} AND j.status IN ('done', 'failed', 'stopped')`, params: [] },
    ...(kind ? [{ sql: 'j.kind = ?', params: [kind] }] : []),
    ...(status ? [{ sql: 'j.status = ?', params: [status] }] : []),
    ...matchesText(ABOUT, query('q')),
    ...retainedSince('j.created_at', retentionDays)
  ]);
  const total = db
    .prepare(`SELECT COUNT(*) FROM ai_jobs j WHERE ${where.sql}`)
    .pluck()
    .get(...where.params) as number;
  const data = db
    .prepare(
      `SELECT ${ACTIVITY_COLUMNS} FROM ai_jobs j WHERE ${where.sql}
        ORDER BY datetime(COALESCE(j.finished_at, j.created_at)) DESC, j.id DESC LIMIT ? OFFSET ?`
    )
    .all(...where.params, limit, offset);
  return {
    data,
    pagination: { offset, limit, total, hasMore: offset + data.length < total },
    retentionDays
  };
}
