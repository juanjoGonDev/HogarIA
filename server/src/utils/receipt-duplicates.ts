import type { Database } from 'better-sqlite3';
import { normalizeProductName } from './product-key.js';
import { ficherosDeTicket, leerTicket } from './ticket-files.js';

const WEIGHTS = { day: 35, lines: 35, total: 20, store: 10 };
const MIN_SIMILARITY = 80;
/** Below this, too little is known about one of the two to say anything. */
const MIN_KNOWN_WEIGHT = 60;

type Row = Record<string, unknown>;
type Line = { name: string; price_minor: number | null };

export type DuplicateReceipt = {
  id: string;
  store: string | null;
  purchaseDate: string | null;
  totalMinor: number | null;
  similarity: number;
};

/** Share of two lists that pairs up, each element used once. */
function overlap(left: unknown[], right: unknown[]): number {
  if (left.length === 0 || right.length === 0) return 0;
  const pending = [...right];
  const paired = left.filter((value) => {
    const index = pending.indexOf(value);
    if (index >= 0) pending.splice(index, 1);
    return index >= 0;
  });
  return (2 * paired.length) / (left.length + right.length);
}

/** The AI may word a product in two ways, but the printed prices stay the same. */
function linesInCommon(left: Line[], right: Line[]): number {
  const names = (lines: Line[]) => lines.map(({ name }) => normalizeProductName(name));
  const prices = (lines: Line[]) =>
    lines.flatMap(({ price_minor }) => (price_minor === null ? [] : [price_minor]));
  return Math.max(overlap(names(left), names(right)), overlap(prices(left), prices(right)));
}

function sameStore(left: string, right: string): boolean {
  return left.includes(right) || right.includes(left);
}

/** From 0 to 100. */
export function receiptSimilarity(left: Row, leftLines: Line[], right: Row, rightLines: Line[]) {
  const compared: [number, number][] = [];
  const compare = (weight: number, a: unknown, b: unknown, score: () => number) => {
    if (a && b) compared.push([weight, score()]);
  };
  compare(WEIGHTS.day, left.purchase_date, right.purchase_date, () =>
    Number(left.purchase_date === right.purchase_date)
  );
  compare(WEIGHTS.total, left.total_minor, right.total_minor, () =>
    Number(left.total_minor === right.total_minor)
  );
  const stores = [left.store, right.store].map((store) => normalizeProductName(store as string));
  compare(WEIGHTS.store, stores[0], stores[1], () => Number(sameStore(stores[0], stores[1])));
  compare(WEIGHTS.lines, leftLines.length, rightLines.length, () =>
    linesInCommon(leftLines, rightLines)
  );
  const known = compared.reduce((sum, [weight]) => sum + weight, 0);
  if (known < MIN_KNOWN_WEIGHT) return 0;
  return (100 * compared.reduce((sum, [weight, score]) => sum + weight * score, 0)) / known;
}

const SAME_HOME = '(household_id = ? OR (household_id IS NULL AND ? IS NULL AND user_id = ?))';

function describe(receipt: Row, similarity: number): DuplicateReceipt {
  return {
    id: String(receipt.id),
    store: receipt.store as string | null,
    purchaseDate: receipt.purchase_date as string | null,
    totalMinor: receipt.total_minor as number | null,
    similarity: Math.round(similarity)
  };
}

/** The receipt this one seems to repeat, unless someone already said it does not. */
export function findDuplicateReceipt(db: Database, receipt: Row): DuplicateReceipt | null {
  if (
    receipt.duplicate_ignored === 1 ||
    !['review', 'failed', 'stopped'].includes(String(receipt.status))
  )
    return null;
  const linesOf = db.prepare('SELECT name, price_minor FROM receipt_items WHERE receipt_id = ?');
  const lines = linesOf.all(receipt.id) as Line[];
  if (lines.length === 0) return null;
  // A different day can never reach the threshold.
  const candidates = db
    .prepare(
      `SELECT * FROM receipts
        WHERE id <> ? AND ${SAME_HOME}
          AND (purchase_date IS NULL OR ? IS NULL OR purchase_date = ?)
          AND (status = 'confirmed' OR (status = 'review'
               AND rowid < (SELECT rowid FROM receipts WHERE id = ?)))`
    )
    .all(
      receipt.id,
      receipt.household_id,
      receipt.household_id,
      receipt.user_id,
      receipt.purchase_date,
      receipt.purchase_date,
      receipt.id
    ) as Row[];
  const best = candidates
    .map((candidate) => ({
      candidate,
      similarity: receiptSimilarity(receipt, lines, candidate, linesOf.all(candidate.id) as Line[])
    }))
    .sort((a, b) => b.similarity - a.similarity)[0];
  return best && best.similarity >= MIN_SIMILARITY
    ? describe(best.candidate, best.similarity)
    : null;
}

/** The same files again are the same receipt, so they need no reading. */
export function findSameFiles(
  db: Database,
  owner: { userId: string; householdId: string | null },
  files: Buffer[]
): DuplicateReceipt | null {
  const size = files.reduce((total, file) => total + file.byteLength, 0);
  const candidates = db
    .prepare(
      `SELECT * FROM receipts
        WHERE file_bytes = ? AND ${SAME_HOME} AND status NOT IN ('failed', 'stopped')
        ORDER BY created_at DESC LIMIT 20`
    )
    .all(size, owner.householdId, owner.householdId, owner.userId) as Row[];
  const same = candidates.find((candidate) => {
    const stored = ficherosDeTicket(candidate);
    return (
      stored.length === files.length &&
      stored.every(({ url }) => {
        const body = leerTicket(url);
        return body !== null && files.some((file) => file.equals(body));
      })
    );
  });
  return same ? describe(same, 100) : null;
}

/** What an archived receipt repeats, while that one still exists. */
export function archivedOriginal(db: Database, receipt: Row): DuplicateReceipt | null {
  const original = db.prepare('SELECT * FROM receipts WHERE id = ?').get(receipt.duplicate_of) as
    Row | undefined;
  return original ? describe(original, 100) : null;
}
