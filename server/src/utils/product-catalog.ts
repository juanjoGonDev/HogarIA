import { unitPrice } from './unit-price.js';
import { nanoid } from 'nanoid';
import type { getDatabase } from '../config/database.js';
import type { ProductLink } from '../schemas/product-catalog.schema.js';
import { ownerScope } from './household-scope.js';
import { canonicalPantryUnit, convertPantryQuantity } from './pantry-unit.js';
import { productKeyOf } from './product-key.js';

/**
 * Product > format > name printed by a store > price paid. Prices and stock keep their own rows: a link
 * only says what a printed name stands for, so undoing one never loses data.
 */

type Database = ReturnType<typeof getDatabase>;
type ContentUnit = 'g' | 'ml' | 'unit';
export type PriceUnit = 'kg' | 'l' | 'unit';

export interface ProductFormat {
  id: string;
  brand: string;
  packCount: number;
  contentAmount: number | null;
  contentUnit: ContentUnit | null;
}

interface CatalogName {
  personal: boolean;
  nameKey: string;
  storeKey: string;
  productId: string;
  productName: string;
  productKey: string;
  format: ProductFormat;
}

export interface Offer {
  store: string | null;
  name: string;
  format: ProductFormat | null;
  observedAt: string;
  /** What one unit of `soldBy` costs at the till. */
  paidMinor: number;
  soldBy: string;
  comparable: { minor: number; unit: PriceUnit } | null;
}

export interface PriceComparison {
  product: { id: string; name: string } | null;
  offers: Offer[];
  cheapest: Offer | null;
}

const storeKeyOf = (store: string | null | undefined): string => productKeyOf(store);

function toBaseContent(link: ProductLink): { amount: number | null; unit: ContentUnit | null } {
  if (link.contentAmount == null || link.contentUnit == null) return { amount: null, unit: null };
  if (link.contentUnit === 'unit') return { amount: link.contentAmount, unit: 'unit' };
  if (link.contentUnit === 'cl') return { amount: link.contentAmount * 10, unit: 'ml' };
  const unit = link.contentUnit === 'g' || link.contentUnit === 'kg' ? 'g' : 'ml';
  return { amount: convertPantryQuantity(link.contentAmount, link.contentUnit, unit), unit };
}

/** Records what a printed name stands for, replacing any earlier answer for the same name and store. */
export function linkProductName(db: Database, userId: string, link: ProductLink): void {
  const scope = ownerScope(db, userId);
  const { householdId, userId: ownerId } = scope.owner;
  const content = toBaseContent(link);
  const brand = link.brand ?? '';
  const productKey = productKeyOf(link.product);

  db.transaction(() => {
    const existing = db
      .prepare(`SELECT id FROM products WHERE name_key = ? AND ${scope.clause} ORDER BY user_id`)
      .get(productKey, ...scope.params) as { id: string } | undefined;
    const productId = existing?.id ?? nanoid();
    if (!existing) {
      db.prepare(
        'INSERT INTO products (id, household_id, user_id, name, name_key) VALUES (?, ?, ?, ?, ?)'
      ).run(productId, householdId, ownerId, link.product, productKey);
    }

    const sameFormat = db
      .prepare(
        `SELECT id FROM product_formats
          WHERE product_id = ? AND brand = ? COLLATE NOCASE AND pack_count = ?
            AND content_amount IS ? AND content_unit IS ?`
      )
      .get(productId, brand, link.packCount, content.amount, content.unit) as
      { id: string } | undefined;
    const formatId = sameFormat?.id ?? nanoid();
    if (!sameFormat) {
      db.prepare(
        `INSERT INTO product_formats (id, product_id, brand, pack_count, content_amount, content_unit)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(formatId, productId, brand, link.packCount, content.amount, content.unit);
    }

    removeName(db, userId, link.name, link.store);
    db.prepare(
      `INSERT INTO product_names (id, household_id, user_id, format_id, label, name_key, store_key)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      nanoid(),
      householdId,
      ownerId,
      formatId,
      link.name,
      productKeyOf(link.name),
      storeKeyOf(link.store)
    );
    dropUnusedProducts(db);
  })();
}

export function unlinkProductName(
  db: Database,
  userId: string,
  name: string,
  store: string | null | undefined
): boolean {
  return db.transaction(() => {
    const removed = removeName(db, userId, name, store) || removeName(db, userId, name, null);
    dropUnusedProducts(db);
    return removed;
  })();
}

function removeName(
  db: Database,
  userId: string,
  name: string,
  store: string | null | undefined
): boolean {
  const scope = ownerScope(db, userId);
  return (
    db
      .prepare(`DELETE FROM product_names WHERE name_key = ? AND store_key = ? AND ${scope.clause}`)
      .run(productKeyOf(name), storeKeyOf(store), ...scope.params).changes > 0
  );
}

function dropUnusedProducts(db: Database): void {
  db.exec(`
    DELETE FROM product_formats
     WHERE NOT EXISTS (SELECT 1 FROM product_names n WHERE n.format_id = product_formats.id);
    DELETE FROM products
     WHERE NOT EXISTS (SELECT 1 FROM product_formats f WHERE f.product_id = products.id);
  `);
}

function readNames(db: Database, userId: string, householdId?: string | null): CatalogName[] {
  const scope = ownerScope(db, userId, householdId);
  const rows = db
    .prepare(
      `SELECT n.name_key, n.store_key, n.user_id, p.id AS product_id, p.name AS product_name,
              p.name_key AS product_key, f.id AS format_id, f.brand, f.pack_count,
              f.content_amount, f.content_unit
         FROM product_names n
         JOIN product_formats f ON f.id = n.format_id
         JOIN products p ON p.id = f.product_id
        WHERE ${scope.clause.replace(/(household_id|user_id)/g, 'n.$1')}
        ORDER BY n.user_id IS NULL`
    )
    .all(...scope.params) as any[];
  return rows.map((row) => ({
    personal: row.user_id !== null,
    nameKey: row.name_key,
    storeKey: row.store_key,
    productId: row.product_id,
    productName: row.product_name,
    productKey: row.product_key,
    format: {
      id: row.format_id,
      brand: row.brand,
      packCount: row.pack_count,
      contentAmount: row.content_amount,
      contentUnit: row.content_unit
    }
  }));
}

export function listProductNames(
  db: Database,
  userId: string,
  householdId?: string | null
): string[] {
  return [
    ...new Set(readNames(db, userId, householdId).map(({ productName }) => productName))
  ].sort((a, b) => a.localeCompare(b, 'es'));
}

/** The answer for that store wins over the one that serves any store. */
function indexNames(names: CatalogName[]) {
  const byName = new Map(names.map((name) => [`${name.nameKey}|${name.storeKey}`, name]));
  return (nameKey: string, store: string | null): CatalogName | undefined =>
    byName.get(`${nameKey}|${storeKeyOf(store)}`) ?? byName.get(`${nameKey}|`);
}

export function isProductNameLinked(
  db: Database,
  userId: string
): (name: string, store: string | null) => boolean {
  const find = indexNames(readNames(db, userId));
  return (name, store) => find(productKeyOf(name), store) !== undefined;
}

/** One name per product: the catalogue's when it is linked, the first printed one otherwise. */
export function productNamer(
  db: Database,
  userId: string
): (name: string, store: string | null) => string {
  const find = indexNames(readNames(db, userId));
  const firstSeen = new Map<string, string>();
  return (name, store) => {
    const key = productKeyOf(name);
    const linked = find(key, store);
    if (linked) return linked.productName;
    if (!firstSeen.has(key)) firstSeen.set(key, name.trim());
    return firstSeen.get(key)!;
  };
}

interface PriceRow {
  id: string;
  product_key: string;
  product_name: string;
  store_name: string | null;
  price_minor: number;
  quantity: number;
  unit: string | null;
  observed_at: string;
}

const PRICE_UNIT: Record<ContentUnit, { unit: PriceUnit; amount: number }> = {
  g: { unit: 'kg', amount: 1000 },
  ml: { unit: 'l', amount: 1000 },
  unit: { unit: 'unit', amount: 1 }
};

function comparablePrice(
  row: PriceRow,
  format: ProductFormat | null,
  sameArticle: boolean
): { minor: number; unit: PriceUnit } | null {
  const per = (amount: number, unit: ContentUnit) => ({
    minor: (row.price_minor * PRICE_UNIT[unit].amount) / amount,
    unit: PRICE_UNIT[unit].unit
  });
  for (const base of ['g', 'ml'] as const) {
    const bought = convertPantryQuantity(row.quantity, row.unit ?? 'unit', base);
    if (bought) return per(bought, base);
  }
  if (canonicalPantryUnit(row.unit) === 'cl') return per(row.quantity * 10, 'ml');
  if (format?.contentAmount && format.contentUnit) {
    return per(row.quantity * format.packCount * format.contentAmount, format.contentUnit);
  }
  return sameArticle ? per(row.quantity, 'unit') : null;
}

/** Only offers measured the same way can be ranked, and one offer alone is not a comparison. */
function cheapestOf(offers: Offer[]): Offer | null {
  const byUnit = new Map<PriceUnit, Offer[]>();
  for (const offer of offers) {
    if (!offer.comparable) continue;
    byUnit.set(offer.comparable.unit, [...(byUnit.get(offer.comparable.unit) ?? []), offer]);
  }
  const [largest] = [...byUnit.values()].sort((a, b) => b.length - a.length);
  if (!largest || largest.length < 2) return null;
  return largest.reduce((best, offer) =>
    offer.comparable!.minor < best.comparable!.minor ? offer : best
  );
}

interface ProductPrice {
  row: PriceRow;
  candidate: string;
  format: ProductFormat | null;
}

/** Every price of a product under any of its printed names, whatever the store called it. */
function productPrices(db: Database, userId: string) {
  const names = readNames(db, userId);
  const find = indexNames(names);
  const scope = ownerScope(db, userId);
  const rows = db
    .prepare(
      `SELECT id, product_key, product_name, store_name, price_minor, quantity, unit, observed_at
         FROM price_observations
        WHERE household_id = ? OR (household_id IS NULL AND user_id = ?)
        ORDER BY observed_at DESC, rowid DESC`
    )
    .all(...scope.params) as PriceRow[];
  const rowsByKey = new Map<string, PriceRow[]>();
  for (const row of rows) {
    rowsByKey.set(row.product_key, [...(rowsByKey.get(row.product_key) ?? []), row]);
  }

  return (name: string, key = productKeyOf(name)) => {
    const member =
      names.find(({ productKey }) => productKey === key) ??
      names.find(({ nameKey }) => nameKey === key);
    const keys = member
      ? new Set([
          member.productKey,
          key,
          ...names.filter((n) => n.productId === member.productId).map((n) => n.nameKey)
        ])
      : new Set([key]);

    const prices: ProductPrice[] = [];
    for (const candidate of keys) {
      for (const row of rowsByKey.get(candidate) ?? []) {
        const known = find(candidate, row.store_name);
        if (known && known.productId !== member?.productId) continue;
        if (!known && member && candidate !== key && candidate !== member.productKey) continue;
        prices.push({ row, candidate, format: known?.format ?? null });
      }
    }
    return { member, prices };
  };
}

/** What each past purchase of a product cost per kilo, litre or unit, by price id. */
export function comparableHistory(
  db: Database,
  userId: string,
  name: string
): Map<string, { unit_price_minor: number; price_unit: string }> {
  const { member, prices } = productPrices(db, userId)(name);
  return new Map(
    prices.map(({ row, format }) => {
      const comparable = comparablePrice(row, format, !member);
      return [
        row.id,
        comparable
          ? { unit_price_minor: Math.round(comparable.minor), price_unit: comparable.unit }
          : unitPrice(row.price_minor, row.quantity, row.unit)
      ];
    })
  );
}

/** Reads the catalogue and the prices once and answers for any number of products. */
export function priceComparer(
  db: Database,
  userId: string
): (name: string, key?: string) => PriceComparison {
  const pricesOf = productPrices(db, userId);

  return (name, key = productKeyOf(name)) => {
    const { member, prices } = pricesOf(name, key);
    const latest = new Map<string, Offer>();
    for (const { row, candidate, format } of prices) {
      const soldBy = canonicalPantryUnit(row.unit);
      const id = JSON.stringify([storeKeyOf(row.store_name), format?.id ?? candidate, soldBy]);
      const previous = latest.get(id);
      if (previous && previous.observedAt >= row.observed_at) continue;
      latest.set(id, {
        store: row.store_name?.trim() || null,
        name: row.product_name,
        format,
        observedAt: row.observed_at,
        paidMinor: Math.round(row.price_minor / (row.quantity || 1)),
        soldBy,
        comparable: comparablePrice(row, format, !member)
      });
    }

    const offers = [...latest.values()].sort(
      (a, b) => (a.comparable?.minor ?? Infinity) - (b.comparable?.minor ?? Infinity) || 0
    );
    const cheapest = cheapestOf(offers);
    for (const offer of offers) {
      if (offer.comparable) offer.comparable.minor = Math.round(offer.comparable.minor);
    }
    return {
      product: member ? { id: member.productId, name: member.productName } : null,
      offers,
      cheapest
    };
  };
}

/** Names whose price cannot be compared with the product's other names until their size is known. */
export function namesWithoutSize(
  db: Database,
  userId: string
): { link: ProductLink; personal: boolean }[] {
  const names = readNames(db, userId);
  const namesPerProduct = new Map<string, number>();
  for (const { productId } of names) {
    namesPerProduct.set(productId, (namesPerProduct.get(productId) ?? 0) + 1);
  }
  const pricesOf = productPrices(db, userId);
  const missing = new Map<string, { link: ProductLink; personal: boolean }>();
  for (const entry of names) {
    if (entry.format.contentAmount !== null || namesPerProduct.get(entry.productId)! < 2) continue;
    for (const { row, format } of pricesOf(entry.productName).prices) {
      const key = `${row.product_key}|${storeKeyOf(row.store_name)}`;
      if (format?.id !== entry.format.id || missing.has(key)) continue;
      if (comparablePrice(row, format, false)) continue;
      const link = {
        name: row.product_name,
        store: row.store_name?.trim() || null,
        product: entry.productName,
        brand: entry.format.brand || null,
        packCount: entry.format.packCount,
        contentAmount: null,
        contentUnit: null
      };
      missing.set(key, { link, personal: entry.personal });
    }
  }
  return [...missing.values()];
}

/** Printed names that have a price and that nobody has classified yet, one per store. */
export function unclassifiedNames(
  db: Database,
  userId: string
): { name: string; store: string | null }[] {
  const scope = ownerScope(db, userId);
  const isLinked = isProductNameLinked(db, userId);
  const rows = db
    .prepare(
      `SELECT product_name AS name, NULLIF(TRIM(store_name), '') AS store
         FROM price_observations
        WHERE household_id = ? OR (household_id IS NULL AND user_id = ?)
        GROUP BY product_key, store
        ORDER BY product_key`
    )
    .all(...scope.params) as { name: string; store: string | null }[];
  return rows.filter(({ name, store }) => !isLinked(name, store));
}
