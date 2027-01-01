import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hono } from 'hono';
import jwt from 'jsonwebtoken';

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

type Sql = import('better-sqlite3').Database;

let app: Hono<any>;
let db: Sql;
let closeDatabase: () => void;
let secret: string;

beforeAll(async () => {
  const database = await import('../config/database.js');
  closeDatabase = database.closeDatabase;
  await database.initializeDatabase();
  db = database.getDatabase();
  secret = (await import('../config/app.config.js')).config.auth.jwtSecret;
  app = (await import('../app.js')).createApp({ rateLimit: null });
  db.exec(`
    INSERT INTO users (id, name, email, password_hash) VALUES
      ('ana', 'Ana', 'ana@test.local', 'x'), ('leo', 'Leo', 'leo@test.local', 'x'),
      ('bea', 'Bea', 'bea@test.local', 'x');
    INSERT INTO households (id, name, invite_code) VALUES ('casa', 'Casa', 'CC'), ('otra', 'Otra', 'OO');
    INSERT INTO household_members (id, household_id, user_id, role, is_active) VALUES
      ('m1', 'casa', 'ana', 'admin', 1), ('m2', 'casa', 'leo', 'member', 1),
      ('m3', 'otra', 'bea', 'admin', 1);
    UPDATE users SET household_id = 'casa' WHERE id IN ('ana', 'leo');
    UPDATE users SET household_id = 'otra' WHERE id = 'bea';
  `);
});

beforeEach(() => {
  db.exec(`
    DELETE FROM price_observations; DELETE FROM products; DELETE FROM pending_actions;
    DELETE FROM receipts; DELETE FROM shopping_lists; DELETE FROM ai_configs;
    DELETE FROM ingredients;
  `);
});
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  (await import('../utils/ticket-queue.js')).stopWorker();
  closeDatabase();
});

async function call(userId: string, method: string, path: string, body?: unknown) {
  const token = jwt.sign({ sub: userId, email: `${userId}@test.local` }, secret, {
    expiresIn: '1h'
  });
  const response = await app.request(`/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { status: response.status, body: (await response.json()) as any };
}

let sequence = 0;
async function paid(
  name: string,
  store: string | null,
  priceMinor: number,
  extra: { quantity?: number; unit?: string | null; household?: string; user?: string } = {}
) {
  const { productKeyOf } = await import('../utils/product-key.js');
  sequence += 1;
  db.prepare(
    `INSERT INTO price_observations
       (id, user_id, household_id, product_key, product_name, store_name, price_minor, quantity, unit, source, observed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'receipt', ?)`
  ).run(
    `p${sequence}`,
    extra.user ?? 'ana',
    extra.household ?? 'casa',
    productKeyOf(name),
    name,
    store,
    priceMinor,
    extra.quantity ?? 1,
    extra.unit ?? 'ud',
    `2026-10-01 10:00:${String(sequence % 60).padStart(2, '0')}`
  );
}

const link = (name: string, store: string | null, extra: Record<string, unknown> = {}) =>
  call('ana', 'PUT', '/products/link', { product: 'Agua mineral', name, store, ...extra });

const compare = async (name: string, user = 'ana') =>
  (await call(user, 'GET', `/products/compare?name=${encodeURIComponent(name)}`)).body.data;

async function water() {
  await paid('AGUA MIN 1,5', 'Consum', 60);
  await paid('Font 6x1.5', 'Alcampo', 270);
  await link('AGUA MIN 1,5', 'Consum', { contentAmount: 1.5, contentUnit: 'l' });
  await link('Font 6x1.5', 'Alcampo', { packCount: 6, contentAmount: 150, contentUnit: 'cl' });
}

describe('comparing one product across stores and sizes', () => {
  it('ranks a pack against a bottle by litre and keeps what each one costs', async () => {
    await water();
    const found = await compare('AGUA MIN 1,5');
    expect(found.product.name).toBe('Agua mineral');
    expect(
      found.offers.map((offer: any) => [offer.store, offer.paidMinor, offer.comparable])
    ).toEqual([
      ['Alcampo', 270, { minor: 30, unit: 'l' }],
      ['Consum', 60, { minor: 40, unit: 'l' }]
    ]);
    expect(found.cheapest).toMatchObject({ store: 'Alcampo', format: { packCount: 6 } });
    expect((await compare('agua mineral')).cheapest.store).toBe('Alcampo');
  });

  it('never lets an offer without a size win, and says so', async () => {
    await water();
    await paid('AGUA', 'Super', 5);
    await link('AGUA', 'Super');
    const found = await compare('AGUA');
    expect(found.cheapest.store).toBe('Alcampo');
    expect(found.offers.find((offer: any) => offer.store === 'Super').comparable).toBeNull();
  });

  it('gives the whole price history of a product under every name, per litre', async () => {
    await water();
    await paid('AGUA MIN 1,5', 'Consum', 75);
    await paid('AGUA MIN 1,5', 'Otro hogar', 10, { household: 'otra', user: 'bea' });
    await paid('Aceite', 'Consum', 500);
    const history = async (name: string) =>
      (await call('ana', 'GET', `/shopping/prices?product=${encodeURIComponent(name)}`)).body.data
        .map((row: any) => [row.store_name, row.unit_price_minor, row.price_unit])
        .sort((a: any, b: any) => a[1] - b[1]);
    const expected = [
      ['Alcampo', 30, 'l'],
      ['Consum', 40, 'l'],
      ['Consum', 50, 'l']
    ];
    expect(await history('Agua mineral')).toEqual(expected);
    expect(await history('AGUA MIN 1,5')).toEqual(expected);
    expect(await history('Aceite')).toEqual([['Consum', 500, 'unit']]);
    expect(await history('Desconocido')).toEqual([]);
  });

  it('adds up spending from confirmed receipts of this home, once per product', async () => {
    const { spendingStatistics } = await import('../utils/pantry-statistics.js');
    const receipt = (
      id: string,
      date: string | null,
      total: number | null,
      extra: { store?: string; status?: string; household?: string; currency?: string } = {}
    ) =>
      db
        .prepare(
          `INSERT INTO receipts (id, user_id, household_id, status, store, purchase_date, currency,
                                 total_minor, file_url, file_kind, confirmed_at)
           VALUES (?, 'ana', ?, ?, ?, ?, ?, ?, 'x', 'png', '2026-10-05 10:00:00')`
        )
        .run(
          id,
          extra.household ?? 'casa',
          extra.status ?? 'confirmed',
          extra.store ?? 'Consum',
          date,
          extra.currency ?? null,
          total
        );
    let line = 0;
    const item = (receiptId: string, name: string, category: string, price: number | null) =>
      db
        .prepare(
          `INSERT INTO receipt_items (id, receipt_id, name, category, price_minor, discount_kind, discount_value_minor)
           VALUES (?, ?, ?, ?, ?, 'amount', 10)`
        )
        .run(`i${(line += 1)}`, receiptId, name, category, price);
    await water();
    receipt('r1', '2026-09-30', 500);
    item('r1', 'AGUA MIN 1,5', 'drinks', 60);
    item('r1', 'Pan', 'cereals', 100);
    receipt('r2', null, null, { store: 'Alcampo' });
    item('r2', 'Font 6x1.5', 'drinks', 270);
    item('r2', 'Bolsa', 'other', null);
    receipt('old', '2026-07-31', 999);
    receipt('draft', '2026-10-01', 999, { status: 'review' });
    receipt('usd', '2026-10-01', 999, { currency: 'USD' });
    receipt('theirs', '2026-10-01', 999, { household: 'otra' });

    const stats = spendingStatistics(db, 'ana', 3, new Date('2026-10-31T23:00:00Z'));
    expect(stats.months).toEqual([
      { month: '2026-08', totalMinor: 0, receipts: 0 },
      { month: '2026-09', totalMinor: 500, receipts: 1 },
      { month: '2026-10', totalMinor: 270, receipts: 1 }
    ]);
    expect(stats.byStore).toEqual([
      { key: 'Consum', totalMinor: 500, count: 1 },
      { key: 'Alcampo', totalMinor: 270, count: 1 }
    ]);
    expect(stats.byCategory).toEqual([
      { key: 'drinks', totalMinor: 330, count: 2 },
      { key: 'cereals', totalMinor: 100, count: 1 }
    ]);
    expect(stats.products).toEqual([
      { key: 'Agua mineral', totalMinor: 330, count: 2 },
      { key: 'Pan', totalMinor: 100, count: 1 }
    ]);

    const response = await call('leo', 'GET', '/pantry/statistics?months=12');
    expect(response.body.data.months).toHaveLength(12);
    expect((await call('ana', 'GET', '/pantry/statistics?months=99')).status).toBe(400);
  });

  it('compares loose weight with a packaged weight', async () => {
    await paid('Tomate granel', 'Mercado', 300, { quantity: 2, unit: 'kg' });
    await paid('Tomate bandeja', 'Consum', 100);
    await link('Tomate granel', 'Mercado', { product: 'Tomate' });
    await link('Tomate bandeja', 'Consum', {
      product: 'Tomate',
      contentAmount: 500,
      contentUnit: 'g'
    });
    const found = await compare('Tomate');
    expect(found.offers.map((offer: any) => offer.comparable.minor)).toEqual([150, 200]);
    expect(found.cheapest.store).toBe('Mercado');
  });

  it('needs two comparable offers and uses the last price of each store', async () => {
    await paid('Pan', 'Consum', 100);
    expect((await compare('Pan')).cheapest).toBeNull();
    await paid('Pan', 'Alcampo', 90);
    await paid('Pan', 'Alcampo', 120);
    expect((await compare('Pan')).cheapest.store).toBe('Consum');
  });

  it('reads the same printed name differently in each store', async () => {
    await paid('AGUA', 'Consum', 60);
    await paid('AGUA', 'Alcampo', 60);
    await link('AGUA', 'Consum', { contentAmount: 1.5, contentUnit: 'l' });
    await link('AGUA', 'Alcampo', { contentAmount: 500, contentUnit: 'ml' });
    expect((await compare('AGUA')).offers.map((offer: any) => offer.comparable.minor)).toEqual([
      40, 120
    ]);
  });

  it('corrects a size without leaving the old format and loses nothing when separated', async () => {
    await water();
    await link('AGUA MIN 1,5', 'Consum', { contentAmount: 3, contentUnit: 'l' });
    expect((await compare('Agua mineral')).cheapest.store).toBe('Consum');
    expect(db.prepare('SELECT COUNT(*) n FROM product_formats').get()).toEqual({ n: 2 });
    for (const [name, store] of [
      ['AGUA MIN 1,5', 'Consum'],
      ['Font 6x1.5', 'Alcampo']
    ]) {
      const query = new URLSearchParams({ name, store });
      expect((await call('ana', 'DELETE', `/products/link?${query}`)).status).toBe(200);
      expect((await call('ana', 'DELETE', `/products/link?${query}`)).status).toBe(404);
    }
    expect(db.prepare('SELECT COUNT(*) n FROM products').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) n FROM price_observations').get()).toEqual({ n: 2 });
  });

  it('keeps each home apart and shares the catalogue inside it', async () => {
    await water();
    expect((await compare('Agua mineral', 'leo')).offers).toHaveLength(2);
    expect(await compare('AGUA MIN 1,5', 'bea')).toEqual({
      product: null,
      offers: [],
      cheapest: null
    });
    expect((await call('leo', 'GET', '/products')).body.data).toEqual(['Agua mineral']);
    expect((await call('bea', 'GET', '/products')).body.data).toEqual([]);
  });

  it('rejects a size without its unit', async () => {
    expect((await link('AGUA', null, { contentAmount: 2 })).status).toBe(400);
  });

  it('prices a list line from another name of the product and names the cheapest store', async () => {
    await water();
    const list = (await call('ana', 'POST', '/shopping/lists', { name: 'Compra' })).body.data;
    const listId = list.id ?? list.list?.id;
    await call('ana', 'POST', `/shopping/lists/${listId}/items`, {
      name: 'Agua mineral',
      quantity: 1,
      unit: 'ud'
    });
    const [line] = (await call('ana', 'GET', `/shopping/lists/${listId}/estimate`)).body.data.lines;
    expect(line).toMatchObject({
      unitMinor: 270,
      store: 'Alcampo',
      cheapest: { store: 'Alcampo', comparable: { minor: 30, unit: 'l' } }
    });
  });
});

describe('the inbox of suggested changes', () => {
  async function receipt(lines: { name: string; proposal?: unknown }[], store = 'Consum') {
    sequence += 1;
    const id = `r${sequence}`;
    db.prepare(
      `INSERT INTO receipts (id, user_id, household_id, file_url, file_kind, status, store)
       VALUES (?, 'ana', 'casa', 'x', 'png', 'review', ?)`
    ).run(id, store);
    lines.forEach(({ name, proposal }, position) =>
      db
        .prepare(
          `INSERT INTO receipt_items (id, receipt_id, name, quantity, unit, price_minor, position, product_proposal)
           VALUES (?, ?, ?, 1, 'ud', 60, ?, ?)`
        )
        .run(`${id}-${position}`, id, name, position, proposal ? JSON.stringify(proposal) : null)
    );
    return (await call('ana', 'POST', `/receipts/${id}/confirm`)).status;
  }
  const size = { product: 'Agua mineral', packCount: 1, contentAmount: 1.5, contentUnit: 'l' };
  const inbox = async (user = 'ana', state = 'pending') =>
    (await call(user, 'GET', `/pending-actions?state=${state}`)).body.data;

  it('collects what a receipt proposes without applying it, and only once', async () => {
    expect(await receipt([{ name: 'AGUA MIN', proposal: size }, { name: 'COSA RARA' }])).toBe(200);
    expect(await receipt([{ name: 'AGUA MIN', proposal: size }])).toBe(200);
    const { actions, pending } = await inbox('leo');
    expect(pending).toBe(1);
    expect(actions[0]).toMatchObject({
      kind: 'product_link',
      source: 'receipt',
      payload: { name: 'AGUA MIN', store: 'Consum', product: 'Agua mineral' }
    });
    expect(actions[0].createdAt).toBeTruthy();
    expect((await inbox('bea')).pending).toBe(0);
    expect((await call('ana', 'GET', '/products')).body.data).toEqual([]);
  });

  it('confirms the receipt even when a proposal is unusable', async () => {
    expect(await receipt([{ name: 'AGUA', proposal: { ...size, contentUnit: null } }])).toBe(200);
    expect((await inbox()).pending).toBe(0);
  });

  it('edits, accepts and does not accept twice', async () => {
    await receipt([{ name: 'AGUA MIN', proposal: size }]);
    const [{ id, payload }] = (await inbox()).actions;
    const edit = (body: unknown, user = 'ana') =>
      call(user, 'PATCH', `/pending-actions/${id}`, body);
    expect((await edit(payload, 'bea')).status).toBe(404);
    expect((await edit({ ...payload, name: 'Otra cosa' })).status).toBe(422);
    expect((await edit({ ...payload, contentAmount: -1 })).status).toBe(422);
    expect((await edit({ ...payload, product: 'Agua', contentAmount: 2 })).status).toBe(200);

    const resolve = (user: string) =>
      call(user, 'POST', '/pending-actions/resolve', { ids: [id, id, 'nope'], decision: 'accept' });
    expect((await resolve('bea')).body.data.resolved).toBe(0);
    expect((await resolve('leo')).body.data).toEqual({ resolved: 1, pending: 0 });
    expect((await resolve('ana')).body.data.resolved).toBe(0);
    expect((await edit(payload)).status).toBe(409);
    expect((await compare('AGUA MIN')).product.name).toBe('Agua');
    expect((await inbox('ana', 'resolved')).actions[0]).toMatchObject({ status: 'accepted' });
    await receipt([{ name: 'AGUA MIN', proposal: size }]);
    expect((await inbox()).pending).toBe(0);
  });

  it('marks several as reviewed without changing anything, and can bring one back', async () => {
    await receipt([
      { name: 'AGUA MIN', proposal: size },
      { name: 'AGUA GRANDE', proposal: size }
    ]);
    const ids = (await inbox()).actions.map((action: any) => action.id);
    await call('ana', 'POST', '/pending-actions/resolve', { ids, decision: 'review' });
    expect((await inbox()).pending).toBe(0);
    expect((await call('ana', 'GET', '/products')).body.data).toEqual([]);
    await receipt([{ name: 'AGUA MIN', proposal: size }]);
    expect((await inbox()).pending).toBe(0);
    await call('ana', 'POST', '/pending-actions/resolve', { ids: [ids[0]], decision: 'reopen' });
    expect((await inbox()).actions[0]).toMatchObject({ id: ids[0], resolvedAt: null });
  });

  it('leaves a kind this version does not know untouched when accepted', async () => {
    db.exec(`INSERT INTO pending_actions (id, household_id, kind, dedupe_key, payload, source)
             VALUES ('future', 'casa', 'later', 'k', '{}', 'scan')`);
    const resolve = (decision: string) =>
      call('ana', 'POST', '/pending-actions/resolve', { ids: ['future'], decision });
    expect((await resolve('accept')).body.data.resolved).toBe(0);
    expect((await call('ana', 'PATCH', '/pending-actions/future', {})).status).toBe(422);
    expect((await resolve('review')).body.data.resolved).toBe(1);
  });

  describe('what the pantry already knows', () => {
    const stock = (id: string, name: string, extra: Record<string, unknown> = {}) =>
      db
        .prepare(
          `INSERT INTO ingredients (id, user_id, household_id, name, category, quantity, unit, expiration_date)
           VALUES (@id, @user, 'casa', @name, @category, @quantity, 'unit', @date)`
        )
        .run({ id, name, user: 'ana', category: 'dairy', quantity: 2, date: null, ...extra });
    const accept = async (id: string, user = 'ana') =>
      (await call(user, 'POST', '/pending-actions/resolve', { ids: [id], decision: 'accept' })).body
        .data.resolved;
    const item = (id: string) =>
      db
        .prepare('SELECT quantity, category, expiration_date FROM ingredients WHERE id = ?')
        .get(id);
    afterEach(() => db.exec("UPDATE households SET shared_pantry = 1 WHERE id = 'casa'"));

    it('offers to take out what has expired, by its recorded date only', async () => {
      stock('old', 'Yogur', { date: '2020-01-01' });
      stock('gone', 'Nata', { date: '2020-01-01', quantity: 0 });
      stock('fresh', 'Kefir', { date: '2999-01-01' });
      const { actions, kinds } = await inbox('leo');
      expect(actions).toHaveLength(1);
      expect(kinds).toEqual({ expired_item: 1 });
      expect(actions[0]).toMatchObject({
        kind: 'expired_item',
        payload: { ingredientId: 'old', name: 'Yogur', expiredOn: '2020-01-01' }
      });
      expect(await accept(actions[0].id, 'bea')).toBe(0);
      expect(await accept(actions[0].id, 'leo')).toBe(1);
      expect(item('old')).toMatchObject({ quantity: 0, expiration_date: null });
      expect((await inbox()).pending).toBe(0);
    });

    it('drops a suggestion whose reason is gone and asks again for a new date', async () => {
      stock('old', 'Yogur', { date: '2020-01-01' });
      const [first] = (await inbox()).actions;
      db.exec("UPDATE ingredients SET expiration_date = '2999-01-01'");
      expect(await accept(first.id)).toBe(0);
      expect(item('old')).toMatchObject({ quantity: 2 });
      expect((await inbox()).pending).toBe(0);

      db.exec("UPDATE ingredients SET expiration_date = '2020-02-01'");
      const [second] = (await inbox()).actions;
      await call('ana', 'POST', '/pending-actions/resolve', {
        ids: [second.id],
        decision: 'review'
      });
      expect((await inbox()).pending).toBe(0);
      db.exec("UPDATE ingredients SET expiration_date = '2020-03-01'");
      expect((await inbox()).pending).toBe(1);
    });

    it('sorts what the catalogue knows and leaves the rest alone', async () => {
      stock('bread', 'Pan', { category: 'other' });
      stock('odd', 'Cosa rara', { category: 'other' });
      const { actions } = await inbox();
      expect(actions.map((action: any) => action.payload.category)).toEqual(['bakery']);
      expect(await accept(actions[0].id)).toBe(1);
      expect(item('bread')).toMatchObject({ category: 'bakery' });
      expect((await inbox()).pending).toBe(0);
    });

    it('keeps a pantry that is not shared private', async () => {
      stock('old', 'Yogur', { date: '2020-01-01' });
      expect((await inbox('leo')).pending).toBe(1);
      db.exec("UPDATE households SET shared_pantry = 0 WHERE id = 'casa'");
      expect((await inbox('leo')).pending).toBe(0);
      const { actions } = await inbox('ana');
      expect(actions).toHaveLength(1);
      expect((await inbox('leo')).pending).toBe(0);
      expect(await accept(actions[0].id, 'leo')).toBe(0);
      expect(await accept(actions[0].id)).toBe(1);
    });

    it('asks for the size that a comparison is missing and needs it to accept', async () => {
      await water();
      await paid('AGUA SUELTA', 'Lidl', 40);
      await link('AGUA SUELTA', 'Lidl');
      stock('old', 'Yogur', { date: '2020-01-01' });
      expect((await inbox()).kinds).toEqual({ expired_item: 1, product_size: 1 });
      const { actions, total } = (
        await call('ana', 'GET', '/pending-actions?state=pending&kind=product_size')
      ).body.data;
      expect(total).toBe(1);
      expect(actions[0].payload).toMatchObject({ name: 'AGUA SUELTA', store: 'Lidl' });
      expect(await accept(actions[0].id)).toBe(0);
      await call('ana', 'PATCH', `/pending-actions/${actions[0].id}`, {
        ...actions[0].payload,
        contentAmount: 2,
        contentUnit: 'l'
      });
      expect((await inbox()).kinds.product_size).toBe(1);
      expect(await accept(actions[0].id)).toBe(1);
      expect((await compare('AGUA SUELTA')).cheapest.store).toBe('Lidl');
      expect((await inbox()).kinds).toEqual({ expired_item: 1 });
    });
  });

  describe('reviewing what is already stored', () => {
    const answer = (body: unknown) =>
      vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        requests.push(String(init.body));
        return new Response(
          JSON.stringify({
            id: 'resp_scan',
            status: 'completed',
            output: [
              {
                type: 'message',
                content: [
                  {
                    type: 'output_text',
                    text: typeof body === 'string' ? body : JSON.stringify(body)
                  }
                ]
              }
            ]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      });
    let requests: string[] = [];
    const scan = () => call('ana', 'POST', '/pending-actions/scan-products');
    const provider = () =>
      db
        .prepare(
          `INSERT INTO ai_configs (id, user_id, household_id, name, provider, base_url, api_key, model, is_active)
           VALUES ('ai-scan', 'ana', 'casa', 'Local', 'custom', 'http://localhost:9/v1', 'k', 'm', 1)`
        )
        .run();
    beforeEach(() => {
      requests = [];
    });

    it('asks nothing when every name is known', async () => {
      answer({ products: [] });
      expect((await scan()).body.data).toEqual({ proposed: 0, remaining: 0 });
      expect(requests).toHaveLength(0);
    });

    it('says there is no provider', async () => {
      await paid('AGUA', 'Consum', 60);
      expect((await scan()).status).toBe(409);
    });

    it('proposes by article number, ignores strangers and other homes, and resumes', async () => {
      provider();
      await paid('AGUA MIN', 'Consum', 60);
      await paid('PAN', 'Consum', 60);
      await paid('SECRETO', 'Consum', 60, { household: 'otra', user: 'bea' });
      answer({
        products: [
          { id: 1, product: 'Agua mineral', packCount: 1, contentAmount: 1.5, contentUnit: 'l' },
          { id: 99, product: 'Fantasma' }
        ]
      });
      expect((await scan()).body.data).toEqual({ proposed: 1, remaining: 1 });
      expect(requests[0]).not.toContain('SECRETO');
      expect((await inbox()).actions[0].payload.name).toBe('AGUA MIN');
      await scan();
      expect(requests[1]).not.toContain('AGUA MIN');
    });

    it('reports an unreadable answer', async () => {
      provider();
      await paid('AGUA', 'Consum', 60);
      answer({ products: 'nope' });
      expect((await scan()).status).toBe(422);
      expect((await inbox()).pending).toBe(0);
    });
  });
});

describe('plans waiting to be confirmed', () => {
  const allow = (userId: string, pantry: boolean, calendar: boolean) =>
    db.prepare('UPDATE household_members SET permissions = ? WHERE user_id = ?').run(
      JSON.stringify({
        pantry: { view: pantry, edit: pantry },
        calendar: { view: true, edit: calendar }
      }),
      userId
    );
  const plan = (proposalId: string, weekStart = '2999-01-07') => ({
    proposalId,
    weekStart,
    tasks: []
  });
  const list = async (userId: string) =>
    (await call(userId, 'GET', '/pending-actions?state=pending')).body.data;

  afterEach(() => {
    db.prepare('UPDATE household_members SET permissions = NULL').run();
  });

  it('are only for who can edit the calendar, with or without the pantry', async () => {
    const { proposePlan } = await import('../utils/plan-actions.js');
    proposePlan(db, 'casa', 'household_tasks', plan('week-1'));
    await call('ana', 'POST', '/pantry/ingredients', {
      name: 'Yogur',
      category: 'other',
      quantity: 1,
      unit: 'unit',
      location: 'fridge',
      expirationDate: '2020-01-01'
    });

    const [both] = (await list('ana')).actions.filter((one: any) => one.kind === 'household_tasks');
    expect(both).toMatchObject({
      source: 'automation',
      payload: { weekStart: '2999-01-07', count: 0 }
    });
    expect((await list('ana')).kinds).toMatchObject({ expired_item: 1, household_tasks: 1 });
    const detail = await call('ana', 'GET', `/pending-actions/${both.id}`);
    expect(detail.body.data.payload).toEqual(plan('week-1'));

    allow('leo', true, false);
    expect((await list('leo')).kinds).toEqual({ expired_item: 1 });
    expect((await call('leo', 'GET', `/pending-actions/${both.id}`)).status).toBe(404);
    const review = { ids: [both.id], decision: 'review' };
    expect((await call('leo', 'POST', '/pending-actions/resolve', review)).body.data.resolved).toBe(
      0
    );

    allow('leo', false, true);
    expect(await list('leo')).toMatchObject({ kinds: { household_tasks: 1 }, pending: 1 });
    expect((await call('leo', 'POST', '/pending-actions/scan-products', {})).status).toBe(403);
    expect((await call('bea', 'GET', `/pending-actions/${both.id}`)).status).toBe(404);

    const accept = { ids: [both.id], decision: 'accept' };
    expect((await call('leo', 'POST', '/pending-actions/resolve', accept)).body.data.resolved).toBe(
      0
    );
    expect((await call('leo', 'POST', '/pending-actions/resolve', review)).body.data).toEqual({
      resolved: 1,
      pending: 0
    });

    allow('leo', false, false);
    expect((await call('leo', 'GET', '/pending-actions')).status).toBe(403);
  });

  it('are replaced by the next one and leave once their week is over', async () => {
    const { proposePlan } = await import('../utils/plan-actions.js');
    proposePlan(db, 'casa', 'household_tasks', plan('week-1'));
    proposePlan(db, 'casa', 'household_tasks', plan('week-2', '2999-01-14'));
    expect((await list('ana')).actions.map(({ payload }: any) => payload.weekStart)).toEqual([
      '2999-01-14'
    ]);
    proposePlan(db, 'casa', 'household_tasks', plan('old', '2020-01-06'));
    expect((await list('ana')).actions).toEqual([]);
  });
});
