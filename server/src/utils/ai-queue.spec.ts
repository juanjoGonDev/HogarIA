import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  RECEIPT_RESPONSE_FORMAT,
  RECIPE_RESPONSE_FORMAT
} from '../schemas/ai-generated-output.schema.js';

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

type Sql = import('better-sqlite3').Database;
type AiConfig = import('./ai-client.js').AiConfigRow;
let db: Sql;
let closeDatabase: () => void;
let config: AiConfig;
const userId = 'queue-user';

async function waitFor(predicate: () => boolean, timeoutMs = 2500): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start >= timeoutMs) throw new Error('Timed out waiting for queue state');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function jobRow(id: string) {
  return db.prepare('SELECT * FROM ai_jobs WHERE id = ?').get(id) as Record<string, any>;
}

function seedMovedInventoryProduct(): void {
  db.prepare(
    `INSERT INTO pantry_categories (id, user_id, household_id, key, name, color, position)
     VALUES ('category-drinks', ?, NULL, 'drinks', 'Bebidas', '#123456', 1),
            ('category-dairy', ?, NULL, 'dairy', 'Lácteos', '#654321', 2)`
  ).run(userId, userId);
  db.prepare(
    `INSERT INTO ingredients (id, user_id, household_id, name, category, quantity, unit)
     VALUES ('catalog-milk', ?, NULL, 'Leche semidesnatada', 'drinks', 1, 'l')`
  ).run(userId);
  // A manual category move immediately before upload must be reflected in the prompt snapshot.
  db.prepare("UPDATE ingredients SET category = 'dairy' WHERE id = 'catalog-milk'").run();
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

function responsesCompleted(text: string, id = 'resp_queue_fixture'): Response {
  return new Response(
    JSON.stringify({
      id,
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text }] }]
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
}

function responsesInProgress(id: string): Response {
  return new Response(JSON.stringify({ id, status: 'in_progress', output: [] }), {
    status: 202,
    headers: { 'content-type': 'application/json' }
  });
}

beforeAll(async () => {
  const database = await import('../config/database.js');
  await database.initializeDatabase();
  db = database.getDatabase();
  closeDatabase = database.closeDatabase;
});

afterAll(async () => {
  const { stopWorker } = await import('./ticket-queue.js');
  stopWorker();
  closeDatabase?.();
});

beforeEach(async () => {
  const { stopWorker } = await import('./ticket-queue.js');
  stopWorker();
  db.exec(
    'DELETE FROM household_members; DELETE FROM ai_jobs; DELETE FROM ai_configs; DELETE FROM ingredients; DELETE FROM pantry_categories; UPDATE users SET household_id = NULL; DELETE FROM households; DELETE FROM users;'
  );
  db.prepare('INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(
    userId,
    'queue@test.local',
    'Queue tester',
    'hash'
  );
  db.prepare(
    `INSERT INTO ai_configs
      (id, user_id, name, provider, base_url, api_key, model, retry_attempts, concurrency, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  ).run(
    'config-a',
    userId,
    'Provider A',
    'custom',
    'http://provider.test/v1',
    'secret-key',
    'model-a',
    1,
    1
  );
  config = db.prepare('SELECT * FROM ai_configs WHERE id = ?').get('config-a') as AiConfig;
  vi.stubGlobal('fetch', vi.fn());
});

describe('AI provider queue dispatcher', () => {
  it('derives each job lease from its effective timeout plus a 60-second margin', async () => {
    const { submitAiTask } = await import('./ticket-queue.js');
    const { AI_JOB_LEASE_MARGIN_SECONDS, aiJobLeaseSeconds } = await import('./ai-timeout.js');
    const timeoutMs = 900_123;
    db.prepare('UPDATE ai_configs SET timeout = ? WHERE id = ?').run(timeoutMs, config.id);
    config = db.prepare('SELECT * FROM ai_configs WHERE id = ?').get(config.id) as AiConfig;
    const response = deferred<string>();
    const job = submitAiTask({
      db,
      userId,
      config,
      kind: 'lease-boundary-test',
      run: () => response.promise
    });
    await waitFor(() => jobRow(job.id).status === 'running');

    const lease = db
      .prepare(
        'SELECT ROUND((julianday(lease_until) - julianday(started_at)) * 86400) AS seconds FROM ai_jobs WHERE id = ?'
      )
      .get(job.id) as { seconds: number };
    expect(AI_JOB_LEASE_MARGIN_SECONDS).toBe(60);
    expect(aiJobLeaseSeconds(timeoutMs)).toBe(Math.ceil(timeoutMs / 1000) + 60);
    expect(lease.seconds).toBe(aiJobLeaseSeconds(timeoutMs));

    response.resolve('done');
    await expect(job.result).resolves.toBe('done');

    const unsavedTimeoutMs = 1_800_123;
    const unsavedResponse = deferred<string>();
    const unsavedJob = submitAiTask({
      db,
      userId,
      config: { ...config, id: 'unsaved-config', timeout: unsavedTimeoutMs },
      configId: null,
      kind: 'unsaved-lease-boundary-test',
      run: () => unsavedResponse.promise
    });
    await waitFor(() => jobRow(unsavedJob.id).status === 'running');
    const unsavedLease = db
      .prepare(
        'SELECT ROUND((julianday(lease_until) - julianday(started_at)) * 86400) AS seconds FROM ai_jobs WHERE id = ?'
      )
      .get(unsavedJob.id) as { seconds: number };
    expect(unsavedLease.seconds).toBe(aiJobLeaseSeconds(unsavedTimeoutMs));
    unsavedResponse.resolve('done');
    await expect(unsavedJob.result).resolves.toBe('done');
  });

  it('does not poll the idle database more than once in a short interval', async () => {
    const { ensureWorker, stopWorker } = await import('./ticket-queue.js');
    const prepare = vi.spyOn(db, 'prepare');
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');

    try {
      ensureWorker();
      expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 30_000);
      await new Promise((resolve) => setTimeout(resolve, 250));

      const idlePolls = prepare.mock.calls.filter(([sql]) =>
        String(sql).includes("SELECT DISTINCT config_id FROM ai_jobs WHERE status = 'queued'")
      );
      expect(idlePolls).toHaveLength(1);
    } finally {
      prepare.mockRestore();
      setIntervalSpy.mockRestore();
      stopWorker();
    }
  });

  it('clears the startup wake and reconciliation timer when stopping', async () => {
    const { ensureWorker, stopWorker } = await import('./ticket-queue.js');
    const prepare = vi.spyOn(db, 'prepare');
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

    try {
      ensureWorker();
      stopWorker();
      await new Promise((resolve) => setTimeout(resolve, 50));

      const idlePolls = prepare.mock.calls.filter(([sql]) =>
        String(sql).includes("SELECT DISTINCT config_id FROM ai_jobs WHERE status = 'queued'")
      );
      expect(idlePolls).toHaveLength(0);
      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
      expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);
    } finally {
      prepare.mockRestore();
      clearIntervalSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
      stopWorker();
    }
  });

  it('seeds default pantry categories before snapshotting a new receipt inventory', async () => {
    const { inventarioDeLaCasa } = await import('./ticket-queue.js');
    const { DEFAULT_PANTRY_CATEGORIES } = await import('./pantry-categories.js');

    expect(db.prepare('SELECT COUNT(*) AS count FROM pantry_categories').get()).toEqual({
      count: 0
    });

    const snapshot = inventarioDeLaCasa(db, userId, null);

    expect(snapshot.categorias).toEqual(
      DEFAULT_PANTRY_CATEGORIES.map(({ key, name, parent }) => ({
        clave: key,
        nombre: name,
        padre: parent ?? null
      }))
    );
    expect(db.prepare('SELECT COUNT(*) AS count FROM pantry_categories').get()).toEqual({
      count: DEFAULT_PANTRY_CATEGORIES.length
    });
  });

  it('preserves a nonempty custom category catalog when snapshotting receipt inventory', async () => {
    const { inventarioDeLaCasa } = await import('./ticket-queue.js');
    db.prepare(
      `INSERT INTO pantry_categories (id, user_id, household_id, key, name, color, position)
       VALUES ('category-custom', ?, NULL, 'custom', 'Mi categoría', '#123456', 0)`
    ).run(userId);

    expect(inventarioDeLaCasa(db, userId, null).categorias).toEqual([
      { clave: 'custom', nombre: 'Mi categoría', padre: null }
    ]);
    expect(db.prepare('SELECT COUNT(*) AS count FROM pantry_categories').get()).toEqual({
      count: 1
    });
  });

  it('includes every scoped product and category, preserving parents and excluding other scopes', async () => {
    const { inventarioDeLaCasa } = await import('./ticket-queue.js');
    const otherUserId = 'inventory-other-user';
    db.prepare('INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(
      otherUserId,
      'inventory-other@test.local',
      'Other user',
      'hash'
    );
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'inventory-home-a',
      'Inventory home A',
      'inventory-invite-a'
    );
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'inventory-home-b',
      'Inventory home B',
      'inventory-invite-b'
    );

    const insertCategory = db.prepare(
      `INSERT INTO pantry_categories (id, user_id, household_id, key, name, parent_key, position)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (let index = 0; index < 150; index += 1) {
      insertCategory.run(
        `inventory-personal-category-${index}`,
        userId,
        null,
        `personal-${index}`,
        `Personal ${index}`,
        index === 0 ? null : 'personal-0',
        index
      );
    }
    for (let index = 0; index < 151; index += 1) {
      insertCategory.run(
        `inventory-household-category-${index}`,
        userId,
        'inventory-home-a',
        `household-${index}`,
        `Household ${index}`,
        index === 0 ? null : 'household-0',
        index + 150
      );
    }
    insertCategory.run(
      'inventory-private-category',
      otherUserId,
      null,
      'private-category',
      'Private category',
      null,
      0
    );
    insertCategory.run(
      'inventory-other-home-category',
      otherUserId,
      'inventory-home-b',
      'other-home-category',
      'Other home category',
      null,
      0
    );

    const insertProduct = db.prepare(
      `INSERT INTO ingredients
        (id, user_id, household_id, name, category, quantity, unit, expiration_date, location, barcode, notes)
       VALUES (?, ?, ?, ?, ?, 12, 'ud', '2026-01-01', 'private cupboard', 'secret-barcode', 'private note')`
    );
    for (let index = 0; index < 1000; index += 1) {
      insertProduct.run(
        `inventory-personal-product-${index}`,
        userId,
        null,
        `Producto personal ${String(index).padStart(4, '0')}`,
        'personal-0'
      );
    }
    for (let index = 0; index < 1001; index += 1) {
      insertProduct.run(
        `inventory-household-product-${index}`,
        userId,
        'inventory-home-a',
        `Producto hogar ${String(index).padStart(4, '0')}`,
        'household-0'
      );
    }
    insertProduct.run(
      'inventory-private-product',
      otherUserId,
      null,
      'Producto privado ajeno',
      'private-category'
    );
    insertProduct.run(
      'inventory-other-home-product',
      otherUserId,
      'inventory-home-b',
      'Producto de otro hogar',
      'other-home-category'
    );

    const snapshot = inventarioDeLaCasa(db, userId, 'inventory-home-a');

    expect(snapshot.categorias).toHaveLength(301);
    expect(snapshot.categorias).toContainEqual({
      clave: 'household-150',
      nombre: 'Household 150',
      padre: 'household-0'
    });
    expect(snapshot.productos).toHaveLength(2001);
    expect(snapshot.productos).toContainEqual({
      categoria: 'household-0',
      nombre: 'Producto hogar 1000',
      unidad: 'ud'
    });
    expect(snapshot.productos).toContainEqual({
      categoria: 'personal-0',
      nombre: 'Producto personal 0999',
      unidad: 'ud'
    });
    expect(snapshot.productos.some(({ nombre }) => nombre.includes('privado ajeno'))).toBe(false);
    expect(snapshot.productos.some(({ nombre }) => nombre.includes('otro hogar'))).toBe(false);
    expect(Object.keys(snapshot.productos[0] ?? {}).sort()).toEqual([
      'categoria',
      'nombre',
      'unidad'
    ]);
    expect(Object.keys(snapshot.categorias[0] ?? {}).sort()).toEqual(['clave', 'nombre', 'padre']);
  });

  it('returns only the caller’s active AI jobs through a minimal allowlisted DTO', async () => {
    const { activeAiJobsForUser } = await import('./ticket-queue.js');
    const otherUserId = 'active-job-other-user';
    db.prepare('INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(
      otherUserId,
      'active-job-other@test.local',
      'Other user',
      'hash'
    );
    db.prepare(
      `INSERT INTO ai_jobs
        (id, user_id, config_id, kind, status, error_detail, provider_response_id, provider_transport,
         provider_http_status, elapsed_ms, diagnostic_stage)
       VALUES
        ('active-own-running', ?, ?, 'assistant', 'running', 'secret provider body', 'resp_secret',
         'responses_background', 200, 100, 'polling'),
        ('active-own-queued', ?, ?, 'receipt', 'queued', NULL, NULL, NULL, NULL, NULL, NULL),
        ('active-own-photo', ?, NULL, 'product_image_search', 'running', NULL, NULL, NULL, NULL, NULL, NULL),
        ('active-own-done', ?, ?, 'recipe', 'done', NULL, NULL, NULL, NULL, NULL, NULL),
        ('active-other-running', ?, ?, 'recipe', 'running', NULL, NULL, NULL, NULL, NULL, NULL)`
    ).run(userId, config.id, userId, config.id, userId, userId, config.id, otherUserId, config.id);
    db.prepare(
      "UPDATE ai_jobs SET started_at = CURRENT_TIMESTAMP WHERE id = 'active-own-running'"
    ).run();

    const jobs = activeAiJobsForUser(db, userId);

    expect(jobs).toHaveLength(2);
    expect(jobs.map(({ id }) => id).sort()).toEqual(['active-own-queued', 'active-own-running']);
    expect(jobs.find(({ id }) => id === 'active-own-running')).toMatchObject({
      kind: 'assistant',
      status: 'running',
      createdAt: expect.any(String),
      startedAt: expect.any(String)
    });
    expect(Object.keys(jobs[0] ?? {}).sort()).toEqual([
      'createdAt',
      'id',
      'kind',
      'startedAt',
      'status'
    ]);
    expect(JSON.stringify(jobs)).not.toContain('secret');
    expect(JSON.stringify(jobs)).not.toContain('resp_secret');
  });

  it('keeps a household job pinned to its home when another member changes homes before claim', async () => {
    const { submitAiTask } = await import('./ticket-queue.js');
    const configOwnerId = 'household-config-owner';
    db.prepare('INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(
      configOwnerId,
      'owner@test.local',
      'Config owner',
      'hash'
    );
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'home-a',
      'Home A',
      'invite-a'
    );
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'home-b',
      'Home B',
      'invite-b'
    );
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'member', '{}'), (?, ?, ?, 'admin', '{}'), (?, ?, ?, 'member', '{}')`
    ).run(
      'membership-actor-a',
      'home-a',
      userId,
      'membership-owner-a',
      'home-a',
      configOwnerId,
      'membership-actor-b',
      'home-b',
      userId
    );
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run('home-a', userId);
    db.prepare(
      `INSERT INTO ai_configs
        (id, user_id, household_id, name, provider, base_url, api_key, model, concurrency, is_active)
       VALUES ('home-a-config', ?, 'home-a', 'Home A', 'custom', 'http://provider.test/v1',
         'synthetic-key', 'model-a', 1, 1)`
    ).run(configOwnerId);
    db.prepare(
      `INSERT INTO ai_configs
        (id, user_id, household_id, name, provider, base_url, api_key, model, concurrency, is_active)
       VALUES ('home-b-config', ?, 'home-b', 'Home B', 'custom', 'http://provider.test/v1',
         'synthetic-key-b', 'model-b', 1, 1)`
    ).run(configOwnerId);
    const sharedConfig = db
      .prepare('SELECT * FROM ai_configs WHERE id = ?')
      .get('home-a-config') as AiConfig;
    const started = deferred<string>();
    const release = deferred<string>();

    const job = submitAiTask({
      db,
      userId,
      config: sharedConfig,
      kind: 'recipe.generate',
      run: async (fixedConfig) => {
        started.resolve(fixedConfig?.id ?? 'missing-config');
        return release.promise;
      }
    });
    const settledResult = job.result.then(
      (value) => ({ value }),
      (error: unknown) => ({ error })
    );
    expect(jobRow(job.id)).toMatchObject({
      user_id: userId,
      household_id: 'home-a',
      config_id: 'home-a-config'
    });
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run('home-b', userId);

    await expect(started.promise).resolves.toBe('home-a-config');
    const { queueForConfig } = await import('./ticket-queue.js');
    expect(queueForConfig(db, userId, 'home-a-config').some((entry) => entry.id === job.id)).toBe(
      false
    );
    expect(queueForConfig(db, userId, 'home-b-config').some((entry) => entry.id === job.id)).toBe(
      false
    );
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run('home-a', userId);
    expect(queueForConfig(db, userId, 'home-a-config').some((entry) => entry.id === job.id)).toBe(
      true
    );
    release.resolve('home-a-config');
    await expect(settledResult).resolves.toEqual({ value: 'home-a-config' });
    expect(jobRow(job.id)).toMatchObject({ household_id: 'home-a', status: 'done' });
  });

  it('resolves AI config from the prompt household instead of a changed active selection', async () => {
    const { dispatchAI } = await import('./ticket-queue.js');
    const configOwnerId = 'scoped-config-owner';
    db.prepare('INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(
      configOwnerId,
      'scoped-owner@test.local',
      'Scoped config owner',
      'hash'
    );
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?), (?, ?, ?)').run(
      'scope-home-a',
      'Scope A',
      'scope-a',
      'scope-home-b',
      'Scope B',
      'scope-b'
    );
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, 'scope-home-a', ?, 'member', '{}'), (?, 'scope-home-a', ?, 'admin', '{}'),
              (?, 'scope-home-b', ?, 'member', '{}')`
    ).run('scope-a-actor', userId, 'scope-a-owner', configOwnerId, 'scope-b-actor', userId);
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run('scope-home-b', userId);
    db.prepare(
      `INSERT INTO ai_configs
        (id, user_id, household_id, name, provider, base_url, api_key, model, concurrency, is_active)
       VALUES ('scope-a-config', ?, 'scope-home-a', 'Scope A', 'custom', 'http://provider.test/v1',
         'scope-a-secret', 'model-a', 1, 1),
              ('scope-b-config', ?, 'scope-home-b', 'Scope B', 'custom', 'http://provider.test/v1',
         'scope-b-secret', 'model-b', 1, 1)`
    ).run(configOwnerId, configOwnerId);

    const provider = vi.fn(async (_url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      expect(request.model).toBe('model-a');
      expect(request.background).toBe(true);
      expect(init.headers).toMatchObject({ Authorization: 'Bearer scope-a-secret' });
      return responsesCompleted('{}', 'resp_scope_household');
    });
    vi.stubGlobal('fetch', provider);

    const result = await dispatchAI(
      userId,
      [{ role: 'user', content: 'synthetic' }],
      db,
      RECIPE_RESPONSE_FORMAT,
      'household_plan',
      undefined,
      'scope-home-a'
    );

    expect(result).toBe('{}');
    expect(provider).toHaveBeenCalledTimes(1);
    expect(db.prepare('SELECT household_id, config_id, status FROM ai_jobs').get()).toMatchObject({
      household_id: 'scope-home-a',
      config_id: 'scope-a-config',
      status: 'done'
    });
  });

  it('pins a receipt job and its provider from the receipt home, not the current selection', async () => {
    const { encolarTicket, stopWorker } = await import('./ticket-queue.js');
    const configOwnerId = 'receipt-config-owner';
    db.prepare('INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(
      configOwnerId,
      'receipt-owner@test.local',
      'Receipt config owner',
      'hash'
    );
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'receipt-home-a',
      'Receipt home A',
      'receipt-invite-a'
    );
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'receipt-home-b',
      'Receipt home B',
      'receipt-invite-b'
    );
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'member', '{}'), (?, ?, ?, 'admin', '{}'), (?, ?, ?, 'member', '{}')`
    ).run(
      'receipt-actor-a',
      'receipt-home-a',
      userId,
      'receipt-owner-a',
      'receipt-home-a',
      configOwnerId,
      'receipt-actor-b',
      'receipt-home-b',
      userId
    );
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run('receipt-home-b', userId);
    db.prepare(
      `INSERT INTO ai_configs
        (id, user_id, household_id, name, provider, base_url, api_key, model, concurrency, is_active)
       VALUES ('receipt-home-a-config', ?, 'receipt-home-a', 'Receipt Home A', 'custom',
         'http://provider.test/v1', 'synthetic-receipt-key', 'model-a', 1, 1)`
    ).run(configOwnerId);
    db.prepare(
      `INSERT INTO receipts (id, user_id, household_id, status, file_url, file_kind)
       VALUES ('receipt-home-a-ticket', ?, 'receipt-home-a', 'queued', '/synthetic/ticket.png', 'png')`
    ).run(userId);

    try {
      const jobId = encolarTicket(db, userId, 'receipt-home-a-ticket');
      expect(jobRow(jobId)).toMatchObject({
        user_id: userId,
        household_id: 'receipt-home-a',
        config_id: 'receipt-home-a-config',
        receipt_id: 'receipt-home-a-ticket'
      });
    } finally {
      stopWorker();
    }
  });

  it('pins each call to the selected configuration and never persists prompt or API key in ai_jobs', async () => {
    const { submitAiTask } = await import('./ticket-queue.js');
    const prompt = 'private allergy and household details';
    const job = submitAiTask({
      db,
      userId,
      config,
      kind: 'recipe.generate',
      run: async (fixedConfig) => `${fixedConfig?.id}:${prompt}`
    });

    expect(jobRow(job.id)).toMatchObject({
      config_id: 'config-a',
      kind: 'recipe.generate',
      status: 'queued'
    });
    const columns = db.prepare('PRAGMA table_info(ai_jobs)').all() as { name: string }[];
    expect(columns.map((column) => column.name)).not.toContain('payload');
    expect(JSON.stringify(jobRow(job.id))).not.toContain(prompt);
    expect(JSON.stringify(jobRow(job.id))).not.toContain('secret-key');
    await expect(job.result).resolves.toBe('config-a:private allergy and household details');
  });

  it('enforces per-config maximum concurrency while another config proceeds independently', async () => {
    const { submitAiTask } = await import('./ticket-queue.js');
    const firstStarted = deferred();
    const releaseFirst = deferred();
    const secondStarted = deferred();
    const thirdStarted = deferred();
    const first = submitAiTask({
      db,
      userId,
      config,
      kind: 'test.first',
      run: async () => {
        firstStarted.resolve();
        await releaseFirst.promise;
        return 'first';
      }
    });
    const second = submitAiTask({
      db,
      userId,
      config,
      kind: 'test.second',
      run: async () => {
        secondStarted.resolve();
        return 'second';
      }
    });
    const third = submitAiTask({
      db,
      userId,
      config,
      kind: 'test.third',
      run: async () => {
        thirdStarted.resolve();
        return 'third';
      }
    });
    const otherConfig = {
      ...config,
      id: 'config-b',
      concurrency: 1
    };
    db.prepare(
      `INSERT INTO ai_configs
        (id, user_id, name, provider, base_url, api_key, model, retry_attempts, concurrency, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    ).run(
      'config-b',
      userId,
      'Provider B',
      'custom',
      'http://provider-b.test/v1',
      'other-secret',
      'model-b',
      0,
      1
    );
    const independent = submitAiTask({
      db,
      userId,
      config: otherConfig,
      kind: 'test.independent',
      run: async () => 'independent'
    });

    await Promise.all([firstStarted.promise, independent.result]);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(jobRow(second.id).status).toBe('queued');
    expect(jobRow(third.id).status).toBe('queued');
    expect(jobRow(independent.id).config_id).toBe('config-b');

    releaseFirst.resolve();
    await Promise.all([
      first.result,
      secondStarted.promise,
      second.result,
      thirdStarted.promise,
      third.result
    ]);
    expect(jobRow(first.id).status).toBe('done');
    expect(jobRow(second.id).status).toBe('done');
    expect(jobRow(third.id).status).toBe('done');
  });

  it('lowering a provider cap stops new claims but does not abort its running jobs', async () => {
    const { submitAiTask } = await import('./ticket-queue.js');
    db.prepare('UPDATE ai_configs SET concurrency = 2 WHERE id = ?').run('config-a');
    const release = [deferred(), deferred()];
    const started = [deferred(), deferred()];
    const jobs = started.map((signal, index) =>
      submitAiTask({
        db,
        userId,
        config,
        kind: `test.cap.${index}`,
        run: async () => {
          signal.resolve();
          await release[index].promise;
          return index;
        }
      })
    );
    const thirdStarted = deferred();
    const third = submitAiTask({
      db,
      userId,
      config,
      kind: 'test.cap.queued',
      run: async () => {
        thirdStarted.resolve();
        return 3;
      }
    });

    await Promise.all(started.map((signal) => signal.promise));
    db.prepare('UPDATE ai_configs SET concurrency = 1 WHERE id = ?').run('config-a');
    expect(jobs.every((job) => jobRow(job.id).status === 'running')).toBe(true);
    expect(jobRow(third.id).status).toBe('queued');

    release[0].resolve();
    await jobs[0].result;
    await new Promise((resolve) => setTimeout(resolve, 130));
    expect(jobRow(jobs[1].id).status).toBe('running');
    expect(jobRow(third.id).status).toBe('queued');

    release[1].resolve();
    await Promise.all([jobs[1].result, thirdStarted.promise, third.result]);
    expect(jobRow(third.id).status).toBe('done');
  });

  it('does not claim a generic job whose payload closure belongs to another process', async () => {
    const { submitAiTask } = await import('./ticket-queue.js');
    db.prepare('UPDATE ai_configs SET concurrency = 2 WHERE id = ?').run('config-a');
    const started = deferred();
    const release = deferred();
    const local = submitAiTask({
      db,
      userId,
      config,
      kind: 'test.local-owner',
      run: async () => {
        started.resolve();
        await release.promise;
        return 'done';
      }
    });
    await started.promise;
    db.prepare(
      `INSERT INTO ai_jobs (id, user_id, config_id, kind, status, max_attempts)
       VALUES ('foreign-owner', ?, 'config-a', 'recipe', 'queued', 2)`
    ).run(userId);

    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(jobRow('foreign-owner').status).toBe('queued');
    expect(jobRow(local.id).status).toBe('running');

    release.resolve();
    await local.result;
  });

  it('treats a concurrency value of zero as unlimited, but still dispatches through the queue', async () => {
    const { submitAiTask } = await import('./ticket-queue.js');
    db.prepare('UPDATE ai_configs SET concurrency = 0 WHERE id = ?').run('config-a');
    const release = deferred();
    const started = [deferred(), deferred(), deferred()];
    const unlimited = { ...config, concurrency: 0 };
    const jobs = started.map((signal, index) =>
      submitAiTask({
        db,
        userId,
        config: unlimited,
        kind: `test.unlimited.${index}`,
        run: async () => {
          signal.resolve();
          await release.promise;
          return index;
        }
      })
    );

    await Promise.all(started.map((signal) => signal.promise));
    expect(jobs.every((job) => jobRow(job.id).status === 'running')).toBe(true);
    release.resolve();
    await Promise.all(jobs.map((job) => job.result));
  });

  it('reports concurrency safely for defaults, caps and missing active configs', async () => {
    const { concurrenciaDe } = await import('./ticket-queue.js');
    expect(concurrenciaDe(db, userId)).toBe(1);

    db.prepare('UPDATE ai_configs SET concurrency = 0 WHERE id = ?').run('config-a');
    expect(concurrenciaDe(db, userId)).toBe(Number.POSITIVE_INFINITY);

    db.prepare('UPDATE ai_configs SET concurrency = 12 WHERE id = ?').run('config-a');
    expect(concurrenciaDe(db, userId)).toBe(8);

    db.prepare('UPDATE ai_configs SET is_active = 0 WHERE id = ?').run('config-a');
    expect(concurrenciaDe(db, userId)).toBe(Number.POSITIVE_INFINITY);
  });

  it('rejects excessive resident payloads and enforces the per-user job cap', async () => {
    const { submitAiTask, cancelarTrabajo } = await import('./ticket-queue.js');
    const task = {
      db,
      userId,
      config,
      kind: 'test.capacity',
      run: async (_fixed: AiConfig | null, signal: AbortSignal) =>
        await new Promise<never>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
        })
    };

    let payloadError: unknown;
    try {
      submitAiTask({ ...task, payloadBytes: 32 * 1024 * 1024 + 1 });
    } catch (error) {
      payloadError = error;
    }
    expect(payloadError).toMatchObject({ detail: 'QUEUE_CAPACITY' });

    const jobs = Array.from({ length: 100 }, () => submitAiTask(task));
    const results = jobs.map((job) => job.result.catch(() => undefined));
    let countError: unknown;
    try {
      submitAiTask(task);
    } catch (error) {
      countError = error;
    }
    expect(countError).toMatchObject({ detail: 'QUEUE_CAPACITY' });
    for (const job of jobs) cancelarTrabajo(db, userId, 'config-a', job.id);
    await Promise.all(results);
    expect(db.prepare('SELECT COUNT(*) AS n FROM ai_jobs').get()).toMatchObject({ n: 100 });
  });

  it('does not retry when a provider explicitly lacks Responses background support', async () => {
    const { dispatchAI } = await import('./ticket-queue.js');
    const fakeFetch = vi.mocked(fetch);
    fakeFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'background_not_supported' } }), {
        status: 501,
        headers: { 'content-type': 'application/json' }
      })
    );

    const result = dispatchAI(
      userId,
      [{ role: 'user', content: 'synthetic unsupported-background prompt' }],
      db,
      RECIPE_RESPONSE_FORMAT,
      'recipe'
    );
    void result.catch(() => undefined);
    await waitFor(() => {
      const row = db
        .prepare(
          'SELECT status, attempts FROM ai_jobs WHERE kind = ? ORDER BY created_at DESC LIMIT 1'
        )
        .get('recipe') as { status: string; attempts: number } | undefined;
      return row?.status === 'failed' && row.attempts === 1;
    });

    expect(fakeFetch).toHaveBeenCalledTimes(1);
    expect(db.prepare('SELECT status, attempts FROM ai_jobs WHERE kind = ?').get('recipe')).toEqual(
      { status: 'failed', attempts: 1 }
    );
  });

  it('rejects permanent provider 400 waiters promptly without a manual retry window', async () => {
    const { AiCallError } = await import('./ai-client.js');
    const { queueForConfig, submitAiTask, stopWorker } = await import('./ticket-queue.js');
    const job = submitAiTask({
      db,
      userId,
      id: 'permanent-provider-400',
      config: { ...config, retry_attempts: 0, concurrency: 1 },
      kind: 'test.permanent_provider_error',
      run: async () => {
        throw new AiCallError('PROVIDER', 'Provider rejected request', 'HTTP 400', 400);
      }
    });
    let timeout: NodeJS.Timeout | undefined;
    const outcome = job.result.then(
      () => ({ status: 'resolved' as const }),
      (error) => ({ status: 'rejected' as const, error })
    );

    try {
      const settled = await Promise.race([
        outcome,
        new Promise<{ status: 'timed-out' }>((resolve) => {
          timeout = setTimeout(() => resolve({ status: 'timed-out' }), 500);
        })
      ]);
      expect(settled).toMatchObject({
        status: 'rejected',
        error: { code: 'PROVIDER', providerHttpStatus: 400 }
      });
      expect(jobRow(job.id)).toMatchObject({ status: 'failed', attempts: 1, max_attempts: 1 });
      expect(queueForConfig(db, userId, config.id).find(({ id }) => id === job.id)).toMatchObject({
        retryable: false
      });
    } finally {
      if (timeout) clearTimeout(timeout);
      stopWorker();
    }
  });

  it('fails permanent provider 400s after one attempt but keeps transient 503 retries', async () => {
    const { dispatchAI } = await import('./ticket-queue.js');
    const fakeFetch = vi.mocked(fetch);
    fakeFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            type: 'invalid_request_error',
            code: 'unsupported_parameter',
            param: 'temperature',
            message: 'synthetic provider detail'
          }
        }),
        { status: 400, headers: { 'content-type': 'application/json' } }
      )
    );

    const permanent = dispatchAI(
      userId,
      [{ role: 'user', content: 'synthetic permanent request' }],
      db,
      RECIPE_RESPONSE_FORMAT,
      'recipe'
    );
    void permanent.catch(() => undefined);

    await waitFor(() => {
      const row = db
        .prepare('SELECT status FROM ai_jobs WHERE kind = ? AND provider_http_status = 400 LIMIT 1')
        .get('recipe') as { status: string } | undefined;
      return row?.status === 'failed';
    });

    expect(
      db
        .prepare(
          'SELECT status, attempts FROM ai_jobs WHERE kind = ? AND provider_http_status = 400'
        )
        .get('recipe')
    ).toMatchObject({
      status: 'failed',
      attempts: 1
    });

    fakeFetch
      .mockResolvedValueOnce(new Response('synthetic unavailable', { status: 503 }))
      .mockResolvedValueOnce(responsesCompleted('{}', 'resp_retry_after_503'));
    await expect(
      dispatchAI(
        userId,
        [{ role: 'user', content: 'synthetic transient request' }],
        db,
        RECIPE_RESPONSE_FORMAT,
        'recipe'
      )
    ).resolves.toBe('{}');

    expect(
      db
        .prepare(
          "SELECT status, attempts, provider_http_status FROM ai_jobs WHERE kind = 'recipe' AND status = 'done'"
        )
        .get()
    ).toMatchObject({
      status: 'done',
      attempts: 2,
      provider_http_status: 200
    });
    expect(fakeFetch).toHaveBeenCalledTimes(3);
  });

  it('does not persist ticket lines until the complete background response passes validation', async () => {
    const originalDatabasePath = process.env.DATABASE_PATH;
    const isolatedDirectory = mkdtempSync(join(tmpdir(), 'hogaria-ai-queue-invalid-ticket-'));
    const { encolarTicket, stopWorker } = await import('./ticket-queue.js');
    try {
      process.env.DATABASE_PATH = join(isolatedDirectory, 'database.sqlite');
      const { storeTicket, uploadsRoot } = await import('./uploads.js');
      const fileUrl = storeTicket(
        'synthetic-invalid-ticket',
        Buffer.from('synthetic invalid ticket'),
        'png',
        uploadsRoot()
      );
      const receiptId = 'synthetic-invalid-receipt';
      db.prepare(
        `INSERT INTO receipts (id, user_id, status, file_url, file_kind)
         VALUES (?, ?, 'queued', ?, 'png')`
      ).run(receiptId, userId, fileUrl);
      vi.mocked(fetch).mockResolvedValueOnce(
        responsesCompleted(
          JSON.stringify({ lines: [{ name: 'No debe persistir' }] }),
          'resp_invalid_ticket'
        )
      );

      const jobId = encolarTicket(db, userId, receiptId);
      await waitFor(() => jobRow(jobId).status === 'failed');

      expect(
        db.prepare('SELECT COUNT(*) AS n FROM receipt_items WHERE receipt_id = ?').get(receiptId)
      ).toEqual({ n: 0 });
      expect(db.prepare('SELECT status FROM receipts WHERE id = ?').get(receiptId)).toEqual({
        status: 'failed'
      });
    } finally {
      stopWorker();
      process.env.DATABASE_PATH = originalDatabasePath ?? ':memory:';
      rmSync(isolatedDirectory, { recursive: true, force: true });
    }
  });

  it('routes JSON requests, streaming and connection probes through the provider dispatcher', async () => {
    const { dispatchAI, dispatchAIStreaming, dispatchPingDeConexion } =
      await import('./ticket-queue.js');
    const fakeFetch = vi.mocked(fetch);

    fakeFetch.mockResolvedValueOnce(responsesCompleted('recipe result', 'resp_recipe_dispatch'));
    await expect(
      dispatchAI(
        userId,
        [{ role: 'user', content: 'synthetic recipe prompt' }],
        db,
        RECIPE_RESPONSE_FORMAT,
        'recipe'
      )
    ).resolves.toBe('recipe result');
    const recipeRequest = JSON.parse(String(fakeFetch.mock.calls[0][1]?.body));
    expect(recipeRequest).toMatchObject({ background: true, store: true });
    expect(recipeRequest.text.format).toEqual({
      type: 'json_schema',
      name: RECIPE_RESPONSE_FORMAT.json_schema.name,
      strict: true,
      schema: RECIPE_RESPONSE_FORMAT.json_schema.schema
    });
    expect(
      db.prepare('SELECT kind, status FROM ai_jobs ORDER BY created_at DESC LIMIT 1').get()
    ).toMatchObject({ kind: 'recipe', status: 'done' });

    fakeFetch.mockResolvedValueOnce(responsesCompleted('chunk', 'resp_receipt_dispatch'));
    const deltas: string[] = [];
    await expect(
      dispatchAIStreaming(
        userId,
        [{ role: 'user', content: 'synthetic receipt prompt' }],
        db,
        (chunk) => deltas.push(chunk),
        RECEIPT_RESPONSE_FORMAT,
        new AbortController().signal
      )
    ).resolves.toBe('chunk');
    expect(deltas).toEqual(['chunk']);

    fakeFetch.mockResolvedValueOnce(
      responsesCompleted('{"status":"ok","message":"synthetic ok"}', 'resp_1234567')
    );
    await expect(
      dispatchPingDeConexion(
        { base_url: config.base_url, api_key: config.api_key, model: config.model },
        { db, userId, config, configId: config.id }
      )
    ).resolves.toMatchObject({ ok: true, message: 'synthetic ok' });
    expect(
      db.prepare('SELECT kind, status FROM ai_jobs WHERE kind = ?').get('connection_test')
    ).toMatchObject({ kind: 'connection_test', status: 'done' });
    expect(
      db
        .prepare(
          'SELECT max_attempts, provider_response_id, provider_transport FROM ai_jobs WHERE kind = ?'
        )
        .get('connection_test')
    ).toMatchObject({
      max_attempts: 1,
      provider_response_id: 'resp_1234567',
      provider_transport: 'responses_background'
    });
    const connectionJob = db
      .prepare('SELECT id, worker_trace_json FROM ai_jobs WHERE kind = ?')
      .get('connection_test') as { id: string; worker_trace_json: string };
    const trace = JSON.parse(connectionJob.worker_trace_json);
    expect(trace.map((event: { stage: string }) => event.stage)).toEqual([
      'worker_claimed',
      'worker_started',
      'runtime_started',
      'provider_submitting',
      'provider_completed',
      'runtime_finished'
    ]);
    expect(
      trace.every(
        (event: { claimGeneration: number; attempt: number }) =>
          event.claimGeneration === 1 && event.attempt === 1
      )
    ).toBe(true);
    expect(connectionJob.worker_trace_json).not.toContain(config.api_key);
    expect(connectionJob.worker_trace_json).not.toContain('Prueba de conexión');
  });

  it('rejects normal and streaming AI calls when the user has no active provider', async () => {
    const { dispatchAI, dispatchAIStreaming } = await import('./ticket-queue.js');
    db.prepare('UPDATE ai_configs SET is_active = 0 WHERE id = ?').run(config.id);
    const messages = [{ role: 'user' as const, content: 'synthetic request' }];

    await expect(dispatchAI(userId, messages, db, RECIPE_RESPONSE_FORMAT)).rejects.toMatchObject({
      code: 'NO_CONFIG'
    });
    await expect(
      dispatchAIStreaming(
        userId,
        messages,
        db,
        () => undefined,
        RECEIPT_RESPONSE_FORMAT,
        new AbortController().signal
      )
    ).rejects.toMatchObject({ code: 'NO_CONFIG' });
    expect(db.prepare('SELECT COUNT(*) AS n FROM ai_jobs').get()).toMatchObject({ n: 0 });
  });

  it('stops orphaned provider jobs and settles any local request closure', async () => {
    const { submitAiTask } = await import('./ticket-queue.js');
    const orphan = submitAiTask({
      db,
      userId,
      config,
      configId: 'deleted-provider',
      kind: 'test.orphaned',
      run: async () => 'must not run'
    });
    const rejected = expect(orphan.result).rejects.toThrow();
    db.prepare(
      `INSERT INTO ai_jobs (id, user_id, config_id, kind, status, max_attempts)
       VALUES ('orphan-without-runtime', ?, 'deleted-provider', 'recipe', 'queued', 1)`
    ).run(userId);

    await waitFor(
      () =>
        jobRow(orphan.id).status === 'stopped' &&
        jobRow('orphan-without-runtime').status === 'stopped'
    );
    await rejected;
    expect(jobRow(orphan.id)).toMatchObject({
      status: 'stopped',
      error_code: 'CONFIG_UNAVAILABLE'
    });
    expect(jobRow('orphan-without-runtime')).toMatchObject({
      status: 'stopped',
      error_code: 'CONFIG_UNAVAILABLE'
    });
  });

  it('processes a synthetic ticket through the pinned background response and final schema', async () => {
    const originalDatabasePath = process.env.DATABASE_PATH;
    const isolatedDirectory = mkdtempSync(join(tmpdir(), 'hogaria-ai-queue-ticket-'));
    const { encolarTicket, stopWorker } = await import('./ticket-queue.js');
    try {
      process.env.DATABASE_PATH = join(isolatedDirectory, 'database.sqlite');
      const { storeTicket, uploadsRoot } = await import('./uploads.js');
      const pdf = Buffer.from('%PDF-1.7 synthetic queue ticket');
      const fileUrl = storeTicket('synthetic-queue-ticket', pdf, 'pdf', uploadsRoot());
      const receiptId = 'synthetic-queue-receipt';
      const finalAnswer = {
        lines: [
          {
            name: 'Tomate',
            quantity: 2,
            unit: 'kg',
            category: 'vegetables',
            createCategory: false,
            priceMinor: 500,
            offer: { buy: 2, take: 1 },
            confidence: 0.9,
            note: 'synthetic line'
          },
          {
            name: 'Tomáte',
            quantity: 2,
            unit: 'kg',
            category: 'vegetables',
            createCategory: false,
            priceMinor: 500,
            offer: { buy: 2, take: 1 },
            confidence: 0.7,
            note: ''
          },
          {
            name: 'Pan ' + 'artesano '.repeat(300),
            quantity: 1,
            unit: 'unidad/'.repeat(320),
            category: 'other',
            createCategory: false,
            priceMinor: 150,
            note: 'Detalle '.repeat(400)
          },
          { name: 'Agua mineral', category: 'beverages', createCategory: false, priceMinor: 100 },
          { name: 'AGUA mineral', category: 'beverages', createCategory: false, priceMinor: 100 }
        ],
        store: 'Mercado sintético',
        purchaseDate: '2024-02-29',
        currency: 'EUR',
        totalMinor: 850,
        warnings: []
      };
      seedMovedInventoryProduct();
      const insertCategory = db.prepare(
        `INSERT INTO pantry_categories (id, user_id, household_id, key, name, parent_key, position)
         VALUES (?, ?, NULL, ?, ?, ?, ?)`
      );
      for (let index = 0; index < 299; index += 1) {
        insertCategory.run(
          `receipt-bulk-category-${index}`,
          userId,
          `receipt-bulk-${index}`,
          `Receipt category ${index}`,
          index === 0 ? null : 'receipt-bulk-0',
          index + 3
        );
      }
      const insertProduct = db.prepare(
        `INSERT INTO ingredients (id, user_id, household_id, name, category, quantity, unit)
         VALUES (?, ?, NULL, ?, 'receipt-bulk-0', 1, 'ud')`
      );
      for (let index = 0; index < 2000; index += 1) {
        insertProduct.run(
          `receipt-bulk-product-${index}`,
          userId,
          `Ticket catalog product ${String(index).padStart(4, '0')}`
        );
      }
      vi.mocked(fetch).mockResolvedValueOnce(
        responsesCompleted(JSON.stringify(finalAnswer), 'resp_receipt_pdf')
      );
      db.prepare(
        `INSERT INTO receipts (id, user_id, status, file_url, file_kind, ai_output_language)
         VALUES (?, ?, 'queued', ?, 'pdf', 'en')`
      ).run(receiptId, userId, fileUrl);

      const jobId = encolarTicket(db, userId, receiptId);
      await waitFor(() => jobRow(jobId).status === 'done');
      const providerRequest = JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body));
      const providerMessages = providerRequest.input as {
        role: string;
        content:
          | string
          | Array<{
              type?: string;
              text?: string;
              filename?: string;
              file_data?: string;
            }>;
      }[];
      expect(providerRequest).toMatchObject({ background: true, store: true });
      expect(providerRequest.text.format).toEqual({
        type: 'json_schema',
        name: RECEIPT_RESPONSE_FORMAT.json_schema.name,
        strict: true,
        schema: RECEIPT_RESPONSE_FORMAT.json_schema.schema
      });
      expect(providerRequest.instructions).toContain('English (United Kingdom)');
      expect(providerRequest.instructions).toContain('warnings');
      const ticketContent = providerMessages.find(({ role }) => role === 'user')?.content;
      expect(Array.isArray(ticketContent)).toBe(true);
      const ticketTextParts = Array.isArray(ticketContent)
        ? ticketContent.filter(({ type }) => type === 'input_text')
        : [];
      expect(ticketTextParts).toHaveLength(1);
      expect(ticketTextParts[0]?.text).toContain('inventario.json');
      expect(ticketTextParts[0]?.text).toContain('adjunto');
      const ticketParts = Array.isArray(ticketContent) ? ticketContent : [];
      const inventoryFilePart = ticketParts.find(
        ({ type, filename }) => type === 'input_file' && filename === 'inventario.json'
      );
      expect(inventoryFilePart?.file_data?.startsWith('data:application/json;base64,')).toBe(true);
      const inventoryBase64 = inventoryFilePart?.file_data?.replace(
        'data:application/json;base64,',
        ''
      );
      expect(inventoryBase64).toBeTruthy();
      const inventorySnapshot = JSON.parse(
        Buffer.from(inventoryBase64!, 'base64').toString('utf8')
      ) as {
        categorias: { clave: string; nombre: string; padre: string | null }[];
        productos: { categoria: string; nombre: string; unidad: string }[];
      };
      expect(inventorySnapshot.categorias).toHaveLength(301);
      expect(inventorySnapshot.productos).toHaveLength(2001);
      expect(inventorySnapshot.categorias).toContainEqual({
        clave: 'receipt-bulk-298',
        nombre: 'Receipt category 298',
        padre: 'receipt-bulk-0'
      });
      expect(inventorySnapshot.productos).toContainEqual({
        categoria: 'receipt-bulk-0',
        nombre: 'Ticket catalog product 1999',
        unidad: 'ud'
      });
      expect(JSON.stringify(inventorySnapshot)).not.toContain('quantity');
      expect(inventorySnapshot.categorias).toContainEqual({
        clave: 'dairy',
        nombre: 'Lácteos',
        padre: null
      });
      expect(inventorySnapshot.productos).toContainEqual({
        categoria: 'dairy',
        nombre: 'Leche semidesnatada',
        unidad: 'l'
      });
      const ticketPdfPart = ticketParts.find(
        ({ type, filename }) => type === 'input_file' && filename === 'ticket.pdf'
      );
      expect(ticketPdfPart?.file_data?.startsWith('data:application/pdf;base64,')).toBe(true);
      expect(ticketParts.filter(({ type }) => type === 'input_file')).toHaveLength(2);
      expect(ticketParts.some(({ type }) => type === 'input_image')).toBe(false);
      expect(jobRow(jobId)).toMatchObject({
        kind: 'receipt',
        status: 'done',
        config_id: config.id
      });
      expect(
        db
          .prepare(
            'SELECT status, store, purchase_date, currency, total_minor FROM receipts WHERE id = ?'
          )
          .get(receiptId)
      ).toMatchObject({
        status: 'review',
        store: 'Mercado sintético',
        purchase_date: '2024-02-29',
        currency: 'EUR',
        total_minor: 850
      });
      const savedTicketLines = db
        .prepare(
          'SELECT name, quantity, price_minor FROM receipt_items WHERE receipt_id = ? ORDER BY position'
        )
        .all(receiptId) as { name: string; quantity: number; price_minor: number }[];
      expect(savedTicketLines).toEqual([
        expect.objectContaining({ name: 'Tomate', quantity: 2, price_minor: 500 }),
        expect.objectContaining({
          name: 'Pan ' + 'artesano '.repeat(300).trim(),
          quantity: 1,
          price_minor: 150
        }),
        expect.objectContaining({ name: 'Agua mineral', quantity: 1, price_minor: 100 }),
        expect.objectContaining({ name: 'AGUA mineral', quantity: 1, price_minor: 100 })
      ]);
      expect(
        db
          .prepare('SELECT unit, note FROM receipt_items WHERE receipt_id = ? AND name = ?')
          .get(receiptId, 'Pan ' + 'artesano '.repeat(300).trim())
      ).toEqual({ unit: 'unidad/'.repeat(320), note: 'Detalle '.repeat(400).trim() });
      expect(db.prepare('SELECT name FROM stores WHERE user_id = ?').get(userId)).toMatchObject({
        name: 'Mercado sintético'
      });

      const manualReceiptId = 'synthetic-manual-receipt';
      db.prepare(
        `INSERT INTO receipts
          (id, user_id, status, file_url, file_kind, store, store_manual,
           purchase_date, purchase_date_manual)
         VALUES (?, ?, 'queued', ?, 'png', 'Tienda manual', 1, NULL, 1)`
      ).run(manualReceiptId, userId, fileUrl);
      const manualAnswer = {
        lines: [],
        store: 'Tienda inventada por IA',
        purchaseDate: '2020-12-01',
        currency: 'EUR',
        totalMinor: 0,
        warnings: []
      };
      vi.mocked(fetch).mockResolvedValueOnce(
        responsesCompleted(JSON.stringify(manualAnswer), 'resp_receipt_manual')
      );
      const manualJobId = encolarTicket(db, userId, manualReceiptId);
      await waitFor(() => jobRow(manualJobId).status === 'done');
      expect(
        db.prepare('SELECT store, purchase_date FROM receipts WHERE id = ?').get(manualReceiptId)
      ).toEqual({ store: 'Tienda manual', purchase_date: null });
      expect(
        db.prepare('SELECT COUNT(*) AS n FROM stores WHERE name = ?').get('Tienda inventada por IA')
      ).toEqual({ n: 0 });
    } finally {
      stopWorker();
      process.env.DATABASE_PATH = originalDatabasePath ?? ':memory:';
      rmSync(isolatedDirectory, { recursive: true, force: true });
    }
  });

  it('recovers personal-care, cleaning and paper categories when AI returns other', async () => {
    const originalDatabasePath = process.env.DATABASE_PATH;
    const isolatedDirectory = mkdtempSync(join(tmpdir(), 'hogaria-ai-queue-ticket-category-'));
    const { encolarTicket, stopWorker } = await import('./ticket-queue.js');
    try {
      process.env.DATABASE_PATH = join(isolatedDirectory, 'database.sqlite');
      const householdId = 'receipt-category-home';
      db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
        householdId,
        'Receipt category home',
        'receipt-category-invite'
      );
      db.prepare(
        `INSERT INTO household_members (id, household_id, user_id, role, permissions)
         VALUES (?, ?, ?, 'admin', '{}')`
      ).run('receipt-category-owner', householdId, userId);
      db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(householdId, userId);
      db.prepare('UPDATE ai_configs SET household_id = ? WHERE id = ?').run(householdId, config.id);

      const { storeTicket, uploadsRoot } = await import('./uploads.js');
      const fileUrl = storeTicket(
        'synthetic-receipt-category-ticket',
        Buffer.from('%PDF-1.7 synthetic receipt category ticket'),
        'pdf',
        uploadsRoot()
      );
      const receiptId = 'synthetic-receipt-category';
      const proposedCategoryKey = 'cuidado personal';
      const answer = {
        lines: [
          {
            name: 'Gel aloe español',
            quantity: 1,
            unit: 'ud',
            category: 'other',
            createCategory: false,
            priceMinor: 235
          },
          {
            name: 'Crema hidratante',
            quantity: 1,
            unit: 'ud',
            category: 'other',
            createCategory: false,
            priceMinor: 295
          },
          {
            name: 'Dentífrico',
            quantity: 1,
            unit: 'ud',
            category: 'other',
            createCategory: false,
            priceMinor: 195
          },
          {
            name: 'Rollo multi 90m',
            quantity: 1,
            unit: 'ud',
            category: 'other',
            createCategory: false,
            priceMinor: 315
          },
          {
            name: 'Detergente lavavajillas',
            quantity: 1,
            unit: 'ud',
            category: 'other',
            createCategory: false,
            priceMinor: 140
          },
          {
            name: 'Agua mineral',
            quantity: 1,
            unit: 'ud',
            category: 'beverages',
            createCategory: true,
            priceMinor: 80
          },
          {
            name: 'Artículo sin clasificar',
            quantity: 1,
            unit: 'ud',
            category: 'categoria inexistente',
            createCategory: false,
            priceMinor: 20
          },
          ...Array.from({ length: 13 }, (_, index) => ({
            name: `Producto familia ${index}`,
            quantity: 1,
            unit: 'ud',
            category: `Familia ${index}`,
            createCategory: true,
            priceMinor: 1
          }))
        ],
        store: 'Mercado sintético',
        purchaseDate: null,
        currency: 'EUR',
        totalMinor: 1293,
        warnings: []
      };
      vi.mocked(fetch).mockResolvedValueOnce(
        responsesCompleted(JSON.stringify(answer), 'resp_receipt_category')
      );
      db.prepare(
        `INSERT INTO receipts (id, user_id, household_id, status, file_url, file_kind)
         VALUES (?, ?, ?, 'queued', ?, 'pdf')`
      ).run(receiptId, userId, householdId, fileUrl);

      const jobId = encolarTicket(db, userId, receiptId);
      await waitFor(() => jobRow(jobId).status === 'done');

      const categoryRows = db
        .prepare(
          `SELECT key, user_id, household_id FROM pantry_categories
           WHERE key = ?`
        )
        .all(proposedCategoryKey);
      expect(categoryRows).toEqual([
        { key: proposedCategoryKey, user_id: userId, household_id: householdId }
      ]);
      expect(
        db
          .prepare(
            `SELECT key, user_id, household_id FROM pantry_categories
             WHERE household_id = ? AND key = ?`
          )
          .get(householdId, 'papel y desechables')
      ).toEqual({ key: 'papel y desechables', user_id: userId, household_id: householdId });
      expect(
        db
          .prepare(
            `SELECT key, user_id, household_id FROM pantry_categories
             WHERE household_id = ? AND key = ?`
          )
          .get(householdId, 'limpieza del hogar')
      ).toEqual({ key: 'limpieza del hogar', user_id: userId, household_id: householdId });
      const receiptLines = db
        .prepare('SELECT name, category FROM receipt_items WHERE receipt_id = ? ORDER BY position')
        .all(receiptId);
      expect(receiptLines).toEqual(
        expect.arrayContaining([
          { name: 'Gel aloe español', category: proposedCategoryKey },
          { name: 'Crema hidratante', category: proposedCategoryKey },
          { name: 'Dentífrico', category: proposedCategoryKey },
          { name: 'Rollo multi 90m', category: 'papel y desechables' },
          { name: 'Detergente lavavajillas', category: 'limpieza del hogar' },
          { name: 'Agua mineral', category: 'beverages' },
          { name: 'Artículo sin clasificar', category: 'other' }
        ])
      );
      expect(receiptLines).toHaveLength(20);
      expect(
        db
          .prepare(
            `SELECT COUNT(*) AS count FROM pantry_categories
             WHERE household_id = ? AND key LIKE 'familia %'`
          )
          .get(householdId)
      ).toEqual({ count: 9 });
      expect(receiptLines.find((line: any) => line.name === 'Producto familia 12')).toMatchObject({
        category: 'other'
      });
    } finally {
      stopWorker();
      process.env.DATABASE_PATH = originalDatabasePath ?? ':memory:';
      rmSync(isolatedDirectory, { recursive: true, force: true });
    }
  });

  it('includes the fresh household inventory as JSON beside JPEG input', async () => {
    const originalDatabasePath = process.env.DATABASE_PATH;
    const isolatedDirectory = mkdtempSync(join(tmpdir(), 'hogaria-ai-queue-jpeg-inventory-'));
    const { encolarTicket, stopWorker } = await import('./ticket-queue.js');
    try {
      process.env.DATABASE_PATH = join(isolatedDirectory, 'database.sqlite');
      seedMovedInventoryProduct();
      const { storeTicket, uploadsRoot } = await import('./uploads.js');
      const fileUrl = storeTicket(
        'synthetic-jpeg-inventory-ticket',
        Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
        'jpeg',
        uploadsRoot()
      );
      const receiptId = 'synthetic-jpeg-inventory-receipt';
      const answer = {
        lines: [],
        store: null,
        purchaseDate: null,
        currency: 'EUR',
        totalMinor: null,
        warnings: []
      };
      vi.mocked(fetch).mockResolvedValueOnce(
        responsesCompleted(JSON.stringify(answer), 'resp_receipt_jpeg')
      );
      db.prepare(
        `INSERT INTO receipts (id, user_id, status, file_url, file_kind)
         VALUES (?, ?, 'queued', ?, 'jpeg')`
      ).run(receiptId, userId, fileUrl);

      const jobId = encolarTicket(db, userId, receiptId);
      await waitFor(() => jobRow(jobId).status === 'done');
      const request = JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body));
      expect(request).toMatchObject({ background: true, store: true });
      expect(request.text.format).toEqual({
        type: 'json_schema',
        name: RECEIPT_RESPONSE_FORMAT.json_schema.name,
        strict: true,
        schema: RECEIPT_RESPONSE_FORMAT.json_schema.schema
      });
      const userMessage = request.input.find(({ role }: { role: string }) => role === 'user');
      const parts = userMessage.content as Array<{
        type?: string;
        text?: string;
        filename?: string;
        file_data?: string;
        image_url?: string;
      }>;
      const textParts = parts.filter(({ type }) => type === 'input_text');
      expect(textParts).toHaveLength(1);
      expect(textParts[0]?.text).toContain('inventario.json');
      expect(textParts[0]?.text).toContain('adjunto');
      const inventoryFilePart = parts.find(
        ({ type, filename }) => type === 'input_file' && filename === 'inventario.json'
      );
      expect(inventoryFilePart?.file_data?.startsWith('data:application/json;base64,')).toBe(true);
      const inventoryBase64 = inventoryFilePart?.file_data?.replace(
        'data:application/json;base64,',
        ''
      );
      expect(inventoryBase64).toBeTruthy();
      const inventory = JSON.parse(Buffer.from(inventoryBase64!, 'base64').toString('utf8')) as {
        productos: { categoria: string; nombre: string; unidad: string }[];
      };
      expect(inventory.productos).toContainEqual({
        categoria: 'dairy',
        nombre: 'Leche semidesnatada',
        unidad: 'l'
      });
      expect(parts.filter(({ type }) => type === 'input_file')).toHaveLength(1);
      expect(
        parts
          .find(({ type }) => type === 'input_image')
          ?.image_url?.startsWith('data:image/jpeg;base64,')
      ).toBe(true);
    } finally {
      stopWorker();
      process.env.DATABASE_PATH = originalDatabasePath ?? ':memory:';
      rmSync(isolatedDirectory, { recursive: true, force: true });
    }
  });

  it('preserves metadata edited during analysis while filling untouched metadata from the provider', async () => {
    const originalDatabasePath = process.env.DATABASE_PATH;
    const isolatedDirectory = mkdtempSync(join(tmpdir(), 'hogaria-ai-queue-active-metadata-'));
    const providerStarted = deferred();
    const releaseProvider = deferred();
    const { encolarTicket, stopWorker } = await import('./ticket-queue.js');
    try {
      process.env.DATABASE_PATH = join(isolatedDirectory, 'database.sqlite');
      const { parseImageDataUrl, storeImage, uploadsRoot } = await import('./uploads.js');
      const image = parseImageDataUrl('data:image/png;base64,iVBORw0KGgo=');
      expect(image).not.toBeNull();
      const fileUrl = storeImage('receipts', 'synthetic-active-metadata', image!, uploadsRoot());
      const receiptId = 'synthetic-active-metadata';
      const finalAnswer = {
        lines: [],
        store: 'Tienda detectada por IA',
        purchaseDate: '2024-02-29',
        currency: 'EUR',
        totalMinor: 0,
        warnings: []
      };
      // The first background POST fails so the queue really retries the request.
      vi.mocked(fetch).mockRejectedValueOnce(new Error('synthetic transient request failure'));
      vi.mocked(fetch).mockImplementationOnce(async () => {
        providerStarted.resolve();
        return responsesInProgress('resp_active_metadata');
      });
      vi.mocked(fetch).mockImplementationOnce(async () => {
        await releaseProvider.promise;
        return responsesCompleted(JSON.stringify(finalAnswer), 'resp_active_metadata');
      });
      db.prepare(
        `INSERT INTO receipts (id, user_id, status, file_url, file_kind)
         VALUES (?, ?, 'queued', ?, 'png')`
      ).run(receiptId, userId, fileUrl);

      const jobId = encolarTicket(db, userId, receiptId);
      await providerStarted.promise;
      expect(jobRow(jobId)).toMatchObject({ status: 'running', attempts: 2 });
      const { aiJobLeaseSeconds } = await import('./ai-timeout.js');
      const receiptLease = db
        .prepare(
          'SELECT ROUND((julianday(lease_until) - julianday(started_at)) * 86400) AS seconds FROM ai_jobs WHERE id = ?'
        )
        .get(jobId) as { seconds: number };
      expect(receiptLease.seconds).toBe(aiJobLeaseSeconds(config.timeout, 'receipt'));
      expect(db.prepare('SELECT status FROM receipts WHERE id = ?').get(receiptId)).toEqual({
        status: 'analyzing'
      });

      // Equivalent to the authorized metadata PATCH while the background response is still pending.
      db.prepare('UPDATE receipts SET store = ?, store_manual = 1 WHERE id = ?').run(
        'Tienda corregida durante análisis',
        receiptId
      );
      releaseProvider.resolve();
      await waitFor(() => jobRow(jobId).status === 'done');

      const requestBodies = vi
        .mocked(fetch)
        .mock.calls.filter(([, init]) => Boolean(init?.body))
        .map(([, init]) => JSON.parse(String(init?.body)));
      expect(requestBodies).toHaveLength(2);
      expect(requestBodies.map(({ background, store }) => ({ background, store }))).toEqual([
        { background: true, store: true },
        { background: true, store: true }
      ]);
      expect(requestBodies.map(({ text }) => text.format)).toEqual([
        {
          type: 'json_schema',
          name: RECEIPT_RESPONSE_FORMAT.json_schema.name,
          strict: true,
          schema: RECEIPT_RESPONSE_FORMAT.json_schema.schema
        },
        {
          type: 'json_schema',
          name: RECEIPT_RESPONSE_FORMAT.json_schema.name,
          strict: true,
          schema: RECEIPT_RESPONSE_FORMAT.json_schema.schema
        }
      ]);

      expect(
        db.prepare('SELECT status, store, purchase_date FROM receipts WHERE id = ?').get(receiptId)
      ).toEqual({
        status: 'review',
        store: 'Tienda corregida durante análisis',
        purchase_date: '2024-02-29'
      });
      expect(db.prepare('SELECT name FROM stores WHERE user_id = ?').get(userId)).toEqual({
        name: 'Tienda corregida durante análisis'
      });
      expect(
        db.prepare('SELECT COUNT(*) AS n FROM stores WHERE name = ?').get('Tienda detectada por IA')
      ).toEqual({ n: 0 });
    } finally {
      releaseProvider.resolve();
      stopWorker();
      process.env.DATABASE_PATH = originalDatabasePath ?? ':memory:';
      rmSync(isolatedDirectory, { recursive: true, force: true });
    }
  });

  it('runs a failed connection check once and requires a new test action to retry', async () => {
    const {
      dispatchPingDeConexion,
      queueForConfig,
      reintentarTrabajo,
      cerrarVentanasReintentoConfiguracion
    } = await import('./ticket-queue.js');
    const fakeFetch = vi.mocked(fetch);
    fakeFetch.mockResolvedValue(new Response('synthetic unavailable', { status: 503 }));

    const result = dispatchPingDeConexion(
      { base_url: config.base_url, api_key: config.api_key, model: config.model },
      { db, userId, config, configId: config.id }
    );
    await waitFor(
      () =>
        jobRow(
          String(
            (
              db.prepare('SELECT id FROM ai_jobs WHERE kind = ?').get('connection_test') as {
                id: string;
              }
            ).id
          )
        ).status === 'failed'
    );

    const failedId = String(
      (db.prepare('SELECT id FROM ai_jobs WHERE kind = ?').get('connection_test') as { id: string })
        .id
    );
    cerrarVentanasReintentoConfiguracion(db, userId, config.id);
    await expect(result).resolves.toMatchObject({ ok: false });
    expect(fakeFetch).toHaveBeenCalledTimes(1);
    expect(jobRow(failedId)).toMatchObject({
      status: 'failed',
      attempts: 1,
      max_attempts: 1
    });
    expect(
      queueForConfig(db, userId, config.id).find((job) => job.id === failedId)?.retryable
    ).toBe(false);
    expect(reintentarTrabajo(db, userId, config.id, failedId)).toBe('input-expired');
  });

  it('settles a failed connection check with its last verdict when its manager closes', async () => {
    const { dispatchPingDeConexion, cerrarVentanasReintentoConfiguracion } =
      await import('./ticket-queue.js');
    const noRetryConfig = { ...config, retry_attempts: 0 };
    vi.mocked(fetch).mockResolvedValue(new Response('synthetic unavailable', { status: 503 }));
    const result = dispatchPingDeConexion(
      {
        base_url: noRetryConfig.base_url,
        api_key: noRetryConfig.api_key,
        model: noRetryConfig.model
      },
      { db, userId, config: noRetryConfig, configId: noRetryConfig.id }
    );
    await waitFor(() => {
      const row = db.prepare('SELECT status FROM ai_jobs WHERE kind = ?').get('connection_test') as
        { status: string } | undefined;
      return row?.status === 'failed';
    });

    cerrarVentanasReintentoConfiguracion(db, userId, config.id, 'CONFIG_DISABLED');
    await expect(result).resolves.toMatchObject({ ok: false, error: expect.any(String) });
  });

  it('cancels only the jobs belonging to the deactivated provider', async () => {
    const { submitAiTask, cancelarColaDeConfiguracion, stopWorker } =
      await import('./ticket-queue.js');
    const started = deferred();
    const running = submitAiTask({
      db,
      userId,
      config,
      kind: 'test.deactivate.running',
      run: async (_fixed, signal) => {
        started.resolve();
        await new Promise<never>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
        });
      }
    });
    const queued = submitAiTask({
      db,
      userId,
      config,
      kind: 'test.deactivate.queued',
      run: async () => 'not run'
    });
    await started.promise;

    expect(cancelarColaDeConfiguracion(db, userId, config.id)).toEqual({
      cancelados: 1,
      detenidos: 1
    });
    stopWorker();
    await expect(running.result).rejects.toThrow();
    await expect(queued.result).rejects.toThrow();
    expect(jobRow(running.id).status).toBe('stopped');
    expect(jobRow(queued.id).status).toBe('stopped');
  });

  it('cancels an already-aborted request before its provider closure can run', async () => {
    const { submitAiTask } = await import('./ticket-queue.js');
    const controller = new AbortController();
    controller.abort();
    const run = vi.fn(async (_fixed: AiConfig | null, _signal: AbortSignal) => 'should not run');

    const job = submitAiTask({
      db,
      userId,
      config,
      kind: 'test.pre-abort',
      run,
      externalSignal: controller.signal
    });

    await expect(job.result).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
    expect(jobRow(job.id)).toMatchObject({ status: 'stopped', error_code: 'CANCELLED' });
  });

  it('keeps legacy receipt retries and individual stop backed by the shared job state', async () => {
    const { pararTrabajo, reencolar, stopWorker, submitAiTask } = await import('./ticket-queue.js');
    db.prepare(
      `INSERT INTO receipts (id, user_id, status, file_url, file_kind, error_code, ai_output_language)
       VALUES ('legacy-retry', ?, 'failed', '/uploads/legacy.png', 'png', 'PROVIDER', 'en')`
    ).run(userId);
    db.prepare(
      `INSERT INTO ai_jobs
        (id, user_id, config_id, kind, receipt_id, status, attempts, max_attempts, error_code,
         provider_response_id, provider_transport, provider_http_status, elapsed_ms, diagnostic_stage)
       VALUES ('legacy-retry-job', ?, ?, 'receipt', 'legacy-retry', 'failed', 2, 2, 'PROVIDER',
         'resp_old_attempt', 'responses_background', 429, 1234, 'failed')`
    ).run(userId, config.id);

    expect(reencolar('legacy-retry-job')).toBe(true);
    expect(
      db.prepare('SELECT ai_output_language FROM receipts WHERE id = ?').get('legacy-retry')
    ).toEqual({ ai_output_language: 'en' });
    stopWorker();
    expect(jobRow('legacy-retry-job')).toMatchObject({
      status: 'queued',
      attempts: 0,
      max_attempts: 2,
      provider_response_id: null,
      provider_transport: null,
      provider_http_status: null,
      elapsed_ms: null,
      diagnostic_stage: null
    });
    expect(
      db.prepare('SELECT status, error_code FROM receipts WHERE id = ?').get('legacy-retry')
    ).toMatchObject({ status: 'queued', error_code: null });
    expect(pararTrabajo('legacy-retry-job')).toBe(true);
    expect(pararTrabajo('missing-job')).toBe(false);
    expect(jobRow('legacy-retry-job')).toMatchObject({
      status: 'stopped',
      error_code: 'CANCELLED'
    });

    const started = deferred();
    const volatile = submitAiTask({
      db,
      userId,
      config: null,
      configId: null,
      kind: 'test.legacy-stop',
      run: async (_fixed, signal) => {
        started.resolve();
        await new Promise<never>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
        });
      }
    });
    await started.promise;
    expect(pararTrabajo(volatile.id)).toBe(true);
    stopWorker();
    await expect(volatile.result).rejects.toThrow();
    expect(jobRow(volatile.id)).toMatchObject({ status: 'stopped', error_code: 'CANCELLED' });
  });

  it('stops and counts running/queued jobs across provider-bound and volatile queues', async () => {
    const { submitAiTask, pararTodo } = await import('./ticket-queue.js');
    const started = deferred();
    const volatile = submitAiTask({
      db,
      userId,
      config: null,
      configId: null,
      kind: 'test.stop-all.running',
      run: async (_fixed, signal) => {
        started.resolve();
        await new Promise<never>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
        });
      }
    });
    await started.promise;
    db.prepare(
      `INSERT INTO ai_jobs (id, user_id, config_id, kind, status, max_attempts)
       VALUES ('volatile-queued', ?, NULL, 'recipe', 'queued', 1),
         ('provider-running', ?, 'config-a', 'recipe', 'running', 1),
         ('provider-queued', ?, 'config-a', 'recipe', 'queued', 1)`
    ).run(userId, userId, userId);

    expect(pararTodo(userId)).toEqual({ cancelados: 2, detenidos: 2 });
    await expect(volatile.result).rejects.toThrow();
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM ai_jobs WHERE status = 'stopped'").get()
    ).toMatchObject({ n: 4 });
    expect(pararTodo(userId)).toEqual({ cancelados: 0, detenidos: 0 });
  });

  describe('retries against a provider that remembers its answers', () => {
    type Answer = 'failed' | 'completed' | 'connection-lost';
    const keys: string[] = [];

    /** Answers again the same thing to a repeated key, as real providers do. */
    function rememberingProvider(answers: Answer[]): void {
      const remembered = new Map<string, Record<string, unknown>>();
      keys.length = 0;
      vi.mocked(fetch).mockImplementation(async (_url, init) => {
        const key = (init!.headers as Record<string, string>)['Idempotency-Key'];
        keys.push(key);
        if (!remembered.has(key)) {
          const answer = answers.shift();
          if (answer === 'connection-lost') throw new TypeError('fetch failed');
          remembered.set(key, {
            id: `resp_answer_${remembered.size + 1}`,
            status: answer,
            ...(answer === 'failed'
              ? { error: { code: 'server_error', message: 'private provider text' }, output: [] }
              : { output: [{ type: 'message', content: [{ type: 'output_text', text: '{}' }] }] })
          });
        }
        return new Response(JSON.stringify(remembered.get(key)), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      });
    }

    async function ask() {
      const { dispatchAI } = await import('./ticket-queue.js');
      return dispatchAI(
        userId,
        [{ role: 'user', content: 'synthetic request' }],
        db,
        RECIPE_RESPONSE_FORMAT,
        'recipe'
      );
    }

    it('asks for a new answer after the provider has failed', async () => {
      rememberingProvider(['failed', 'completed']);
      await expect(ask()).resolves.toBe('{}');
      expect(new Set(keys).size).toBe(2);
    });

    it('hands the failure over at once and asks for a new answer when the person tries again', async () => {
      rememberingProvider(['failed', 'failed', 'completed']);
      await expect(ask()).rejects.toMatchObject({ code: 'PROVIDER' });
      const job = () =>
        db.prepare("SELECT * FROM ai_jobs WHERE kind = 'recipe'").get() as Record<string, unknown>;
      expect(job()).toMatchObject({ status: 'failed' });
      expect(job().provider_error_code).toBe('server_error');
      expect(JSON.stringify(job())).not.toContain('private provider text');

      await expect(ask()).resolves.toBe('{}');
      expect(new Set(keys).size).toBe(3);
    });

    it('uses another request id once an accepted request has timed out', async () => {
      const { persistAiProviderDiagnostic, providerRequestId, submitAiTask } =
        await import('./ticket-queue.js');
      const ids: string[] = [];
      const job = submitAiTask({
        db,
        userId,
        config,
        kind: 'test.timeout',
        run: async (_config, _signal, jobId, claimGeneration) => {
          ids.push(providerRequestId(db, jobId));
          if (ids.length > 1) return 'recovered';
          persistAiProviderDiagnostic(
            db,
            jobId,
            {
              providerResponseId: 'resp_timed_out',
              providerTransport: 'responses_background',
              providerHttpStatus: 200,
              elapsedMs: 120_000,
              diagnosticStage: 'timed_out'
            },
            claimGeneration
          );
          throw Object.assign(new Error('timed out'), { code: 'TIMEOUT' });
        }
      });
      await expect(job.result).resolves.toBe('recovered');
      expect(ids).toEqual([job.id, `${job.id}-1`]);
    });

    it('repeats the same request when the connection was lost before any answer', async () => {
      rememberingProvider(['connection-lost', 'completed']);
      await expect(ask()).resolves.toBe('{}');
      expect(keys).toHaveLength(2);
      expect(new Set(keys).size).toBe(1);
    });
  });

  it('applies retryAttempts as retries after the first attempt and supports a new manual retry cycle', async () => {
    const { submitAiTask, reintentarTrabajo } = await import('./ticket-queue.js');
    let calls = 0;
    const job = submitAiTask({
      db,
      userId,
      config,
      kind: 'product_image_search',
      run: async () => {
        calls += 1;
        if (calls <= 2) throw Object.assign(new Error('provider error'), { code: 'PROVIDER' });
        return 'recovered';
      }
    });
    await waitFor(() => jobRow(job.id).status === 'failed');
    expect(calls).toBe(2);
    expect(jobRow(job.id)).toMatchObject({ status: 'failed', attempts: 2, max_attempts: 2 });
    const { queueForConfig } = await import('./ticket-queue.js');
    expect(
      queueForConfig(db, userId, 'config-a').find((entry) => entry.id === job.id)?.retryable
    ).toBe(true);

    await reintentarTrabajo(db, userId, 'config-a', job.id);
    // The retry keeps the original in-memory operation and starts a fresh attempt budget.
    await expect(job.result).resolves.toBe('recovered');
    expect(calls).toBe(3);
    expect(jobRow(job.id).attempts).toBe(1);
  });

  it('settles a connection test when worker preflight throws before the provider call', async () => {
    const { submitAiTask } = await import('./ticket-queue.js');
    const run = vi.fn(async () => 'unexpected provider result');
    db.prepare("UPDATE ai_configs SET test_status = 'testing' WHERE id = ?").run(config.id);
    const job = submitAiTask({
      db,
      userId,
      config,
      kind: 'connection_test',
      run
    });
    const resultPromise = job.result.then(
      () => ({ kind: 'resolved' as const }),
      (error) => ({ kind: 'rejected' as const, error })
    );
    const originalPrepare = db.prepare.bind(db);
    let injected = false;
    const prepare = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (!injected && sql.includes('SELECT kind, config_id, household_id, receipt_id')) {
        injected = true;
        throw new Error('synthetic preflight failure');
      }
      return originalPrepare(sql);
    });

    try {
      await waitFor(() => jobRow(job.id).status === 'failed', 500);
      const result = await resultPromise;
      expect(result).toMatchObject({
        kind: 'rejected',
        error: { code: 'PROVIDER', detail: 'WORKER_EXCEPTION' }
      });

      expect(injected).toBe(true);
      expect(run).not.toHaveBeenCalled();
      expect(jobRow(job.id)).toMatchObject({
        status: 'failed',
        error_code: 'WORKER_EXCEPTION',
        error_detail: null,
        lease_until: null,
        diagnostic_stage: 'failed'
      });
      const trace = JSON.parse(String(jobRow(job.id).worker_trace_json)) as Array<{
        stage: string;
      }>;
      expect(trace.map((event) => event.stage)).toEqual([
        'worker_claimed',
        'worker_started',
        'worker_exception'
      ]);
      expect(trace.some((event) => event.stage.startsWith('provider_'))).toBe(false);
      expect(db.prepare('SELECT test_status FROM ai_configs WHERE id = ?').get(config.id)).toEqual({
        test_status: 'failed'
      });
    } finally {
      prepare.mockRestore();
    }
  });

  it('starts the runtime when SQLite returns a legacy decimal-text claim generation', async () => {
    const { submitAiTask, pararTrabajo } = await import('./ticket-queue.js');
    const run = vi.fn(async () => 'runtime reached');
    const job = submitAiTask({
      db,
      userId,
      config,
      kind: 'connection_test',
      run
    });
    // This in-memory DB isolates the queue test. Simulate SQLite TEXT affinity from a legacy
    // schema: the metadata SELECT returns "1.0", although the worker claim is generation 1.
    const legacyGenerationSelects = new Set([
      'SELECT kind, config_id, household_id, receipt_id, status, claim_generation FROM ai_jobs WHERE id = ?',
      'SELECT attempts, max_attempts, status, claim_generation FROM ai_jobs WHERE id = ?',
      'SELECT status, claim_generation FROM ai_jobs WHERE id = ?'
    ]);
    const originalPrepare = db.prepare.bind(db);
    let injected = false;
    const prepare = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (legacyGenerationSelects.has(sql)) {
        injected = true;
        return {
          get: (...parameters: unknown[]) => {
            const row = originalPrepare(sql).get(...parameters) as
              Record<string, unknown> | undefined;
            return row ? { ...row, claim_generation: '1.0' } : undefined;
          }
        } as ReturnType<Sql['prepare']>;
      }
      return originalPrepare(sql);
    });
    // Ensure a failed assertion can still settle the background job; no provider is called.
    const result = job.result.catch((error) => error);

    try {
      await waitFor(() => injected, 500);
      await waitFor(() => run.mock.calls.length === 1, 500);
      await expect(result).resolves.toBe('runtime reached');
      expect(jobRow(job.id).status).toBe('done');
    } finally {
      prepare.mockRestore();
      if (jobRow(job.id)?.status === 'running') {
        pararTrabajo(job.id);
        await result;
      }
    }
  });

  it.each([null, '1.5'])(
    'does not start or retain a runtime for an invalid active claim generation (%s)',
    async (invalidGeneration) => {
      const { submitAiTask, pararTrabajo } = await import('./ticket-queue.js');
      const run = vi.fn(async () => 'must not run');
      const job = submitAiTask({
        db,
        userId,
        config,
        kind: 'connection_test',
        run
      });
      const metadataSelect =
        'SELECT kind, config_id, household_id, receipt_id, status, claim_generation FROM ai_jobs WHERE id = ?';
      const originalPrepare = db.prepare.bind(db);
      let injected = false;
      const prepare = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
        if (!injected && sql === metadataSelect) {
          injected = true;
          return {
            get: (...parameters: unknown[]) => {
              const row = originalPrepare(sql).get(...parameters) as
                Record<string, unknown> | undefined;
              return row ? { ...row, claim_generation: invalidGeneration } : undefined;
            }
          } as ReturnType<Sql['prepare']>;
        }
        return originalPrepare(sql);
      });
      const result = job.result.catch((error) => error);

      try {
        await waitFor(() => injected, 500);
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(run).not.toHaveBeenCalled();
        const trace = JSON.parse(String(jobRow(job.id).worker_trace_json)) as Array<{
          stage: string;
        }>;
        expect(trace.map((event) => event.stage)).not.toContain('runtime_started');
        expect(jobRow(job.id).status).toBe('running');
        expect(pararTrabajo(job.id)).toBe(true);
        await result;
        expect(jobRow(job.id).status).toBe('stopped');
      } finally {
        prepare.mockRestore();
        if (jobRow(job.id)?.status === 'running') {
          pararTrabajo(job.id);
          await result;
        }
      }
    }
  );

  it('treats a null legacy queued claim generation as the initial generation', async () => {
    const { submitAiTask, pararTrabajo } = await import('./ticket-queue.js');
    const run = vi.fn(async () => 'runtime reached');
    const job = submitAiTask({
      db,
      userId,
      config,
      kind: 'connection_test',
      run
    });
    const claimSelect =
      "SELECT id, config_id, user_id, household_id, kind, claim_generation FROM ai_jobs WHERE id = ? AND status = 'queued'";
    const originalPrepare = db.prepare.bind(db);
    let injected = false;
    const prepare = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (sql === claimSelect) {
        injected = true;
        return {
          get: (...parameters: unknown[]) => {
            const row = originalPrepare(sql).get(...parameters) as
              Record<string, unknown> | undefined;
            return row ? { ...row, claim_generation: null } : undefined;
          }
        } as ReturnType<Sql['prepare']>;
      }
      return originalPrepare(sql);
    });
    const result = job.result.catch((error) => error);

    try {
      await waitFor(() => injected, 500);
      await waitFor(() => run.mock.calls.length === 1, 500);
      await expect(result).resolves.toBe('runtime reached');
      expect(jobRow(job.id).status).toBe('done');
    } finally {
      prepare.mockRestore();
      if (['queued', 'running'].includes(String(jobRow(job.id)?.status))) {
        pararTrabajo(job.id);
        await result;
      }
    }
  });

  it('does not let a stale worker failure overwrite a newer connection test', async () => {
    const { submitAiTask, ensureWorker } = await import('./ticket-queue.js');
    ensureWorker();
    db.prepare('UPDATE ai_configs SET concurrency = 2, test_status = ? WHERE id = ?').run(
      'testing',
      config.id
    );
    const newerStarted = deferred<void>();
    const newerResult = deferred<string>();
    const older = submitAiTask({
      db,
      userId,
      config,
      kind: 'connection_test',
      run: async () => 'unused'
    });
    const newer = submitAiTask({
      db,
      userId,
      config,
      kind: 'connection_test',
      run: async () => {
        newerStarted.resolve();
        return newerResult.promise;
      }
    });
    const olderResult = older.result.catch(() => undefined);
    const originalPrepare = db.prepare.bind(db);
    let injected = false;
    const prepare = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (!injected && sql.includes('SELECT kind, config_id, household_id, receipt_id')) {
        injected = true;
        throw new Error('synthetic stale connection worker failure');
      }
      return originalPrepare(sql);
    });

    try {
      await newerStarted.promise;
      await olderResult;
      expect(injected).toBe(true);
      expect(jobRow(older.id).status).toBe('failed');
      expect(jobRow(newer.id).status).toBe('running');
      expect(db.prepare('SELECT test_status FROM ai_configs WHERE id = ?').get(config.id)).toEqual({
        test_status: 'testing'
      });
    } finally {
      prepare.mockRestore();
      newerResult.resolve('done');
      await newer.result;
    }
  });

  it('ignores provider diagnostics from an older claim generation', async () => {
    const { persistAiProviderDiagnostic } = await import('./ticket-queue.js');
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    db.prepare(
      `INSERT INTO ai_jobs (id, user_id, config_id, kind, status, max_attempts, claim_generation)
       VALUES ('generation-diagnostic-job', ?, ?, 'connection_test', 'running', 1, 4)`
    ).run(userId, config.id);

    const staleDiagnostic = {
      providerResponseId: 'resp_stale',
      providerTransport: 'responses_background' as const,
      providerHttpStatus: 400,
      elapsedMs: 12,
      providerErrorType: 'invalid_request_error' as const,
      providerErrorCode: 'invalid_value' as const,
      providerErrorParam: 'input' as const,
      diagnosticStage: 'failed' as const
    };
    persistAiProviderDiagnostic(db, 'generation-diagnostic-job', staleDiagnostic, 3);
    expect(warning).toHaveBeenCalledWith(
      '[AI queue] Provider diagnostic ignored for stale job claim',
      expect.objectContaining({
        jobId: 'generation-diagnostic-job',
        claimGeneration: 3,
        stage: 'failed',
        reason: 'STALE_CLAIM'
      })
    );
    expect(jobRow('generation-diagnostic-job')).toMatchObject({
      claim_generation: 4,
      provider_response_id: null,
      provider_http_status: null,
      diagnostic_stage: null
    });

    persistAiProviderDiagnostic(db, 'generation-diagnostic-job', staleDiagnostic, 4);
    expect(jobRow('generation-diagnostic-job')).toMatchObject({
      provider_response_id: 'resp_stale',
      provider_http_status: 400,
      diagnostic_stage: 'failed'
    });
    warning.mockRestore();
  });

  it('logs a safe signal when provider diagnostics cannot be persisted', async () => {
    const { persistAiProviderDiagnostic } = await import('./ticket-queue.js');
    const privateDbError = 'synthetic private sqlite error';
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const prepare = vi.spyOn(db, 'prepare').mockImplementationOnce(() => {
      throw new Error(privateDbError);
    });

    try {
      expect(() =>
        persistAiProviderDiagnostic(
          db,
          'diagnostic-write-failure-job',
          {
            providerResponseId: 'resp_write_failure',
            providerTransport: 'responses_background',
            providerHttpStatus: 400,
            elapsedMs: 10,
            providerErrorType: 'invalid_request_error',
            providerErrorCode: 'unsupported_parameter',
            providerErrorParam: 'input',
            diagnosticStage: 'failed'
          },
          3
        )
      ).not.toThrow();
      expect(error).toHaveBeenCalledWith('[AI queue] Could not persist provider diagnostic', {
        jobId: 'diagnostic-write-failure-job',
        claimGeneration: 3,
        stage: 'failed',
        reason: 'DIAGNOSTIC_WRITE_FAILED'
      });
      expect(JSON.stringify(error.mock.calls)).not.toContain(privateDbError);
    } finally {
      prepare.mockRestore();
      error.mockRestore();
    }
  });

  it('bounds the per-job trace and stores only sanitized provider fields', async () => {
    const { persistAiProviderDiagnostic, queueForConfig } = await import('./ticket-queue.js');
    db.prepare(
      `INSERT INTO ai_jobs
        (id, user_id, config_id, kind, status, attempts, max_attempts, claim_generation, worker_trace_json)
       VALUES ('bounded-trace-job', ?, ?, 'connection_test', 'running', 1, 1, 2, ?)`
    ).run(
      userId,
      config.id,
      JSON.stringify(
        ['worker_claimed', 'worker_started', 'runtime_started', 'provider_submitting'].map(
          (stage) => ({
            at: '2026-11-03T08:00:00.000Z',
            attempt: 1,
            claimGeneration: 2,
            stage
          })
        )
      )
    );
    const diagnostic = {
      providerResponseId: 'resp_trace_safe',
      providerTransport: 'responses_background' as const,
      providerHttpStatus: 200,
      elapsedMs: 10,
      providerErrorType: 'invalid_request_error' as const,
      providerErrorCode: 'unsupported_parameter' as const,
      providerErrorParam: 'background' as const,
      diagnosticStage: 'polling' as const
    };

    for (let index = 0; index < 40; index += 1) {
      persistAiProviderDiagnostic(
        db,
        'bounded-trace-job',
        {
          ...diagnostic,
          diagnosticStage: index % 2 === 0 ? 'polling' : 'queued',
          elapsedMs: index
        },
        2
      );
    }

    const trace = JSON.parse(String(jobRow('bounded-trace-job').worker_trace_json)) as Array<
      Record<string, unknown>
    >;
    expect(trace).toHaveLength(32);
    expect(trace.slice(0, 4).map((event) => event.stage)).toEqual([
      'worker_claimed',
      'worker_started',
      'runtime_started',
      'provider_submitting'
    ]);
    expect(trace[4]).toMatchObject({
      claimGeneration: 2,
      attempt: 1,
      stage: 'provider_polling',
      code: 'unsupported_parameter',
      httpStatus: 200,
      responseId: 'resp_trace_safe',
      elapsedMs: 12
    });
    expect(trace.at(-1)).toMatchObject({ elapsedMs: 39 });
    expect(JSON.stringify(trace)).not.toContain('synthetic-key');
    const queueJob = queueForConfig(db, userId, config.id).find(
      (job) => job.id === 'bounded-trace-job'
    );
    expect(queueJob?.diagnosticTrace).toHaveLength(32);

    db.prepare('UPDATE ai_jobs SET worker_trace_json = ? WHERE id = ?').run(
      JSON.stringify(
        ['worker_claimed', 'worker_started', 'runtime_started', 'provider_submitting'].map(
          (stage) => ({
            at: '2026-11-03T08:00:00.000Z',
            attempt: 1,
            claimGeneration: 2,
            stage
          })
        )
      ),
      'bounded-trace-job'
    );
    for (let index = 0; index < 40; index += 1) {
      persistAiProviderDiagnostic(db, 'bounded-trace-job', diagnostic, 2);
    }
    const coalescedTrace = JSON.parse(
      String(jobRow('bounded-trace-job').worker_trace_json)
    ) as Array<Record<string, unknown>>;
    expect(coalescedTrace.map((event) => event.stage)).toEqual([
      'worker_claimed',
      'worker_started',
      'runtime_started',
      'provider_submitting',
      'provider_polling'
    ]);

    db.prepare('UPDATE ai_jobs SET claim_generation = 3, attempts = 2 WHERE id = ?').run(
      'bounded-trace-job'
    );
    persistAiProviderDiagnostic(
      db,
      'bounded-trace-job',
      {
        ...diagnostic,
        providerResponseId: null,
        providerHttpStatus: null,
        diagnosticStage: 'submitting',
        elapsedMs: 0
      },
      3
    );
    const retriedTrace = JSON.parse(
      String(jobRow('bounded-trace-job').worker_trace_json)
    ) as Array<{
      claimGeneration: number;
      attempt: number;
      stage: string;
    }>;
    const retryIndex = retriedTrace.findIndex((event) => event.claimGeneration === 3);
    expect(retryIndex).toBeGreaterThan(0);
    expect(retriedTrace.slice(retryIndex).every((event) => event.claimGeneration === 3)).toBe(true);
    expect(retriedTrace.at(-1)).toMatchObject({
      claimGeneration: 3,
      attempt: 2,
      stage: 'provider_submitting'
    });
  });

  it('marks a receipt failed when worker preflight throws before loading its file', async () => {
    const { encolarTicket } = await import('./ticket-queue.js');
    const receiptId = 'worker-preflight-receipt';
    db.prepare(
      `INSERT INTO receipts (id, user_id, status, file_url, file_kind)
       VALUES (?, ?, 'queued', '/synthetic/missing.png', 'png')`
    ).run(receiptId, userId);
    const jobId = encolarTicket(db, userId, receiptId);
    const originalPrepare = db.prepare.bind(db);
    let injected = false;
    const prepare = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (!injected && sql.includes('SELECT r.* FROM receipts r JOIN ai_jobs')) {
        injected = true;
        throw new Error('synthetic receipt preflight failure');
      }
      return originalPrepare(sql);
    });

    try {
      await waitFor(() => jobRow(jobId).status === 'failed');

      expect(injected).toBe(true);
      expect(jobRow(jobId)).toMatchObject({
        status: 'failed',
        error_code: 'WORKER_EXCEPTION',
        error_detail: null,
        lease_until: null
      });
      expect(
        db
          .prepare('SELECT status, error_code, error_detail FROM receipts WHERE id = ?')
          .get(receiptId)
      ).toEqual({
        status: 'failed',
        error_code: 'WORKER_EXCEPTION',
        error_detail: null
      });
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      prepare.mockRestore();
    }
  });

  it('fails expired leases without touching a live lease or retrying the provider', async () => {
    const { submitAiTask, cancelarTrabajo } = await import('./ticket-queue.js');
    db.prepare('UPDATE ai_configs SET concurrency = 2, test_status = ? WHERE id = ?').run(
      'testing',
      config.id
    );
    const interval = vi.spyOn(globalThis, 'setInterval');
    const staleStarted = deferred<AbortSignal>();
    const activeStarted = deferred<AbortSignal>();
    const runUntilAbort = (started: ReturnType<typeof deferred<AbortSignal>>) =>
      vi.fn(async (_fixedConfig: AiConfig | null, signal: AbortSignal) => {
        started.resolve(signal);
        await new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      });
    const staleRun = runUntilAbort(staleStarted);
    const activeRun = runUntilAbort(activeStarted);
    const staleJob = submitAiTask({
      db,
      userId,
      config,
      kind: 'connection_test',
      run: staleRun
    });
    const activeJob = submitAiTask({
      db,
      userId,
      config,
      kind: 'test.live-lease',
      run: activeRun
    });
    const staleOutcome = staleJob.result.then(
      () => 'resolved',
      () => 'rejected'
    );
    const activeOutcome = activeJob.result.then(
      () => 'resolved',
      () => 'rejected'
    );

    try {
      await waitFor(
        () => jobRow(staleJob.id).status === 'running' && jobRow(activeJob.id).status === 'running'
      );
      const staleSignal = await staleStarted.promise;
      const activeSignal = await activeStarted.promise;
      const reconcile = interval.mock.calls.find(([, delay]) => delay === 30_000)?.[0];
      expect(reconcile).toBeTypeOf('function');

      db.prepare("UPDATE ai_jobs SET lease_until = datetime('now', '-1 second') WHERE id = ?").run(
        staleJob.id
      );
      db.prepare("UPDATE ai_jobs SET lease_until = datetime('now', '+1 hour') WHERE id = ?").run(
        activeJob.id
      );
      db.prepare(
        `INSERT INTO receipts (id, user_id, status, file_url, file_kind)
         VALUES ('expired-lease-receipt', ?, 'analyzing', '/synthetic/expired.png', 'png')`
      ).run(userId);
      db.prepare(
        `INSERT INTO ai_jobs
          (id, user_id, config_id, kind, receipt_id, status, lease_until, claim_generation)
         VALUES ('expired-lease-receipt-job', ?, ?, 'receipt', 'expired-lease-receipt',
           'running', datetime('now', '-1 second'), 4)`
      ).run(userId, config.id);
      db.prepare(
        `INSERT INTO receipts (id, user_id, status, file_url, file_kind)
         VALUES ('missing-lease-receipt', ?, 'analyzing', '/synthetic/missing-lease.png', 'png')`
      ).run(userId);
      db.prepare(
        `INSERT INTO ai_jobs
          (id, user_id, config_id, kind, receipt_id, status, lease_until, claim_generation)
         VALUES ('missing-lease-receipt-job', ?, ?, 'receipt', 'missing-lease-receipt',
           'running', NULL, 7)`
      ).run(userId, config.id);

      const expiredJobsSelect = `SELECT id, user_id, config_id, receipt_id, kind, claim_generation FROM ai_jobs
       WHERE status = 'running' AND (lease_until IS NULL OR lease_until <= CURRENT_TIMESTAMP)`;
      const originalPrepare = db.prepare.bind(db);
      let legacyLeaseValueObserved = false;
      const prepare = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
        if (sql === expiredJobsSelect) {
          const statement = originalPrepare(sql);
          return {
            all: (...parameters: unknown[]) => {
              const rows = statement.all(...parameters) as Array<Record<string, unknown>>;
              legacyLeaseValueObserved = rows.length > 0;
              return rows.map((row) => ({
                ...row,
                claim_generation: `${row.claim_generation}.0`
              }));
            }
          } as ReturnType<Sql['prepare']>;
        }
        return originalPrepare(sql);
      });
      try {
        (reconcile as () => void)();
      } finally {
        prepare.mockRestore();
      }

      await waitFor(() => jobRow(staleJob.id).status === 'failed');
      expect(legacyLeaseValueObserved).toBe(true);
      expect(staleSignal.aborted).toBe(true);
      expect(activeSignal.aborted).toBe(false);
      expect(jobRow(staleJob.id)).toMatchObject({
        error_code: 'WORKER_STALLED',
        lease_until: null
      });
      const stalledTrace = JSON.parse(String(jobRow(staleJob.id).worker_trace_json)) as Array<{
        stage: string;
      }>;
      expect(stalledTrace.map((event) => event.stage)).toEqual([
        'worker_claimed',
        'worker_started',
        'runtime_started',
        'worker_stalled'
      ]);
      expect(jobRow(activeJob.id).status).toBe('running');
      expect(jobRow('expired-lease-receipt-job')).toMatchObject({
        status: 'failed',
        error_code: 'WORKER_STALLED',
        lease_until: null
      });
      expect(jobRow('missing-lease-receipt-job')).toMatchObject({
        status: 'failed',
        error_code: 'WORKER_STALLED',
        lease_until: null
      });
      expect(
        db
          .prepare(
            'SELECT id, status, error_code, error_detail FROM receipts WHERE id IN (?, ?) ORDER BY id'
          )
          .all('expired-lease-receipt', 'missing-lease-receipt')
      ).toEqual([
        {
          id: 'expired-lease-receipt',
          status: 'failed',
          error_code: 'WORKER_STALLED',
          error_detail: null
        },
        {
          id: 'missing-lease-receipt',
          status: 'failed',
          error_code: 'WORKER_STALLED',
          error_detail: null
        }
      ]);
      expect(db.prepare('SELECT test_status FROM ai_configs WHERE id = ?').get(config.id)).toEqual({
        test_status: 'failed'
      });
      expect(staleRun).toHaveBeenCalledTimes(1);
      expect(await staleOutcome).toBe('rejected');

      await cancelarTrabajo(db, userId, config.id, activeJob.id);
      expect(await activeOutcome).toBe('rejected');
      expect(activeRun).toHaveBeenCalledTimes(1);
    } finally {
      interval.mockRestore();
    }
  });

  it('cancels a running provider fetch using the job AbortSignal', async () => {
    const { submitAiTask, cancelarTrabajo } = await import('./ticket-queue.js');
    const started = deferred<AbortSignal>();
    const job = submitAiTask({
      db,
      userId,
      config,
      kind: 'test.cancel',
      run: async (_fixedConfig, signal) => {
        started.resolve(signal);
        await new Promise<void>((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      }
    });
    const signal = await started.promise;
    await cancelarTrabajo(db, userId, 'config-a', job.id);

    expect(signal.aborted).toBe(true);
    await expect(job.result).rejects.toThrow();
    expect(jobRow(job.id).status).toBe('stopped');
  });

  it('marks queued generic jobs from a prior process as expired without restoring their payload', async () => {
    const { barrerArranque, queueForConfig, reintentarTrabajo } = await import('./ticket-queue.js');
    db.prepare(
      `INSERT INTO ai_jobs (id, user_id, config_id, kind, status, max_attempts)
       VALUES ('old-generic', ?, 'config-a', 'recipe', 'queued', 2)`
    ).run(userId);

    expect(barrerArranque(db)).toBe(1);
    expect(jobRow('old-generic')).toMatchObject({ status: 'failed', error_code: 'INPUT_EXPIRED' });
    expect(
      queueForConfig(db, userId, 'config-a').find((job) => job.id === 'old-generic')?.retryable
    ).toBe(false);
    expect(reintentarTrabajo(db, userId, 'config-a', 'old-generic')).toBe('input-expired');
  });

  it('requeues a running receipt after a single-process restart even when its lease is still future', async () => {
    const { barrerArranque } = await import('./ticket-queue.js');
    db.prepare(
      `INSERT INTO receipts (id, user_id, status, file_url, file_kind, ai_output_language)
       VALUES ('receipt-restart', ?, 'analyzing', '/uploads/receipt-restart.png', 'png', 'en')`
    ).run(userId);
    db.prepare(
      `INSERT INTO ai_jobs (id, user_id, config_id, kind, receipt_id, status, lease_until, claim_generation)
       VALUES ('receipt-job-restart', ?, 'config-a', 'receipt', 'receipt-restart', 'running',
         datetime('now', '+1 hour'), 4)`
    ).run(userId);

    expect(barrerArranque(db)).toBe(1);
    expect(jobRow('receipt-job-restart')).toMatchObject({ status: 'queued', claim_generation: 5 });
    expect(
      db
        .prepare('SELECT status, ai_output_language FROM receipts WHERE id = ?')
        .get('receipt-restart')
    ).toMatchObject({ status: 'queued', ai_output_language: 'en' });
  });

  it('ignores a late provider result after cancel and a new claim of the same job id', async () => {
    const { submitAiTask, cancelarTrabajo } = await import('./ticket-queue.js');
    const finishOldProviderCall = deferred<string>();
    const job = submitAiTask({
      db,
      userId,
      config,
      kind: 'test.stale-result',
      run: async () => finishOldProviderCall.promise
    });
    await waitFor(() => jobRow(job.id).status === 'running');
    const oldClaim = jobRow(job.id).claim_generation;
    expect(typeof oldClaim).toBe('number');

    await cancelarTrabajo(db, userId, 'config-a', job.id);
    await expect(job.result).rejects.toThrow();
    expect(jobRow(job.id).claim_generation).toBeGreaterThan(oldClaim);

    // Simulate a ticket requeue/new claim before a provider that ignored abort resolves.
    db.prepare(
      `UPDATE ai_jobs SET status = 'running', claim_generation = ?, attempts = attempts + 1,
         lease_until = datetime('now', '+1 hour')
       WHERE id = ? AND status = 'stopped'`
    ).run(jobRow(job.id).claim_generation + 1, job.id);
    finishOldProviderCall.resolve('stale result');
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(jobRow(job.id).status).toBe('running');
    expect(jobRow(job.id).claim_generation).toBeGreaterThan(oldClaim);
  });
});
