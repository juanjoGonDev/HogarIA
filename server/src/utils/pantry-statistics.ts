import type { getDatabase } from '../config/database.js';
import { readActiveHouseholdId } from './household-context.js';
import { productNamer } from './product-catalog.js';

type Database = ReturnType<typeof getDatabase>;

interface Share {
  key: string | null;
  totalMinor: number;
  count: number;
}

export interface SpendingStatistics {
  months: { month: string; totalMinor: number; receipts: number }[];
  byStore: Share[];
  byCategory: Share[];
  products: Share[];
}

function lastMonths(count: number, today: Date): string[] {
  return Array.from({ length: count }, (_, index) =>
    new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - (count - 1 - index), 1))
      .toISOString()
      .slice(0, 7)
  );
}

function ranking(shares: Map<string | null, Share>): Share[] {
  return [...shares.values()].sort((a, b) => b.totalMinor - a.totalMinor);
}

function add(shares: Map<string | null, Share>, key: string | null, minor: number): void {
  const share = shares.get(key) ?? { key, totalMinor: 0, count: 0 };
  share.totalMinor += minor;
  share.count += 1;
  shares.set(key, share);
}

/** What the home has spent, from its confirmed receipts. A line price is what was paid for it. */
export function spendingStatistics(
  db: Database,
  userId: string,
  monthCount: number,
  today = new Date()
): SpendingStatistics {
  const months = lastMonths(monthCount, today);
  const receipts = db
    .prepare(
      `SELECT r.id, NULLIF(TRIM(r.store), '') AS store,
              COALESCE(r.total_minor,
                (SELECT SUM(i.price_minor) FROM receipt_items i WHERE i.receipt_id = r.id), 0) AS total,
              substr(COALESCE(NULLIF(TRIM(r.purchase_date), ''), r.confirmed_at), 1, 7) AS month
         FROM receipts r
        WHERE (r.household_id = ? OR (r.household_id IS NULL AND r.user_id = ?))
          AND r.status = 'confirmed' AND COALESCE(NULLIF(TRIM(r.currency), ''), 'EUR') = 'EUR'`
    )
    .all(readActiveHouseholdId(db, userId), userId) as {
    id: string;
    store: string | null;
    total: number;
    month: string;
  }[];

  const byMonth = new Map(months.map((month) => [month, { month, totalMinor: 0, receipts: 0 }]));
  const byStore = new Map<string | null, Share>();
  const byCategory = new Map<string | null, Share>();
  const products = new Map<string | null, Share>();
  const nameOf = productNamer(db, userId);
  const linesOf = db.prepare(
    `SELECT name, category, price_minor FROM receipt_items
      WHERE receipt_id = ? AND price_minor IS NOT NULL`
  );

  for (const receipt of receipts) {
    const month = byMonth.get(receipt.month);
    if (!month) continue;
    month.totalMinor += receipt.total;
    month.receipts += 1;
    add(byStore, receipt.store, receipt.total);
    for (const line of linesOf.all(receipt.id) as {
      name: string;
      category: string;
      price_minor: number;
    }[]) {
      add(byCategory, line.category, line.price_minor);
      add(products, nameOf(line.name, receipt.store), line.price_minor);
    }
  }

  return {
    months: [...byMonth.values()],
    byStore: ranking(byStore),
    byCategory: ranking(byCategory),
    products: ranking(products).slice(0, 10)
  };
}
