import type Database from 'better-sqlite3';
import { canonicalPantryUnit, convertPantryQuantity } from './pantry-unit.js';

export type PantryStockRow = {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  expiration_date: string | null;
  location: string | null;
};

type StockEntry = {
  quantity: number;
  unit?: string | null;
  expirationDate?: string | null;
  location?: string | null;
};

/** Suma a la primera ficha compatible o reutiliza una agotada; `null` si hace falta otra ficha. */
export function mergePantryStock(
  db: Database.Database,
  rows: readonly PantryStockRow[],
  entry: StockEntry
): { id: string; outcome: 'merged' | 'restocked' } | null {
  const unit = canonicalPantryUnit(entry.unit);
  for (const row of rows) {
    if (Number(row.quantity) <= 0) continue;
    if (entry.expirationDate && entry.expirationDate !== row.expiration_date) continue;
    if (entry.location && entry.location !== (row.location ?? 'pantry')) continue;
    const quantity = convertPantryQuantity(entry.quantity, unit, row.unit);
    if (quantity === null) continue;
    db.prepare(
      'UPDATE ingredients SET quantity = ROUND(quantity + ?, 6), updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(quantity, row.id);
    return { id: row.id, outcome: 'merged' };
  }
  const empty = rows.find((row) => Number(row.quantity) <= 0);
  if (!empty) return null;
  db.prepare(
    `UPDATE ingredients SET quantity = ?, unit = ?, expiration_date = COALESCE(?, expiration_date),
       location = COALESCE(?, location), updated_at = CURRENT_TIMESTAMP WHERE id = ?`
  ).run(entry.quantity, unit, entry.expirationDate ?? null, entry.location ?? null, empty.id);
  return { id: empty.id, outcome: 'restocked' };
}
