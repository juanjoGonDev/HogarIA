import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

const userId = 'offline-pantry-user';
const householdId = 'offline-pantry-household';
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
  const { pantryRoutes } = await import('./pantry.routes.js');
  app = new Hono();
  app.onError((error, c) =>
    c.json({ success: false, message: error.message }, error.name === 'ZodError' ? 400 : 500)
  );
  app.route('/api/pantry', pantryRoutes);
  token = jwt.sign({ sub: userId, email: 'pantry@test.local' }, config.auth.jwtSecret);
  db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
    householdId,
    'Casa sintética',
    'OFFLINE-PANTRY'
  );
  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, household_id) VALUES (?, ?, ?, ?, ?)'
  ).run(userId, 'pantry@test.local', 'Prueba', 'hash', householdId);
  db.prepare(
    `INSERT INTO household_members (id, household_id, user_id, role, permissions)
     VALUES (?, ?, ?, 'admin', NULL)`
  ).run('offline-pantry-membership', householdId, userId);
});

afterAll(async () => {
  const { stopWorker } = await import('../utils/ticket-queue.js');
  stopWorker();
  closeDatabase?.();
});

beforeEach(() => db.exec('DELETE FROM assistant_action_results; DELETE FROM ingredients;'));

async function call(
  method: string,
  path: string,
  body?: unknown,
  actionId?: string,
  home = householdId
) {
  const response = await app.request(`/api/pantry/ingredients${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...(actionId ? { 'x-assistant-action-id': actionId, 'x-assistant-household-id': home } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: (await response.json()) as any };
}

const add = async (quantity: number, unit = 'unit'): Promise<string> =>
  (await call('POST', '', { name: 'Harina QA', quantity, unit })).body.data.id;

describe('replaying inventory changes made offline', () => {
  it('adds and subtracts the difference once per change, never below zero', async () => {
    const id = await add(2);
    await call('PATCH', `/${id}`, { quantityDelta: 1, deltaUnit: 'unit' }, uuid(1));
    await call('PATCH', `/${id}`, { quantityDelta: 1, deltaUnit: 'unit' }, uuid(2));
    const replay = await call('PATCH', `/${id}`, { quantityDelta: 1, deltaUnit: 'unit' }, uuid(2));
    expect(replay.status).toBe(200);
    expect(replay.body.data).toMatchObject({ id, quantity: 4, extraCategories: [], mealTypes: [] });
    const emptied = await call('PATCH', `/${id}`, { quantityDelta: -9 }, uuid(3));
    expect(emptied.body.data.quantity).toBe(0);
  });

  it('converts the difference when someone else changed the unit', async () => {
    const id = await add(1, 'kg');
    await call('PATCH', `/${id}`, { quantity: 1500, unit: 'g' });
    const added = await call('PATCH', `/${id}`, { quantityDelta: 1, deltaUnit: 'kg' }, uuid(1));
    expect(added.body.data).toMatchObject({ quantity: 2500, unit: 'g' });
    const impossible = { quantityDelta: 1, deltaUnit: 'unit' };
    expect((await call('PATCH', `/${id}`, impossible, uuid(2))).status).toBe(400);
  });

  it('accepts the unit a receipt wrote, and refuses both ways of setting the quantity', async () => {
    const id = await add(1);
    db.prepare("UPDATE ingredients SET unit = 'lata' WHERE id = ?").run(id);
    const added = await call('PATCH', `/${id}`, { quantityDelta: 1, deltaUnit: 'lata' }, uuid(1));
    expect(added.body.data).toMatchObject({ quantity: 2, unit: 'lata' });
    expect((await call('PATCH', `/${id}`, { quantity: 2, quantityDelta: 1 })).status).toBe(400);
  });

  it('answers a repeated addition with the product that absorbed it', async () => {
    const id = await add(1);
    const input = { name: 'Harina QA', quantity: 2, unit: 'unit' };
    const merged = await call('POST', '', input, uuid(1));
    expect(merged.body.data).toMatchObject({ id, quantity: 3 });
    const replay = await call('POST', '', input, uuid(1));
    expect(replay.status).toBe(201);
    expect(replay.body.data).toMatchObject({ id, quantity: 3 });
  });

  it('leaves everything as it was when the change belongs to another home', async () => {
    const id = await add(1);
    const other = await call('PATCH', `/${id}`, { quantityDelta: 1 }, uuid(1), 'other-home');
    expect(other.status).toBe(409);
    expect((await call('GET', `/${id}`)).body.data.quantity).toBe(1);
  });
});
