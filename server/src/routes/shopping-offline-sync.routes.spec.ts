import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

const userId = 'offline-sync-user';
const householdId = 'offline-sync-household';
const LIST = 'offline-sync-list';
const uuid = (n: number) => `123e4567-e89b-42d3-a456-${String(n).padStart(12, '0')}`;

let app: Hono;
let db: import('better-sqlite3').Database;
let closeDatabase: () => void;
let token = '';

beforeAll(async () => {
  const database = await import('../config/database.js');
  await database.initializeDatabase();
  db = database.getDatabase();
  closeDatabase = database.closeDatabase;
  const { config } = await import('../config/app.config.js');
  const { shoppingRoutes } = await import('./shopping.routes.js');
  app = new Hono();
  app.onError((error, c) =>
    c.json({ success: false, message: error.message }, error.name === 'ZodError' ? 400 : 500)
  );
  app.route('/api/shopping', shoppingRoutes);
  token = jwt.sign({ sub: userId, email: 'offline@test.local' }, config.auth.jwtSecret);
  db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
    householdId,
    'Casa sintética',
    'OFFLINE-TEST'
  );
  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, household_id) VALUES (?, ?, ?, ?, ?)'
  ).run(userId, 'offline@test.local', 'Prueba', 'hash', householdId);
  db.prepare(
    `INSERT INTO household_members (id, household_id, user_id, role, permissions)
     VALUES (?, ?, ?, 'admin', NULL)`
  ).run('offline-sync-membership', householdId, userId);
});

afterAll(async () => {
  const { stopWorker } = await import('../utils/ticket-queue.js');
  stopWorker();
  closeDatabase?.();
});

beforeEach(async () => {
  db.exec('DELETE FROM assistant_action_results; DELETE FROM shopping_lists;');
  db.prepare(
    'INSERT INTO shopping_lists (id, household_id, user_id, name) VALUES (?, ?, ?, ?)'
  ).run(LIST, householdId, userId, 'Compra');
});

async function call(method: string, path: string, body?: unknown, actionId?: string) {
  const response = await app.request(`/api/shopping/lists/${LIST}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...(actionId ? { 'x-assistant-action-id': actionId } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: (await response.json()) as any };
}

async function items(): Promise<any[]> {
  return (await call('GET', '')).body.data.items;
}

describe('replaying shopping changes made offline', () => {
  it('adds the difference, so two people adding one each end up with two more', async () => {
    const { id } = (await call('POST', '/items', { name: 'Leche', quantity: 2 })).body.data;
    await call('PATCH', `/items/${id}`, { quantityDelta: 1 }, uuid(1));
    const second = await call('PATCH', `/items/${id}`, { quantityDelta: 1 }, uuid(2));
    expect(second.status).toBe(200);
    expect(second.body.data.quantity).toBe(4);
  });

  it('applies a repeated change once and still answers with the line', async () => {
    const { id } = (await call('POST', '/items', { name: 'Leche', quantity: 2 })).body.data;
    await call('PATCH', `/items/${id}`, { quantityDelta: 1 }, uuid(1));
    const replay = await call('PATCH', `/items/${id}`, { quantityDelta: 1 }, uuid(1));
    expect(replay.status).toBe(200);
    expect(replay.body.data).toMatchObject({ id, quantity: 3 });
  });

  it('refuses a difference that leaves no units, and both ways of setting the quantity', async () => {
    const { id } = (await call('POST', '/items', { name: 'Leche', quantity: 1 })).body.data;
    expect((await call('PATCH', `/items/${id}`, { quantityDelta: -1 }, uuid(1))).status).toBe(400);
    expect((await call('PATCH', `/items/${id}`, { quantityDelta: 99999 })).status).toBe(400);
    expect((await call('PATCH', `/items/${id}`, { quantity: 2, quantityDelta: 1 })).status).toBe(
      400
    );
    expect((await items())[0].quantity).toBe(1);
  });

  it('keeps the id chosen by the device and adds a repeated line once', async () => {
    const line = { id: uuid(9), name: 'Pan', quantity: 1 };
    const first = await call('POST', '/items', line, uuid(1));
    expect(first.body.data).toMatchObject({ id: uuid(9), merged: false });
    const replay = await call('POST', '/items', line, uuid(1));
    expect(replay.body.data).toMatchObject({ id: uuid(9), quantity: 1 });
    expect(await items()).toHaveLength(1);
  });

  it('answers a repeated merge with the line that absorbed it', async () => {
    const { id } = (await call('POST', '/items', { name: 'Pan', quantity: 1 })).body.data;
    const line = { id: uuid(9), name: 'Pan', quantity: 1 };
    const merged = await call('POST', '/items', line, uuid(1));
    expect(merged.body.data).toMatchObject({ id, merged: true, quantity: 2 });
    const replay = await call('POST', '/items', line, uuid(1));
    expect(replay.body.data).toMatchObject({ id, quantity: 2 });
  });

  it('never reuses an id that already belongs to another line', async () => {
    await call('POST', '/items', { id: uuid(9), name: 'Pan' }, uuid(1));
    const other = await call('POST', '/items', { id: uuid(9), name: 'Arroz' }, uuid(2));
    expect(other.status).toBe(201);
    expect(other.body.data.id).not.toBe(uuid(9));
  });
});
