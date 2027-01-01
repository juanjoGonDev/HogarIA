import { nanoid } from 'nanoid';
import type { z } from 'zod';
import type { getDatabase } from '../config/database.js';
import { productLinkSchema, type ProductLink } from '../schemas/product-catalog.schema.js';
import { hasHouseholdPermission } from './household-permissions.js';
import { ownerScope } from './household-scope.js';
import {
  PLAN_KINDS,
  planActionSummary,
  planMealsSchema,
  planTasksSchema,
  type PlanProposal
} from './plan-actions.js';
import { linkProductName, namesWithoutSize } from './product-catalog.js';
import { productKeyOf } from './product-key.js';
import {
  discardExpiredItem,
  expiredItemSchema,
  itemCategorySchema,
  moveItemToCategory,
  stockProposals
} from './stock-actions.js';

/**
 * The inbox of suggested changes. Nothing here has happened yet: a kind says what a proposal looks
 * like, what makes two of them the same, and what accepting it does. A new kind of suggestion is one
 * more entry in this table.
 */

type Database = ReturnType<typeof getDatabase>;

interface ActionKind<T> {
  schema: z.ZodType<T>;
  dedupeKey: (payload: any) => string;
  /** False when the reason is gone or an answer is missing: the action stays unresolved. */
  apply: (db: Database, userId: string, payload: T) => boolean;
  /** What the list shows when the whole proposal is too large to send with it. */
  summary?: (payload: T) => Record<string, unknown>;
}

/** Plans are confirmed in the planning screens, which validate them again: never from the inbox. */
const planKind = <T extends PlanProposal>(schema: z.ZodType<T>): ActionKind<any> => ({
  schema,
  dedupeKey: ({ proposalId }) => proposalId,
  apply: () => false,
  summary: planActionSummary
});

const nameAndStore = ({ name, store }: ProductLink): string =>
  `${productKeyOf(name)}|${productKeyOf(store)}`;

const kind = <T>(definition: ActionKind<T>): ActionKind<any> => definition;

export const ACTION_KINDS: Record<string, ActionKind<any>> = {
  product_link: kind<ProductLink>({
    schema: productLinkSchema,
    dedupeKey: nameAndStore,
    apply: (db, userId, link) => {
      linkProductName(db, userId, link);
      return true;
    }
  }),
  product_size: kind<ProductLink>({
    schema: productLinkSchema,
    dedupeKey: nameAndStore,
    apply: (db, userId, link) => {
      if (link.contentAmount == null) return false;
      linkProductName(db, userId, link);
      return true;
    }
  }),
  expired_item: kind({
    schema: expiredItemSchema,
    dedupeKey: ({ ingredientId, expiredOn }) => `${ingredientId}|${expiredOn}`,
    apply: discardExpiredItem
  }),
  item_category: kind({
    schema: itemCategorySchema,
    dedupeKey: ({ ingredientId, category }) => `${ingredientId}|${category}`,
    apply: moveItemToCategory
  }),
  household_meals: planKind(planMealsSchema),
  household_tasks: planKind(planTasksSchema)
};

/** Worked out from what is stored, so they come and go with their reason. */
const DERIVED_KINDS = ['product_size', 'expired_item', 'item_category'];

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

/** The actions this person may see or, with `edit`, resolve: plans follow the calendar permission. */
function actionScope(db: Database, userId: string, access: 'view' | 'edit' = 'view') {
  const scope = ownerScope(db, userId);
  const pantry = hasHouseholdPermission(db, userId, `pantry.${access}`);
  const plans = hasHouseholdPermission(db, userId, 'calendar.edit');
  const planKinds = PLAN_KINDS.map((name) => `'${name}'`).join(', ');
  const kinds = [
    ...(pantry ? [] : [`kind IN (${planKinds})`]),
    ...(plans ? [] : [`kind NOT IN (${planKinds})`])
  ];
  return { ...scope, clause: [scope.clause, ...kinds].join(' AND ') };
}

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
  input: { kind: string; payload: unknown; source: string; personal?: boolean }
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
    input.personal ? null : scope.owner.householdId,
    input.personal ? userId : scope.owner.userId,
    input.kind,
    definition.dedupeKey(parsed.data),
    JSON.stringify(parsed.data),
    input.source
  );
  return true;
}

/** Brings the derived suggestions up to date: adds the new ones and drops those without a reason. */
export function refreshDerivedActions(db: Database, userId: string): void {
  const scope = ownerScope(db, userId);
  db.transaction(() => {
    const wanted = [
      ...namesWithoutSize(db, userId).map(({ link, personal }) => ({
        kind: 'product_size',
        payload: link as unknown,
        personal
      })),
      ...stockProposals(db, userId)
    ];
    const identity = (actionKind: string, dedupeKey: string, personal: boolean) =>
      JSON.stringify([actionKind, dedupeKey, personal || scope.owner.householdId === null]);
    const reasons = new Set(
      wanted.map((item) =>
        identity(item.kind, ACTION_KINDS[item.kind].dedupeKey(item.payload), item.personal)
      )
    );
    const waiting = db
      .prepare(
        `SELECT id, kind, dedupe_key, household_id FROM pending_actions
          WHERE status = 'pending' AND kind IN (SELECT value FROM json_each(?)) AND ${scope.clause}`
      )
      .all(JSON.stringify(DERIVED_KINDS), ...scope.params) as {
      id: string;
      kind: string;
      dedupe_key: string;
      household_id: string | null;
    }[];
    const drop = db.prepare('DELETE FROM pending_actions WHERE id = ?');
    for (const row of waiting) {
      if (!reasons.has(identity(row.kind, row.dedupe_key, row.household_id === null))) {
        drop.run(row.id);
      }
    }
    for (const item of wanted) proposeAction(db, userId, { ...item, source: 'stock' });
  })();
}

export function countPendingByKind(db: Database, userId: string): Record<string, number> {
  const scope = actionScope(db, userId);
  const rows = db
    .prepare(
      `SELECT kind, COUNT(*) AS n FROM pending_actions
        WHERE status = 'pending' AND ${scope.clause} GROUP BY kind`
    )
    .all(...scope.params) as { kind: string; n: number }[];
  return Object.fromEntries(rows.map((row) => [row.kind, row.n]));
}

export function countPendingActions(db: Database, userId: string): number {
  const scope = actionScope(db, userId);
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
  options: { resolved: boolean; limit: number; offset: number; kind?: string }
): { actions: PendingAction[]; total: number } {
  const scope = actionScope(db, userId);
  const where = `status ${options.resolved ? '<>' : '='} 'pending' AND ${scope.clause}
    AND (? IS NULL OR kind = ?)`;
  const params = [...scope.params, options.kind ?? null, options.kind ?? null];
  const order = options.resolved
    ? 'resolved_at DESC'
    : "created_at DESC, COALESCE(json_extract(payload, '$.product'), json_extract(payload, '$.name'))";
  const rows = db
    .prepare(`SELECT * FROM pending_actions WHERE ${where} ORDER BY ${order}, id LIMIT ? OFFSET ?`)
    .all(...params, options.limit, options.offset);
  const { n } = db
    .prepare(`SELECT COUNT(*) AS n FROM pending_actions WHERE ${where}`)
    .get(...params) as { n: number };
  const actions = rows.map(toAction).map((action) => ({
    ...action,
    payload: ACTION_KINDS[action.kind]?.summary?.(action.payload) ?? action.payload
  }));
  return { actions, total: n };
}

export function findAction(db: Database, userId: string, id: string): PendingAction | null {
  const scope = actionScope(db, userId, 'edit');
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
        if (!definition?.apply(db, userId, action.payload)) continue;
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
