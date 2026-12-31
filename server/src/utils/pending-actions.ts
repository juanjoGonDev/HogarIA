import { nanoid } from 'nanoid';
import type { z } from 'zod';
import type { getDatabase } from '../config/database.js';
import { productLinkSchema, type ProductLink } from '../schemas/product-catalog.schema.js';
import { ownerScope } from './household-scope.js';
import { linkProductName } from './product-catalog.js';
import { productKeyOf } from './product-key.js';

/**
 * The inbox of changes the AI suggests. Nothing here has happened yet: a kind says what a proposal looks
 * like, what makes two of them the same, and what accepting it does. A new kind of suggestion is one
 * more entry in this table.
 */

type Database = ReturnType<typeof getDatabase>;

interface ActionKind<T> {
  schema: z.ZodType<T>;
  dedupeKey: (payload: any) => string;
  apply: (db: Database, userId: string, payload: T) => void;
}

const kind = <T>(definition: ActionKind<T>): ActionKind<any> => definition;

export const ACTION_KINDS: Record<string, ActionKind<any>> = {
  product_link: kind<ProductLink>({
    schema: productLinkSchema,
    dedupeKey: ({ name, store }) => `${productKeyOf(name)}|${productKeyOf(store)}`,
    apply: linkProductName
  })
};

export type ActionStatus = 'pending' | 'accepted' | 'reviewed';

export interface PendingAction {
  id: string;
  kind: string;
  status: ActionStatus;
  payload: Record<string, unknown>;
  source: string;
  createdAt: string;
  resolvedAt: string | null;
}

const toAction = (row: any): PendingAction => ({
  id: row.id,
  kind: row.kind,
  status: row.status,
  payload: JSON.parse(row.payload),
  source: row.source,
  createdAt: row.created_at,
  resolvedAt: row.resolved_at
});

/** Pending or already answered: either way it is not asked again. */
export function isActionKnown(
  db: Database,
  userId: string,
  actionKind: string,
  payload: unknown
): boolean {
  const scope = ownerScope(db, userId);
  return (
    db
      .prepare(
        `SELECT 1 FROM pending_actions WHERE kind = ? AND dedupe_key = ? AND ${scope.clause}`
      )
      .get(actionKind, ACTION_KINDS[actionKind].dedupeKey(payload), ...scope.params) !== undefined
  );
}

/** Adds a proposal unless the home already has, or already answered, the same one. */
export function proposeAction(
  db: Database,
  userId: string,
  input: { kind: string; payload: unknown; source: string }
): boolean {
  const definition = ACTION_KINDS[input.kind];
  const parsed = definition.schema.safeParse(input.payload);
  if (!parsed.success) return false;
  if (isActionKnown(db, userId, input.kind, parsed.data)) return false;
  const scope = ownerScope(db, userId);
  db.prepare(
    `INSERT INTO pending_actions (id, household_id, user_id, kind, dedupe_key, payload, source)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    nanoid(),
    scope.owner.householdId,
    scope.owner.userId,
    input.kind,
    definition.dedupeKey(parsed.data),
    JSON.stringify(parsed.data),
    input.source
  );
  return true;
}

export function countPendingActions(db: Database, userId: string): number {
  const scope = ownerScope(db, userId);
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM pending_actions WHERE status = 'pending' AND ${scope.clause}`
      )
      .get(...scope.params) as { n: number }
  ).n;
}

export function listActions(
  db: Database,
  userId: string,
  options: { resolved: boolean; limit: number; offset: number }
): { actions: PendingAction[]; total: number } {
  const scope = ownerScope(db, userId);
  const where = `status ${options.resolved ? '<>' : '='} 'pending' AND ${scope.clause}`;
  const order = options.resolved
    ? 'resolved_at DESC'
    : "created_at DESC, json_extract(payload, '$.product')";
  const rows = db
    .prepare(`SELECT * FROM pending_actions WHERE ${where} ORDER BY ${order}, id LIMIT ? OFFSET ?`)
    .all(...scope.params, options.limit, options.offset);
  const { n } = db
    .prepare(`SELECT COUNT(*) AS n FROM pending_actions WHERE ${where}`)
    .get(...scope.params) as { n: number };
  return { actions: rows.map(toAction), total: n };
}

export function findAction(db: Database, userId: string, id: string): PendingAction | null {
  const scope = ownerScope(db, userId);
  const row = db
    .prepare(`SELECT * FROM pending_actions WHERE id = ? AND ${scope.clause}`)
    .get(id, ...scope.params);
  return row ? toAction(row) : null;
}

export function editAction(
  db: Database,
  userId: string,
  action: PendingAction,
  payload: unknown
): PendingAction | null {
  const definition = ACTION_KINDS[action.kind];
  const value = definition?.schema.safeParse(payload);
  // An edit changes the answer, never what the question was about.
  if (
    !value?.success ||
    definition.dedupeKey(value.data) !== definition.dedupeKey(action.payload)
  ) {
    return null;
  }
  db.prepare("UPDATE pending_actions SET payload = ? WHERE id = ? AND status = 'pending'").run(
    JSON.stringify(value.data),
    action.id
  );
  return findAction(db, userId, action.id);
}

/** Each action is resolved once: a second click, or another member, finds it already answered. */
export function resolveActions(
  db: Database,
  userId: string,
  ids: string[],
  decision: 'accept' | 'review' | 'reopen'
): number {
  return db.transaction(() => {
    let resolved = 0;
    for (const id of new Set(ids)) {
      const action = findAction(db, userId, id);
      const expected = decision === 'reopen' ? 'reviewed' : 'pending';
      if (action?.status !== expected) continue;
      if (decision === 'accept') {
        const definition = ACTION_KINDS[action.kind];
        if (!definition) continue;
        definition.apply(db, userId, action.payload);
      }
      const status = { accept: 'accepted', review: 'reviewed', reopen: 'pending' }[decision];
      db.prepare(
        `UPDATE pending_actions
            SET status = ?, resolved_by = ?,
                resolved_at = CASE WHEN ? = 'pending' THEN NULL ELSE CURRENT_TIMESTAMP END
          WHERE id = ?`
      ).run(status, decision === 'reopen' ? null : userId, status, id);
      resolved += 1;
    }
    return resolved;
  })();
}
