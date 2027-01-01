import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { saveAiAnswer, saveAiRequest } from '../utils/ai-job-details.js';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

type Sql = import('better-sqlite3').Database;
type User = { id: string; token: string };

let app: Hono;
let db: Sql;
let closeDatabase: () => void;
let alice: User;
let bob: User;

async function makeUser(name: string): Promise<User> {
  const id = `queue-${name}`;
  db.prepare('INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(
    id,
    `${name}@queue.test`,
    name,
    'hash'
  );
  const { config } = await import('../config/app.config.js');
  return {
    id,
    token: jwt.sign({ sub: id, email: `${name}@queue.test` }, config.auth.jwtSecret, {
      expiresIn: '1h'
    })
  };
}

function createConfig(
  userId: string,
  id = `${userId}-config`,
  active = 1,
  householdId: string | null = null
): string {
  db.prepare(
    `INSERT INTO ai_configs (id, user_id, name, provider, base_url, api_key, model, retry_attempts,
       concurrency, is_active, household_id) VALUES (?, ?, 'Test', 'custom', 'http://provider.test/v1',
       'never-return-this-key', 'model', 1, 1, ?, ?)`
  ).run(id, userId, active, householdId);
  return id;
}

function createJob(input: {
  id: string;
  userId: string;
  configId: string;
  kind?: string;
  status?: string;
  queueOrder?: number;
  householdId?: string | null;
  errorCode?: string | null;
  errorDetail?: string | null;
  providerResponseId?: string | null;
  providerTransport?: string | null;
  providerHttpStatus?: number | null;
  providerErrorType?: string | null;
  providerErrorCode?: string | null;
  providerErrorParam?: string | null;
  elapsedMs?: number | null;
  diagnosticStage?: string | null;
}): void {
  db.prepare(
    `INSERT INTO ai_jobs
       (id, user_id, household_id, config_id, kind, status, queue_order, error_code, error_detail,
        provider_response_id, provider_transport, provider_http_status, provider_error_type,
        provider_error_code, provider_error_param, elapsed_ms, diagnostic_stage)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    input.id,
    input.userId,
    input.householdId ?? null,
    input.configId,
    input.kind ?? 'recipe',
    input.status ?? 'queued',
    input.queueOrder ?? 0,
    input.errorCode ?? null,
    input.errorDetail ?? null,
    input.providerResponseId ?? null,
    input.providerTransport ?? null,
    input.providerHttpStatus ?? null,
    input.providerErrorType ?? null,
    input.providerErrorCode ?? null,
    input.providerErrorParam ?? null,
    input.elapsedMs ?? null,
    input.diagnosticStage ?? null
  );
}

function addHouseholdMember(user: User, householdId: string, settings: boolean): void {
  db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
    householdId,
    householdId,
    `${householdId}-invite`
  );
  db.prepare(
    `INSERT INTO household_members (id, household_id, user_id, role, permissions)
     VALUES (?, ?, ?, 'member', ?)`
  ).run(`membership-${householdId}`, householdId, user.id, JSON.stringify({ settings }));
  db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(householdId, user.id);
}

function createActiveAutomationRun(id: string, householdId: string): void {
  db.prepare(
    `INSERT INTO household_planning_automation_runs
       (id, household_id, occurrence_key, scheduled_at, scheduled_local_date, time_zone,
        config_version, mode, scopes_json, target_week_start, status, lease_owner,
        lease_expires_at, fence, failure_code)
     VALUES (?, ?, ?, '2026-11-01T12:00:00.000Z', '2026-11-01', 'UTC', 1,
       'generate', '["tasks"]', '2026-11-09', 'in_progress', 'e2e-worker',
       '2026-11-01T12:05:00.000Z', 1, NULL)`
  ).run(id, householdId, `occurrence-${id}`);
}

async function call(user: User, method: string, path: string, body?: unknown) {
  const response = await app.request(`/api/ai${path}`, {
    method,
    headers: {
      authorization: `Bearer ${user.token}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return {
    status: response.status,
    cacheControl: response.headers.get('cache-control'),
    payload: (await response.json()) as any
  };
}

beforeAll(async () => {
  const database = await import('../config/database.js');
  await database.initializeDatabase();
  db = database.getDatabase();
  closeDatabase = database.closeDatabase;
  const { aiQueueRoutes } = await import('./ai-queue.routes.js');
  const { errorHandler } = await import('../middleware/error.middleware.js');
  app = new Hono();
  app.onError(errorHandler as never);
  app.route('/api/ai', aiQueueRoutes);
});

afterAll(async () => {
  const { stopWorker } = await import('../utils/ticket-queue.js');
  stopWorker();
  closeDatabase?.();
});

beforeEach(async () => {
  const { stopWorker } = await import('../utils/ticket-queue.js');
  stopWorker();
  db.exec(
    'DELETE FROM household_members; DELETE FROM ai_jobs; DELETE FROM ai_configs; UPDATE users SET household_id = NULL; DELETE FROM households; DELETE FROM users;'
  );
  alice = await makeUser('alice');
  bob = await makeUser('bob');
});

describe('AI queue API', () => {
  it('shows active jobs to their owner without provider-settings permission or foreign metadata', async () => {
    const householdId = 'queue-home-active-jobs';
    addHouseholdMember(alice, householdId, false);
    createActiveAutomationRun('active-own-automation-run', householdId);
    const foreignHouseholdId = 'queue-home-foreign-automation';
    addHouseholdMember(bob, foreignHouseholdId, false);
    createActiveAutomationRun('active-foreign-automation-run', foreignHouseholdId);
    const ownConfig = createConfig(alice.id, 'active-own-config', 1, householdId);
    createJob({
      id: 'active-household-job',
      userId: alice.id,
      householdId,
      configId: ownConfig,
      kind: 'assistant',
      status: 'running',
      errorDetail: 'private prompt text',
      providerResponseId: 'resp_private_id',
      providerTransport: 'responses_background',
      providerHttpStatus: 200,
      elapsedMs: 2000,
      diagnosticStage: 'polling'
    });
    createJob({
      id: 'active-own-queued-job',
      userId: alice.id,
      householdId,
      configId: ownConfig,
      kind: 'receipt',
      status: 'queued'
    });
    createJob({
      id: 'active-own-completed-job',
      userId: alice.id,
      householdId,
      configId: ownConfig,
      status: 'done'
    });
    const foreignConfig = createConfig(bob.id);
    createJob({
      id: 'active-foreign-job',
      userId: bob.id,
      configId: foreignConfig,
      status: 'running'
    });

    const response = await call(alice, 'GET', '/queue/active');

    expect(response.status).toBe(200);
    expect(response.cacheControl).toBe('no-store, no-cache, must-revalidate');
    expect(response.payload.success).toBe(true);
    expect(response.payload.data.jobs).toEqual(
      expect.arrayContaining([
        {
          id: 'active-household-job',
          kind: 'assistant',
          status: 'running',
          createdAt: expect.any(String),
          startedAt: null
        },
        {
          id: 'active-own-queued-job',
          kind: 'receipt',
          status: 'queued',
          createdAt: expect.any(String),
          startedAt: null
        },
        {
          id: 'planning-automation:active-own-automation-run',
          kind: 'household_automation',
          status: 'running',
          createdAt: expect.any(String),
          startedAt: expect.any(String)
        }
      ])
    );
    expect(response.payload.data.jobs).toHaveLength(3);
    expect(response.payload.data.jobs.map(({ id }: { id: string }) => id)).not.toContain(
      'planning-automation:active-foreign-automation-run'
    );
    expect(JSON.stringify(response.payload)).not.toContain('private prompt');
    expect(JSON.stringify(response.payload)).not.toContain('resp_private_id');
    expect(JSON.stringify(response.payload)).not.toContain('providerHttpStatus');
  });

  it('denies every queue route to a home member without settings permission', async () => {
    const householdId = 'queue-home-no-settings';
    addHouseholdMember(alice, householdId, false);
    const configId = createConfig(alice.id, 'home-queue-config', 1, householdId);
    createJob({
      id: 'protected-queued',
      userId: alice.id,
      householdId,
      configId,
      queueOrder: 3
    });
    createJob({
      id: 'protected-failed',
      userId: alice.id,
      householdId,
      configId,
      status: 'failed'
    });

    const responses = await Promise.all([
      call(alice, 'GET', `/configs/${configId}/queue`),
      call(alice, 'PATCH', `/configs/${configId}/queue/order`, { jobIds: ['protected-queued'] }),
      call(alice, 'POST', `/configs/${configId}/queue/protected-queued/cancel`, {}),
      call(alice, 'POST', `/configs/${configId}/queue/protected-failed/retry`, {})
    ]);

    expect(responses.map((response) => response.status)).toEqual([403, 403, 403, 403]);
    for (const response of responses) {
      expect(response.payload).toMatchObject({
        success: false,
        code: 'HOUSEHOLD_SETTINGS_REQUIRED'
      });
    }
    expect(db.prepare('SELECT id, status, queue_order FROM ai_jobs ORDER BY id').all()).toEqual([
      { id: 'protected-failed', status: 'failed', queue_order: 0 },
      { id: 'protected-queued', status: 'queued', queue_order: 3 }
    ]);
  });

  it('requires an active home before exposing personal configs or queues to a multi-home member', async () => {
    const personalConfig = createConfig(alice.id);
    for (const [id, inviteCode] of [
      ['queue-home-a', 'queue-invite-a'],
      ['queue-home-b', 'queue-invite-b']
    ]) {
      db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
        id,
        id,
        inviteCode
      );
      db.prepare(
        `INSERT INTO household_members (id, household_id, user_id, role, permissions)
         VALUES (?, ?, ?, 'admin', '{"settings":true}')`
      ).run(`membership-${id}`, id, alice.id);
    }

    const configs = await call(alice, 'GET', `/configs/${personalConfig}/queue`);
    const retry = await call(alice, 'POST', `/configs/${personalConfig}/queue/job/cancel`);

    expect(configs.status).toBe(409);
    expect(configs.payload).toMatchObject({
      success: false,
      code: 'HOUSEHOLD_SELECTION_REQUIRED'
    });
    expect(retry.status).toBe(409);
    expect(retry.payload.code).toBe('HOUSEHOLD_SELECTION_REQUIRED');
  });

  it('isolates configs by owner and returns only safe queue metadata', async () => {
    const configId = createConfig(alice.id);
    createJob({
      id: 'queued-a',
      userId: alice.id,
      configId,
      kind: 'connection_test',
      status: 'failed',
      errorCode: 'PROVIDER',
      errorDetail: 'provider body with household prompt must not escape',
      providerResponseId: 'resp_1234567',
      providerTransport: 'responses_background',
      providerHttpStatus: 200,
      providerErrorType: 'invalid_request_error',
      providerErrorCode: 'unsupported_parameter',
      providerErrorParam: 'text.format',
      elapsedMs: 45000,
      diagnosticStage: 'failed'
    });
    const foreignConfig = createConfig(bob.id);
    createJob({ id: 'foreign', userId: bob.id, configId: foreignConfig });

    const own = await call(alice, 'GET', `/configs/${configId}/queue`);
    expect(own.status).toBe(200);
    expect(own.payload.data).toMatchObject({
      configId,
      jobs: [
        {
          id: 'queued-a',
          retryable: false,
          providerResponseId: 'resp_1234567',
          providerTransport: 'responses_background',
          providerHttpStatus: 200,
          providerErrorType: 'invalid_request_error',
          providerErrorCode: 'unsupported_parameter',
          providerErrorParam: 'text.format',
          elapsedMs: 45000,
          diagnosticStage: 'failed'
        }
      ]
    });
    const serialized = JSON.stringify(own.payload);
    expect(serialized).not.toContain('never-return-this-key');
    expect(serialized).not.toContain('provider body');
    expect(own.payload.data.jobs[0]).not.toHaveProperty('errorDetail');

    expect((await call(alice, 'GET', `/configs/${foreignConfig}/queue`)).status).toBe(404);
    expect((await call(bob, 'GET', `/configs/${configId}/queue`)).status).toBe(404);
  });

  it('reorders only the exact current queued set and leaves running jobs unmoved', async () => {
    const configId = createConfig(alice.id);
    createJob({ id: 'first', userId: alice.id, configId, queueOrder: 0 });
    createJob({ id: 'second', userId: alice.id, configId, queueOrder: 1 });
    createJob({ id: 'running', userId: alice.id, configId, status: 'running', queueOrder: 0 });

    const moved = await call(alice, 'PATCH', `/configs/${configId}/queue/order`, {
      jobIds: ['second', 'first']
    });
    expect(moved.status).toBe(200);
    expect(
      db
        .prepare('SELECT id, queue_order FROM ai_jobs WHERE status = ? ORDER BY queue_order')
        .all('queued')
    ).toEqual([
      { id: 'second', queue_order: 0 },
      { id: 'first', queue_order: 1 }
    ]);
    expect(
      (await call(alice, 'PATCH', `/configs/${configId}/queue/order`, { jobIds: ['second'] }))
        .status
    ).toBe(409);
    expect(
      (
        await call(alice, 'PATCH', `/configs/${configId}/queue/order`, {
          jobIds: ['second', 'second']
        })
      ).status
    ).toBe(409);
    expect(
      (
        await call(alice, 'PATCH', `/configs/${configId}/queue/order`, {
          jobIds: ['second', 'foreign']
        })
      ).status
    ).toBe(409);
  });

  it('cancels queued/running jobs, retries failed receipts, and rejects expired generic input', async () => {
    const configId = createConfig(alice.id);
    createJob({ id: 'queued', userId: alice.id, configId });
    createJob({ id: 'active', userId: alice.id, configId, status: 'running' });
    createJob({
      id: 'failed-ticket',
      userId: alice.id,
      configId,
      kind: 'receipt',
      status: 'failed'
    });
    createJob({
      id: 'expired-generic',
      userId: alice.id,
      configId,
      status: 'failed',
      errorCode: 'INPUT_EXPIRED'
    });

    for (const id of ['queued', 'active']) {
      expect((await call(alice, 'POST', `/configs/${configId}/queue/${id}/cancel`)).status).toBe(
        200
      );
      expect(
        db.prepare('SELECT status, claim_generation FROM ai_jobs WHERE id = ?').get(id) as any
      ).toMatchObject({ status: 'stopped', claim_generation: 1 });
    }

    const retry = await call(alice, 'POST', `/configs/${configId}/queue/failed-ticket/retry`);
    expect(retry.status).toBe(200);
    expect(
      db
        .prepare('SELECT status, attempts, max_attempts FROM ai_jobs WHERE id = ?')
        .get('failed-ticket')
    ).toMatchObject({ status: 'queued', attempts: 0, max_attempts: 2 });
    expect(
      (await call(alice, 'POST', `/configs/${configId}/queue/expired-generic/retry`)).payload.error
    ).toBe('INPUT_EXPIRED');
  });

  it('rejects malformed order bodies and does not cancel jobs owned by another user', async () => {
    const ownConfig = createConfig(alice.id);
    const otherConfig = createConfig(bob.id);
    createJob({ id: 'bob-job', userId: bob.id, configId: otherConfig });
    expect(
      (await call(alice, 'PATCH', `/configs/${ownConfig}/queue/order`, { jobIds: [''] })).status
    ).toBe(400);
    expect((await call(alice, 'POST', `/configs/${ownConfig}/queue/bob-job/cancel`)).status).toBe(
      404
    );
    expect(
      (db.prepare('SELECT status FROM ai_jobs WHERE id = ?').get('bob-job') as any).status
    ).toBe('queued');
  });

  it('does not advertise or accept manager retry for an inactive provider', async () => {
    const configId = createConfig(alice.id, `${alice.id}-inactive`, 0);
    createJob({
      id: 'inactive-ticket',
      userId: alice.id,
      configId,
      kind: 'receipt',
      status: 'failed'
    });

    const list = await call(alice, 'GET', `/configs/${configId}/queue`);
    expect(list.payload.data.jobs[0].retryable).toBe(false);
    const retry = await call(alice, 'POST', `/configs/${configId}/queue/inactive-ticket/retry`);
    expect(retry.status).toBe(409);
    expect(retry.payload.error).toBe('CONFIG_UNAVAILABLE');
    expect(
      (db.prepare('SELECT status FROM ai_jobs WHERE id = ?').get('inactive-ticket') as any).status
    ).toBe('failed');
  });

  it('returns stable 404/409 responses for disappearing configs and ineligible jobs', async () => {
    const configId = createConfig(alice.id);
    createJob({ id: 'already-queued', userId: alice.id, configId });
    createJob({ id: 'already-done', userId: alice.id, configId, status: 'done' });

    expect(
      (await call(alice, 'PATCH', '/configs/missing/queue/order', { jobIds: [] })).status
    ).toBe(404);
    expect((await call(alice, 'POST', '/configs/missing/queue/job/cancel')).status).toBe(404);
    expect((await call(alice, 'POST', '/configs/missing/queue/job/retry')).status).toBe(404);
    expect((await call(alice, 'POST', `/configs/${configId}/queue/missing/retry`)).status).toBe(
      404
    );
    expect(
      (await call(alice, 'POST', `/configs/${configId}/queue/already-queued/retry`)).status
    ).toBe(409);
    expect(
      (await call(alice, 'POST', `/configs/${configId}/queue/already-done/cancel`)).status
    ).toBe(409);
    expect(
      (await call(alice, 'PATCH', `/configs/${configId}/queue/order`, 'not an order')).status
    ).toBe(400);
  });

  it('does not retry terminal tickets after a provider limit is changed to unlimited', async () => {
    const configId = createConfig(alice.id);
    createJob({
      id: 'failed-ticket',
      userId: alice.id,
      configId,
      kind: 'receipt',
      status: 'failed'
    });
    db.prepare('UPDATE ai_configs SET concurrency = 0 WHERE id = ?').run(configId);

    const list = await call(alice, 'GET', `/configs/${configId}/queue`);
    expect(list.payload.data.jobs[0].retryable).toBe(false);
    const retry = await call(alice, 'POST', `/configs/${configId}/queue/failed-ticket/retry`);
    expect(retry.status).toBe(409);
    expect(retry.payload.error).toBe('CONFIG_UNAVAILABLE');
  });
});

describe('AI activity', () => {
  const activity = async (user: User, query = '') =>
    (await call(user, 'GET', `/activity${query}`)).payload;
  const names = (payload: any) => payload.data.map((job: any) => job.id).sort();

  function finish(id: string, subject: string | null, daysAgo = 0) {
    db.prepare(
      `UPDATE ai_jobs SET subject = ?, created_at = datetime('now', ?),
              finished_at = datetime('now', ?) WHERE id = ?`
    ).run(subject, `-${daysAgo} days`, `-${daysAgo} days`, id);
  }

  it('separates what runs now from what ended and leaves internet searches out', async () => {
    const configId = createConfig(alice.id);
    const job = (id: string, kind: string, status: string) =>
      createJob({ id, userId: alice.id, configId, kind, status });
    job('photo', 'photo_generation', 'running');
    job('plan', 'weekly_plan', 'queued');
    job('search', 'product_image_search', 'done');
    job('recipe', 'recipe', 'done');
    createJob({ id: 'bob-job', userId: bob.id, configId: createConfig(bob.id), status: 'done' });

    const running = await call(alice, 'GET', '/activity/running');
    expect(running.payload.data.map((row: any) => row.id)).toEqual(['photo', 'plan']);
    expect(names(await activity(alice))).toEqual(['recipe']);
  });

  it('searches, filters and pages the newest first', async () => {
    const configId = createConfig(alice.id);
    for (const [index, subject] of ['Plátano', 'Leche', 'Pan'].entries()) {
      const id = `photo-${index}`;
      createJob({
        id,
        userId: alice.id,
        configId,
        kind: 'photo_generation',
        status: index === 1 ? 'failed' : 'done'
      });
      finish(id, subject, index);
    }
    expect(names(await activity(alice, '?q=platano'))).toEqual(['photo-0']);
    expect(names(await activity(alice, '?status=failed'))).toEqual(['photo-1']);
    expect(names(await activity(alice, '?kind=recipe'))).toEqual([]);
    const page = await activity(alice, '?limit=1&offset=1');
    expect(names(page)).toEqual(['photo-1']);
    expect(page.pagination).toEqual({ offset: 1, limit: 1, total: 3, hasMore: true });
  });

  it('shows the whole home only to whoever manages its AI', async () => {
    addHouseholdMember(alice, 'home', true);
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES ('bob-home', 'home', ?, 'member', '{}')`
    ).run(bob.id);
    db.prepare("UPDATE users SET household_id = 'home' WHERE id = ?").run(bob.id);
    const configId = createConfig(alice.id, 'home-config', 1, 'home');
    for (const user of [alice, bob])
      createJob({
        id: `job-${user.id}`,
        userId: user.id,
        configId,
        householdId: 'home',
        kind: 'recipe',
        status: 'done'
      });
    expect(names(await activity(alice))).toEqual([`job-${alice.id}`, `job-${bob.id}`]);
    expect(names(await activity(bob))).toEqual([`job-${bob.id}`]);
  });

  it('opens a request with its text only for whoever asked', async () => {
    addHouseholdMember(alice, 'home', true);
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES ('bob-home', 'home', ?, 'member', '{}')`
    ).run(bob.id);
    db.prepare("UPDATE users SET household_id = 'home' WHERE id = ?").run(bob.id);
    const configId = createConfig(alice.id, 'home-config', 1, 'home');
    const job = (id: string, user: User, kind: string) => {
      createJob({ id, userId: user.id, configId, householdId: 'home', kind, status: 'done' });
      saveAiRequest(db, id, [{ role: 'user', content: `private ${id}` }]);
      saveAiAnswer(db, id, `answer ${id}`);
    };
    job('bob-chat', bob, 'assistant');
    job('bob-photo', bob, 'photo_generation');
    job('alice-chat', alice, 'assistant');
    finish('bob-photo', 'Pan');
    const open = async (user: User, id: string) => call(user, 'GET', `/activity/${id}`);

    expect((await open(bob, 'bob-chat')).payload.data).toMatchObject({
      readable: true,
      request: [{ role: 'user', text: 'private bob-chat', files: [] }],
      answer: 'answer bob-chat'
    });
    const seen = await open(alice, 'bob-chat');
    expect(seen.payload.data).toMatchObject({ readable: false, request: [], answer: null });
    expect(JSON.stringify(seen.payload)).not.toContain('private');
    expect((await open(alice, 'bob-photo')).payload.data).toMatchObject({
      readable: true,
      answer: 'answer bob-photo'
    });
    expect((await open(bob, 'alice-chat')).status).toBe(404);
    expect((await open(bob, 'missing')).status).toBe(404);
  });

  it('forgets the answer before a retry and everything when the request goes', async () => {
    createJob({ id: 'job', userId: alice.id, configId: createConfig(alice.id), kind: 'recipe' });
    const messages = [{ role: 'user' as const, content: 'x'.repeat(100_001) }];
    saveAiRequest(db, 'job', messages);
    saveAiAnswer(db, 'job', 'first');
    saveAiRequest(db, 'job', messages);
    const details = db.prepare('SELECT request_json, answer FROM ai_job_details');
    expect(details.get()).toMatchObject({ answer: null });
    expect((details.get() as any).request_json.length).toBeLessThan(100_100);
    saveAiRequest(db, 'gone', messages);
    db.exec("DELETE FROM ai_jobs WHERE id = 'job'");
    expect(details.all()).toEqual([]);
  });

  it('hides old entries for that person and brings them back', async () => {
    const configId = createConfig(alice.id);
    createJob({ id: 'old', userId: alice.id, configId, kind: 'recipe', status: 'done' });
    finish('old', null, 40);
    const save = (days: unknown) => call(alice, 'PUT', '/activity/retention', { days });
    expect((await save(0)).status).toBe(400);
    expect((await save(30)).status).toBe(200);
    expect(await activity(alice)).toMatchObject({ data: [], retentionDays: 30 });
    await save(null);
    expect(names(await activity(alice))).toEqual(['old']);
  });
});
