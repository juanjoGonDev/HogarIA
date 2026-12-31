import { z } from 'zod';
import type { getDatabase } from '../config/database.js';
import { PROTECTED_PANTRY_KEY, findCategoryByKey } from './pantry-categories.js';
import { getUserScope } from './pantry-scope.js';
import { catalogCategoryOf } from './pantry-stock.js';

type Database = ReturnType<typeof getDatabase>;

export const expiredItemSchema = z.object({
  ingredientId: z.string().min(1),
  name: z.string().min(1),
  expiredOn: z.string().min(1)
});

export const itemCategorySchema = z.object({
  ingredientId: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  categoryName: z.string().nullable()
});

export interface StockProposal {
  kind: 'expired_item' | 'item_category';
  payload: unknown;
  /** A pantry that is not shared stays private to its owner. */
  personal: boolean;
}

export function stockProposals(db: Database, userId: string): StockProposal[] {
  const scope = getUserScope(userId);
  const shared =
    scope.householdId !== null &&
    db
      .prepare('SELECT 1 FROM households WHERE id = ? AND shared_pantry = 1')
      .get(scope.householdId) !== undefined;
  const items = db
    .prepare(
      `SELECT id, name, category, household_id, expiration_date,
              expiration_date IS NOT NULL AND date(expiration_date) < date('now') AS expired
         FROM ingredients
        WHERE ${scope.userClause} AND quantity > 0`
    )
    .all(...scope.userParams) as {
    id: string;
    name: string;
    category: string;
    household_id: string | null;
    expiration_date: string | null;
    expired: number;
  }[];

  return items.flatMap((item) => {
    const personal = !shared || item.household_id === null;
    const proposals: StockProposal[] = [];
    if (item.expired) {
      proposals.push({
        kind: 'expired_item',
        payload: { ingredientId: item.id, name: item.name, expiredOn: item.expiration_date },
        personal
      });
    }
    if (item.category === PROTECTED_PANTRY_KEY) {
      const key = catalogCategoryOf(item.name);
      const category = key
        ? findCategoryByKey(db, { userId, householdId: scope.householdId }, key)
        : undefined;
      if (category && category.key !== PROTECTED_PANTRY_KEY) {
        proposals.push({
          kind: 'item_category',
          payload: {
            ingredientId: item.id,
            name: item.name,
            category: category.key,
            categoryName: category.name
          },
          personal
        });
      }
    }
    return proposals;
  });
}

export function discardExpiredItem(
  db: Database,
  userId: string,
  { ingredientId, expiredOn }: z.infer<typeof expiredItemSchema>
): boolean {
  const scope = getUserScope(userId);
  return (
    db
      .prepare(
        `UPDATE ingredients SET quantity = 0, expiration_date = NULL, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND expiration_date = ? AND quantity > 0 AND ${scope.userClause}`
      )
      .run(ingredientId, expiredOn, ...scope.userParams).changes > 0
  );
}

export function moveItemToCategory(
  db: Database,
  userId: string,
  { ingredientId, category }: z.infer<typeof itemCategorySchema>
): boolean {
  const scope = getUserScope(userId);
  if (!findCategoryByKey(db, { userId, householdId: scope.householdId }, category)) return false;
  return (
    db
      .prepare(
        `UPDATE ingredients SET category = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND category = ? AND ${scope.userClause}`
      )
      .run(category, ingredientId, PROTECTED_PANTRY_KEY, ...scope.userParams).changes > 0
  );
}
