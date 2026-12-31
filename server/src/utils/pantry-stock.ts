import type Database from 'better-sqlite3';
import { nanoid } from 'nanoid';
import {
  PROTECTED_PANTRY_KEY,
  ensureDefaultCategories,
  findCategoryByKey,
  isBakeryProduct,
  type Scope
} from './pantry-categories.js';
import { getUserScope } from './pantry-scope.js';
import { mergePantryStock, type PantryStockRow } from './pantry-stock-merge.js';
import { canonicalPantryUnit } from './pantry-unit.js';
import { productKeyOf } from './product-key.js';
import { CATALOGO_PRODUCTOS } from './supermarket-catalog.js';

export type PantryStockEntry = {
  name: string;
  quantity: number;
  unit?: string | null;
  /** Sin categoria, la decide el producto. */
  category?: string | null;
  expirationDate?: string | null;
  location?: string | null;
  image?: string | null;
  barcode?: string | null;
  notes?: string | null;
};

function findRows(
  db: Database.Database,
  userId: string,
  householdId: string | null | undefined,
  name: string
): PantryStockRow[] {
  const scope = getUserScope(userId, householdId);
  const key = productKeyOf(name);
  return (
    db
      .prepare(`SELECT * FROM ingredients WHERE ${scope.userClause} ORDER BY created_at, id`)
      .all(...scope.userParams) as PantryStockRow[]
  ).filter((row) => productKeyOf(row.name) === key);
}

export function findPantryProduct(
  db: Database.Database,
  userId: string,
  name: string
): PantryStockRow | null {
  const rows = findRows(db, userId, undefined, name);
  return rows.find((row) => Number(row.quantity) > 0) ?? rows[0] ?? null;
}

export function catalogCategoryOf(name: string): string | null {
  const key = productKeyOf(name);
  return (
    CATALOGO_PRODUCTOS.find((product) => productKeyOf(product.name) === key)?.category ??
    (isBakeryProduct(name) ? 'bakery' : null)
  );
}

function resolveCategory(db: Database.Database, scope: Scope, entry: PantryStockEntry): string {
  const wanted = entry.category ?? catalogCategoryOf(entry.name);
  return wanted && findCategoryByKey(db, scope, wanted) ? wanted : PROTECTED_PANTRY_KEY;
}

/** Unica puerta para meter stock en el inventario, venga de donde venga. */
export function addPantryStock(
  db: Database.Database,
  scope: Scope,
  entry: PantryStockEntry
): { id: string; outcome: 'created' | 'restocked' | 'merged' } {
  ensureDefaultCategories(db, scope.userId, scope.householdId);
  const merged = mergePantryStock(
    db,
    findRows(db, scope.userId, scope.householdId, entry.name),
    entry
  );
  if (merged) {
    const chosen = entry.category ? resolveCategory(db, scope, entry) : PROTECTED_PANTRY_KEY;
    db.prepare(
      `UPDATE ingredients SET category = CASE WHEN category = ? THEN ? ELSE category END,
         image = COALESCE(image, ?), barcode = COALESCE(barcode, ?), notes = COALESCE(notes, ?)
       WHERE id = ?`
    ).run(
      PROTECTED_PANTRY_KEY,
      chosen,
      entry.image ?? null,
      entry.barcode ?? null,
      entry.notes ?? null,
      merged.id
    );
    return merged;
  }
  const id = nanoid();
  db.prepare(
    `INSERT INTO ingredients (id, user_id, household_id, name, category, quantity, unit, expiration_date, location, image, barcode, notes, aliases)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]')`
  ).run(
    id,
    scope.userId,
    scope.householdId,
    entry.name.trim(),
    resolveCategory(db, scope, entry),
    entry.quantity,
    canonicalPantryUnit(entry.unit),
    entry.expirationDate ?? null,
    entry.location ?? 'pantry',
    entry.image ?? null,
    entry.barcode ?? null,
    entry.notes ?? null
  );
  return { id, outcome: 'created' };
}
