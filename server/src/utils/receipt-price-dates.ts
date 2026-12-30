import type { getDatabase } from '../config/database.js';

export function syncReceiptPriceDates(db: ReturnType<typeof getDatabase>, receiptId: string): void {
  db.prepare(
    `UPDATE price_observations
     SET observed_at = (
       SELECT COALESCE(r.purchase_date, r.confirmed_at, r.created_at)
       FROM receipts r WHERE r.id = price_observations.receipt_id
     )
     WHERE receipt_id = ? AND source = 'receipt'`
  ).run(receiptId);
}
