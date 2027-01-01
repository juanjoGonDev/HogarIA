import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

type Entry = { name: string; quantity: number; unit: string };
type Row = { name: string; quantity: number; unit: string; category: string };

let db: import('better-sqlite3').Database;
let app: Hono;
let closeDatabase: () => void;
let seeds: typeof import('../utils/seed-data.js');
let secret: string;
let sequence = 0;
let user: string;
let home: string;

function createUser(householdId: string | null): string {
  const id = `user-${++sequence}`;
  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, household_id) VALUES (?, ?, ?, ?, ?)'
  ).run(id, `${id}@test.local`, 'Tester', 'hash', householdId);
  if (householdId) {
    db.prepare(
      "INSERT INTO household_members (id, household_id, user_id, role) VALUES (?, ?, ?, 'member')"
    ).run(`member-${id}`, householdId, id);
  }
  return id;
}

function createHome(sharedPantry = 1): string {
  const id = `home-${++sequence}`;
  db.prepare(
    'INSERT INTO households (id, name, invite_code, shared_pantry) VALUES (?, ?, ?, ?)'
  ).run(id, id, id, sharedPantry);
  return id;
}

async function call(method: string, path: string, body?: unknown, as = user): Promise<any> {
  const token = jwt.sign({ sub: as, email: `${as}@test.local` }, secret, { expiresIn: '1h' });
  const response = await app.request(`/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const payload = (await response.json()) as any;
  expect(response.ok, `${method} ${path} ${JSON.stringify(payload)}`).toBe(true);
  return payload.data;
}

const paths: Record<string, (entry: Entry) => Promise<void>> = {
  receipt: async ({ name, quantity, unit }) => {
    const id = `receipt-${++sequence}`;
    db.prepare(
      `INSERT INTO receipts (id, user_id, household_id, status, store, currency, total_minor, file_url, file_kind, file_name, file_bytes, purchase_date)
       VALUES (?, ?, ?, 'review', 'Mercado', 'EUR', 100, ?, 'png', 'test.png', 8, date('2025-01-01', ? || ' days'))`
    ).run(id, user, home, `/api/uploads/receipts/${id}.png`, sequence);
    db.prepare(
      `INSERT INTO receipt_items (id, receipt_id, name, quantity, unit, price_minor, confidence, position)
       VALUES (?, ?, ?, ?, ?, 100, 0.99, 0)`
    ).run(`${id}-line`, id, name, quantity, unit);
    await call('POST', `/receipts/${id}/confirm`);
  },
  shopping: async (entry) => {
    const list = await call('POST', '/shopping/lists', { name: `List ${++sequence}` });
    const item = await call('POST', `/shopping/lists/${list.id}/items`, {
      ...entry,
      priceMinor: 100
    });
    await call('PATCH', `/shopping/lists/${list.id}/items/${item.id}`, { checked: true });
    await call('POST', `/shopping/lists/${list.id}/complete`);
  },
  manual: async (entry) => {
    await call('POST', '/pantry/ingredients', { ...entry, category: 'other' });
  },
  products: async (entry) => {
    await call('POST', '/pantry/products', { ...entry, category: 'other' });
  }
};

const stock = () =>
  db
    .prepare('SELECT name, quantity, unit, category FROM ingredients ORDER BY rowid')
    .all() as Row[];

beforeAll(async () => {
  const database = await import('../config/database.js');
  await database.initializeDatabase();
  db = database.getDatabase();
  closeDatabase = database.closeDatabase;
  seeds = await import('../utils/seed-data.js');
  secret = (await import('../config/app.config.js')).config.auth.jwtSecret;
  const { errorHandler } = await import('../middleware/error.middleware.js');
  app = new Hono();
  app.onError(errorHandler as never);
  app.route('/api/pantry', (await import('./pantry.routes.js')).pantryRoutes);
  app.route('/api/receipts', (await import('./receipts.routes.js')).receiptsRoutes);
  app.route('/api/shopping', (await import('./shopping.routes.js')).shoppingRoutes);
});

afterAll(() => closeDatabase?.());

beforeEach(() => {
  db.exec('DELETE FROM ingredients');
  home = createHome();
  user = createUser(home);
});

describe.each(Object.keys(paths))('adding stock through %s', (path) => {
  const add = (entry: Entry) => paths[path](entry);

  it('stores the canonical unit and merges the same product whatever its accents', async () => {
    await add({ name: 'Plátano', quantity: 2, unit: 'ud' });
    await add({ name: 'platano', quantity: 3, unit: 'unidades' });
    expect(stock()).toEqual([
      expect.objectContaining({ name: 'Plátano', quantity: 5, unit: 'unit' })
    ]);
  });

  it('converts compatible units and never adds incompatible ones', async () => {
    await add({ name: 'Harina', quantity: 500, unit: 'g' });
    await add({ name: 'Harina', quantity: 1, unit: 'kg' });
    await add({ name: 'Harina', quantity: 1, unit: 'ud' });
    expect(stock().map(({ quantity, unit }) => [quantity, unit])).toEqual([
      [1500, 'g'],
      [1, 'unit']
    ]);
  });

  it('adds to the product wherever it is kept', async () => {
    db.prepare(
      `INSERT INTO ingredients (id, user_id, household_id, name, category, quantity, unit, location)
       VALUES (?, ?, ?, 'Leche', 'dairy', 1, 'l', 'fridge')`
    ).run(`milk-${++sequence}`, user, home);
    await add({ name: 'Leche', quantity: 1, unit: 'l' });
    expect(db.prepare('SELECT quantity, location FROM ingredients').all()).toEqual([
      { quantity: 2, location: 'fridge' }
    ]);
  });

  it('restocks an empty product with the unit that was bought and keeps its category', async () => {
    db.prepare(
      `INSERT INTO ingredients (id, user_id, household_id, name, category, quantity, unit)
       VALUES (?, ?, ?, 'Pollo', 'meat', 0, 'g')`
    ).run(`stock-${++sequence}`, user, home);
    await add({ name: 'Pollo', quantity: 1, unit: 'ud' });
    expect(stock()).toEqual([{ name: 'Pollo', quantity: 1, unit: 'unit', category: 'meat' }]);
  });

  it('keeps containers as they are', async () => {
    await add({ name: 'Atun QA', quantity: 2, unit: 'lata' });
    expect(stock()).toEqual([expect.objectContaining({ quantity: 2, unit: 'lata' })]);
  });

  it('leaves alone the products of another home and the private ones of another member', async () => {
    db.prepare('UPDATE households SET shared_pantry = 0 WHERE id = ?').run(home);
    const insert = db.prepare(
      `INSERT INTO ingredients (id, user_id, household_id, name, category, quantity, unit)
       VALUES (?, ?, ?, 'Leche', 'dairy', 1, 'l')`
    );
    insert.run(`stock-${++sequence}`, createUser(home), home);
    insert.run(`stock-${++sequence}`, user, createHome());
    await add({ name: 'Leche', quantity: 2, unit: 'l' });
    expect(stock().map((row) => row.quantity)).toEqual([1, 1, 2]);
  });
});

it('every pair of paths ends in one product', async () => {
  for (const first of Object.values(paths)) {
    for (const second of Object.values(paths)) {
      db.exec('DELETE FROM ingredients');
      await first({ name: 'Leche', quantity: 500, unit: 'ml' });
      await second({ name: 'leche', quantity: 1, unit: 'l' });
      expect(stock().map(({ quantity, unit }) => [quantity, unit])).toEqual([[1500, 'ml']]);
    }
  }
});

it('a purchase without a category gets the one of the product', async () => {
  await paths.shopping({ name: 'Pan de pueblo', quantity: 1, unit: 'ud' });
  expect(stock()[0].category).toBe('bakery');
});

it('a different expiry date is a different batch', async () => {
  const entry = { name: 'Yogur', category: 'dairy', quantity: 1, unit: 'unit' };
  await call('POST', '/pantry/ingredients', { ...entry, expirationDate: '2030-01-01' });
  await call('POST', '/pantry/ingredients', { ...entry, expirationDate: '2030-02-01' });
  await call('POST', '/pantry/ingredients', { ...entry, expirationDate: '2030-02-01' });
  expect(stock().map((row) => row.quantity)).toEqual([1, 2]);
});

it('joining a home follows the same rules', () => {
  const guest = createUser(null);
  const insert = db.prepare(
    `INSERT INTO ingredients (id, user_id, household_id, name, category, quantity, unit)
     VALUES (?, ?, ?, ?, 'other', ?, ?)`
  );
  insert.run(`stock-${++sequence}`, user, home, 'Harina', 500, 'g');
  insert.run(`stock-${++sequence}`, guest, null, 'harina', 1, 'kg');
  insert.run(`stock-${++sequence}`, guest, null, 'Harina', 2, 'unit');
  insert.run(`stock-${++sequence}`, guest, null, 'Sal QA', 0, 'g');
  seeds.adoptPersonalRowsIntoHousehold(db, home, guest);
  expect(
    db
      .prepare('SELECT name, quantity, unit FROM ingredients WHERE household_id = ? ORDER BY rowid')
      .all(home)
  ).toEqual([
    { name: 'Harina', quantity: 1500, unit: 'g' },
    { name: 'Harina', quantity: 2, unit: 'unit' },
    { name: 'Sal QA', quantity: 0, unit: 'g' }
  ]);
});

it('unifies stored units without touching containers', () => {
  const insert = db.prepare(
    `INSERT INTO ingredients (id, user_id, household_id, name, category, quantity, unit)
     VALUES (?, ?, ?, ?, 'other', 1, ?)`
  );
  for (const unit of ['ud', 'Uds.', 'L', 'lata'])
    insert.run(`stock-${++sequence}`, user, home, unit, unit);
  seeds.canonicalizePantryUnits(db);
  seeds.canonicalizePantryUnits(db);
  expect(stock().map((row) => row.unit)).toEqual(['unit', 'unit', 'l', 'lata']);
});

describe('closing a shopping list again', () => {
  let list: { id: string };
  let item: { id: string };
  const prices = () =>
    db
      .prepare(
        'SELECT price_minor, quantity FROM price_observations WHERE user_id = ? ORDER BY rowid'
      )
      .all(user) as { price_minor: number; quantity: number }[];
  const patchItem = (body: unknown) =>
    call('PATCH', `/shopping/lists/${list.id}/items/${item.id}`, body);
  const complete = () => call('POST', `/shopping/lists/${list.id}/complete`);
  const reopen = async () => {
    const { version } = await call('GET', `/shopping/lists/${list.id}`);
    await call('PATCH', `/shopping/lists/${list.id}`, { status: 'active', version });
  };

  beforeEach(async () => {
    list = await call('POST', '/shopping/lists', { name: `List ${++sequence}` });
    item = await call('POST', `/shopping/lists/${list.id}/items`, {
      name: 'Leche',
      quantity: 2,
      unit: 'l',
      priceMinor: 100
    });
    await patchItem({ checked: true });
    await complete();
  });

  it('does not add the same purchase twice', async () => {
    await complete();
    await reopen();
    await complete();
    expect(stock().map((row) => row.quantity)).toEqual([2]);
    expect(prices()).toEqual([{ price_minor: 200, quantity: 2 }]);
  });

  it('adds only the extra quantity and learns a corrected price', async () => {
    await reopen();
    await patchItem({ quantity: 3 });
    await complete();
    expect(stock().map((row) => row.quantity)).toEqual([3]);
    expect(prices()).toHaveLength(1);
    await reopen();
    await patchItem({ priceMinor: 120 });
    await complete();
    expect(stock().map((row) => row.quantity)).toEqual([3]);
    expect(prices().at(-1)).toEqual({ price_minor: 360, quantity: 3 });
  });

  it('counts a line bought again after being unchecked', async () => {
    await reopen();
    await patchItem({ checked: false });
    await patchItem({ checked: true });
    await complete();
    expect(stock().map((row) => row.quantity)).toEqual([4]);
  });
});

it('any member of a shared pantry reads, edits and deletes a product', async () => {
  const mate = createUser(home);
  const stranger = createUser(createHome());
  const { id } = await call('POST', '/pantry/ingredients', {
    name: 'Leche',
    category: 'dairy',
    quantity: 1,
    unit: 'l'
  });
  await expect(call('GET', `/pantry/ingredients/${id}`, undefined, stranger)).rejects.toThrow();
  await expect(
    call('PATCH', `/pantry/ingredients/${id}`, { quantity: 9 }, stranger)
  ).rejects.toThrow();
  await expect(call('DELETE', `/pantry/ingredients/${id}`, undefined, stranger)).rejects.toThrow();
  expect((await call('GET', `/pantry/ingredients/${id}`, undefined, mate)).name).toBe('Leche');
  await call('PATCH', `/pantry/ingredients/${id}`, { quantity: 3 }, mate);
  expect(stock()[0].quantity).toBe(3);
  db.prepare('UPDATE households SET shared_pantry = 0 WHERE id = ?').run(home);
  await expect(call('DELETE', `/pantry/ingredients/${id}`, undefined, mate)).rejects.toThrow();
  db.prepare('UPDATE households SET shared_pantry = 1 WHERE id = ?').run(home);
  await call('DELETE', `/pantry/ingredients/${id}`, undefined, mate);
  expect(stock()).toEqual([]);
});
