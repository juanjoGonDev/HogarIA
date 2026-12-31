import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';
import { MAX_RECIPE_CONTENT_REQUEST_BYTES } from '../middleware/recipe-content-body-limit.middleware.js';

/**
 * Las rutas de configuracion de IA (revision de la ## 8f a peticion del usuario): la prueba de
 * conexion con JSON DADO (no un «Hello» a ver que contesta) y la activacion. Dos promesas:
 *
 *   - La prueba va contra una config guardada (`configId`) o contra los datos del formulario
 *     tal cual (baseUrl+apiKey+model), que es lo que permite probar ANTES de guardar; y el
 *     estado (`test_status`) solo se persiste en la primera.
 *   - Puede haber varios proveedores activos; cada función selecciona uno de su propio scope.
 */

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

type Sql = import('better-sqlite3').Database;

let app: Hono;
let db: Sql;
let closeDatabase: () => void;

async function makeUser(email: string) {
  const id = `u-${email.split('@')[0]}`;
  db.prepare('INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(
    id,
    email,
    'Tester',
    'hash'
  );
  const config = await import('../config/app.config.js');
  const token = jwt.sign({ sub: id, email }, config.config.auth.jwtSecret, { expiresIn: '1h' });
  return { id, token };
}

type User = { id: string; token: string };

function selectHousehold(
  user: User,
  householdId: string,
  permissions: { settings: boolean }
): void {
  db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
    householdId,
    `Hogar ${householdId}`,
    `invite-${householdId}`
  );
  addMembership(user, householdId, permissions);
  db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(householdId, user.id);
}

function addMembership(user: User, householdId: string, permissions: { settings: boolean }): void {
  db.prepare(
    `INSERT INTO household_members (id, household_id, user_id, role, permissions)
     VALUES (?, ?, ?, 'member', ?)`
  ).run(`member-${householdId}-${user.id}`, householdId, user.id, JSON.stringify(permissions));
}

function call(user: User, method: string, path: string, body?: unknown, appLanguage?: string) {
  return app.request(`/api/ai${path}`, {
    method,
    headers: {
      authorization: `Bearer ${user.token}`,
      'content-type': 'application/json',
      ...(appLanguage ? { 'x-app-language': appLanguage } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

const json = async (response: Response): Promise<any> => await response.json();
const data = async (response: Response): Promise<any> => (await json(response)).data;
const PROVIDER_BASE_URL = 'http://127.0.0.1:9/v1';

function responsesFixture(
  content: string,
  id = 'resp_route_fixture',
  status = 'completed'
): Response {
  return new Response(
    JSON.stringify({
      id,
      status,
      output:
        status === 'completed'
          ? [{ type: 'message', content: [{ type: 'output_text', text: content }] }]
          : []
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
}

function providerBodyView(rawBody: string): any {
  return JSON.parse(rawBody);
}

function inputText(body: any, index: number): string {
  // Responses requests keep trusted system context in `instructions`; user input
  // therefore starts at input[0], unlike the legacy chat-completions payload.
  if (typeof body.instructions === 'string') {
    if (index === 0) return body.instructions;
    index -= 1;
  }
  const content = body.input[index]?.content;
  if (typeof content === 'string') return content;
  return Array.isArray(content)
    ? content
        .filter((part: any) => part.type === 'input_text')
        .map((part: any) => part.text)
        .join('')
    : '';
}

function responsesTextFormat(format: any): any {
  return format?.type === 'json_schema' ? { type: 'json_schema', ...format.json_schema } : format;
}

/** El proveedor contesta lo que se le diga: aqui se decide si la prueba pasa o no. */
function stubDelProveedor(content: string, status = 200): void {
  vi.stubGlobal('fetch', (async (input: string | URL | Request): Promise<Response> => {
    if (new URL(String(input)).pathname.endsWith('/responses')) {
      return responsesFixture(content, 'resp_1234567');
    }
    return new Response('Unexpected non-Responses AI request', {
      status: status === 200 ? 500 : status
    });
  }) as unknown as typeof fetch);
}

let alice: User;

beforeEach(async () => {
  vi.unstubAllGlobals();
  db.prepare('UPDATE users SET household_id = NULL').run();
  db.exec(
    'DELETE FROM calendar_event_attendees; DELETE FROM calendar_events; DELETE FROM meals; DELETE FROM weekly_calendars; DELETE FROM ai_jobs; DELETE FROM recipes; DELETE FROM ai_configs; DELETE FROM household_members; DELETE FROM households; DELETE FROM users;'
  );
  alice = await makeUser(`alice-${Math.random().toString(36).slice(2)}@test.local`);
});

afterEach(() => {
  vi.restoreAllMocks();
  if (!db || !alice) return;
  db.prepare(
    'DELETE FROM meals WHERE calendar_id IN (SELECT id FROM weekly_calendars WHERE user_id = ?)'
  ).run(alice.id);
  db.prepare('DELETE FROM weekly_calendars WHERE user_id = ?').run(alice.id);
});

beforeAll(async () => {
  const database = await import('../config/database.js');
  await database.initializeDatabase();
  db = database.getDatabase();
  closeDatabase = database.closeDatabase;

  const { aiRoutes } = await import('./ai.routes.js');
  const { errorHandler } = await import('../middleware/error.middleware.js');
  const { timestampMiddleware } = await import('../middleware/timestamp.middleware.js');
  app = new Hono();
  app.onError(errorHandler as never);
  app.use('/api/*', timestampMiddleware());
  app.route('/api/ai', aiRoutes);
});

afterAll(() => closeDatabase?.());

async function crearConfig(
  user: User,
  nombre: string,
  baseUrl = 'http://localhost:9/v1',
  retryAttempts = 3,
  apiKey = 'sk-x'
) {
  return data(
    await call(user, 'POST', '/configs', {
      name: nombre,
      provider: 'custom',
      baseUrl,
      apiKey,
      model: 'gpt-5',
      retryAttempts
    })
  );
}

describe('proveedores de IA por función', () => {
  it('permite varios activos y mantiene el proveedor inicial asignado hasta una elección explícita', async () => {
    const primera = await crearConfig(alice, 'Vieja');
    db.prepare('UPDATE ai_configs SET created_at = ? WHERE id = ?').run('2026-01-01', primera.id);
    expect(primera.isActive).toBe(true);
    const iniciales = await data(await call(alice, 'GET', '/function-providers'));
    expect(iniciales).toHaveLength(5);
    expect(iniciales.every((item: any) => item.configId === primera.id)).toBe(true);

    const segunda = await crearConfig(alice, 'Nueva');
    db.prepare('UPDATE ai_configs SET created_at = ? WHERE id = ?').run('2026-02-01', segunda.id);
    const filas = await data(await call(alice, 'GET', '/configs'));
    expect(filas.map((row: any) => [row.name, row.isActive])).toEqual([
      ['Vieja', true],
      ['Nueva', true]
    ]);
    expect(segunda.isActive).toBe(true);
    expect((await data(await call(alice, 'GET', '/function-providers')))[0].configId).toBe(
      primera.id
    );

    const select = await call(alice, 'PUT', '/function-providers/assistant', {
      configId: segunda.id
    });
    expect(select.status).toBe(200);
    expect((await json(select)).data).toMatchObject({
      functionKey: 'assistant',
      configId: segunda.id,
      providerName: 'Nueva'
    });
    const configs = await data(await call(alice, 'GET', '/configs'));
    expect(configs.find((row: any) => row.id === segunda.id).assignedFunctions).toEqual([
      'assistant'
    ]);
    expect(configs.every((row: any) => !('api_key' in row) && !('apiKey' in row))).toBe(true);
  });

  it('omite la api_key sin rechazar ids que contienen texto parecido', async () => {
    const config = await crearConfig(
      alice,
      'Con llave',
      'http://localhost:9/v1',
      3,
      'fixture-secret-value-not-returned'
    );
    db.prepare('DELETE FROM ai_function_providers').run();
    db.prepare('UPDATE ai_configs SET id = ? WHERE id = ?').run('fixture-sk-id', config.id);
    const respuesta = await call(alice, 'GET', '/configs');
    const cuerpo = (await respuesta.json()) as { data: Record<string, unknown>[] };
    expect(cuerpo.data).toHaveLength(1);
    expect(cuerpo.data[0].id).toBe('fixture-sk-id');
    expect(cuerpo.data[0]).not.toHaveProperty('api_key');
    expect(cuerpo.data[0]).not.toHaveProperty('apiKey');
    expect(JSON.stringify(cuerpo.data)).not.toContain('fixture-secret-value-not-returned');
    expect(cuerpo.data[0].baseUrl).toBe('http://localhost:9/v1'); // camelCase, lo que la UI lee
  });

  it('preserva la API key omitida y reemplaza solo cuando se envía otra', async () => {
    const config = await crearConfig(alice, 'Con llave', undefined, 3, 'fixture-old-key');

    const unchanged = await call(alice, 'PATCH', `/configs/${config.id}`, { name: 'Sin cambios' });
    expect(unchanged.status).toBe(200);
    expect(db.prepare('SELECT api_key FROM ai_configs WHERE id = ?').get(config.id)).toEqual({
      api_key: 'fixture-old-key'
    });
    expect(await unchanged.text()).not.toContain('fixture-old-key');

    const replaced = await call(alice, 'PATCH', `/configs/${config.id}`, {
      apiKey: 'fixture-new-key'
    });
    expect(replaced.status).toBe(200);
    expect(db.prepare('SELECT api_key FROM ai_configs WHERE id = ?').get(config.id)).toEqual({
      api_key: 'fixture-new-key'
    });
    expect(await replaced.text()).not.toContain('fixture-new-key');
  });

  it('trata una API key PATCH vacía o con espacios como omitida', async () => {
    const config = await crearConfig(alice, 'Con llave', undefined, 3, 'fixture-kept-key');

    const whitespace = await call(alice, 'PATCH', `/configs/${config.id}`, { apiKey: '   ' });

    expect(whitespace.status).toBe(200);
    expect(db.prepare('SELECT api_key FROM ai_configs WHERE id = ?').get(config.id)).toEqual({
      api_key: 'fixture-kept-key'
    });
    expect(await whitespace.text()).not.toContain('fixture-kept-key');
  });

  it('activar o desactivar solo cambia ese proveedor y reasigna sus funciones al activo más antiguo', async () => {
    const vieja = await crearConfig(alice, 'Vieja');
    const nueva = await crearConfig(alice, 'Nueva');
    db.prepare('UPDATE ai_configs SET created_at = ? WHERE id = ?').run('2026-01-01', vieja.id);
    db.prepare('UPDATE ai_configs SET created_at = ? WHERE id = ?').run('2026-02-01', nueva.id);
    await call(alice, 'PUT', '/function-providers/assistant', { configId: nueva.id });

    const activate = await call(alice, 'PATCH', `/configs/${vieja.id}`, { isActive: true });
    expect(activate.status).toBe(200);
    expect(db.prepare('SELECT is_active FROM ai_configs WHERE id = ?').get(nueva.id)).toEqual({
      is_active: 1
    });

    const deactivate = await call(alice, 'PATCH', `/configs/${nueva.id}`, { isActive: false });
    expect((await json(deactivate)).reassignedFunctions).toContain('assistant');
    expect(
      (await data(await call(alice, 'GET', '/function-providers'))).find(
        (item: any) => item.functionKey === 'assistant'
      )
    ).toMatchObject({ configId: vieja.id, providerName: 'Vieja' });
    expect(db.prepare('SELECT is_active FROM ai_configs WHERE id = ?').get(vieja.id)).toEqual({
      is_active: 1
    });
  });

  it('clears assignments when no active provider remains and rejects invalid assignments', async () => {
    const config = await crearConfig(alice, 'Único');
    expect(
      (await call(alice, 'PUT', '/function-providers/assistant', { configId: 'missing' })).status
    ).toBe(409);
    expect(
      (await call(alice, 'PUT', '/function-providers/not-a-function', { configId: config.id }))
        .status
    ).toBe(404);
    expect(
      (await call(alice, 'PUT', '/function-providers/assistant', { configId: null })).status
    ).toBe(409);

    await call(alice, 'PATCH', `/configs/${config.id}`, { isActive: false });
    const assignments = await data(await call(alice, 'GET', '/function-providers'));
    expect(assignments.every((item: any) => item.configId === null)).toBe(true);
  });

  it('reassigns a deleted provider without using a provider from another household', async () => {
    selectHousehold(alice, 'assignment-home-a', { settings: true });
    const oldest = await crearConfig(alice, 'Casa A antigua');
    const selected = await crearConfig(alice, 'Casa A seleccionada');
    db.prepare('UPDATE ai_configs SET created_at = ? WHERE id = ?').run('2026-01-01', oldest.id);
    db.prepare('UPDATE ai_configs SET created_at = ? WHERE id = ?').run('2026-02-01', selected.id);
    await call(alice, 'PUT', '/function-providers/planning', { configId: selected.id });

    const other = await makeUser('assignment-other@test.local');
    selectHousehold(other, 'assignment-home-b', { settings: true });
    const otherHomeProvider = await crearConfig(other, 'Casa B');
    expect(
      (
        await call(alice, 'PUT', '/function-providers/planning', {
          configId: otherHomeProvider.id
        })
      ).status
    ).toBe(409);

    const remove = await call(alice, 'DELETE', `/configs/${selected.id}`);
    expect(remove.status).toBe(200);
    expect(
      (await data(await call(alice, 'GET', '/function-providers'))).find(
        (item: any) => item.functionKey === 'planning'
      )
    ).toMatchObject({ configId: oldest.id, providerName: 'Casa A antigua' });
  });

  it('rejects deletion while the saved connection test is running', async () => {
    const config = await crearConfig(alice, 'Prueba activa');
    await call(alice, 'PUT', '/function-providers/assistant', { configId: config.id });
    db.prepare("UPDATE ai_configs SET test_status = 'testing' WHERE id = ?").run(config.id);

    const response = await call(alice, 'DELETE', `/configs/${config.id}`);

    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({
      success: false,
      code: 'AI_CONFIG_TEST_RUNNING'
    });
    expect(db.prepare('SELECT test_status FROM ai_configs WHERE id = ?').get(config.id)).toEqual({
      test_status: 'testing'
    });
    expect(
      (await data(await call(alice, 'GET', '/function-providers'))).find(
        (item: any) => item.functionKey === 'assistant'
      )
    ).toMatchObject({ configId: config.id, providerName: 'Prueba activa' });
  });
});

describe('permisos de configuración IA por hogar', () => {
  it('no recurre a la config personal ni la expone sin una casa activa entre varias membresías', async () => {
    const personal = await crearConfig(alice, 'Personal privada');
    selectHousehold(alice, 'unselected-home-a', { settings: true });
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'unselected-home-b',
      'Hogar sin selección',
      'invite-unselected-b'
    );
    addMembership(alice, 'unselected-home-b', { settings: true });
    db.prepare('UPDATE users SET household_id = NULL WHERE id = ?').run(alice.id);

    const { activeAiConfig } = await import('../utils/ai-client.js');
    expect(activeAiConfig(db, alice.id)).toBeUndefined();
    const response = await call(alice, 'GET', '/configs');

    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({
      success: false,
      code: 'HOUSEHOLD_SELECTION_REQUIRED'
    });
    expect(db.prepare('SELECT household_id FROM ai_configs WHERE id = ?').get(personal.id)).toEqual(
      {
        household_id: null
      }
    );
  });

  it('deniega también las rutas directas a quien no tiene settings en la casa activa', async () => {
    selectHousehold(alice, 'home-without-settings', { settings: false });

    const responses = await Promise.all([
      call(alice, 'GET', '/configs'),
      call(alice, 'POST', '/configs'),
      call(alice, 'PATCH', '/configs/not-owned'),
      call(alice, 'DELETE', '/configs/not-owned'),
      call(alice, 'GET', '/function-providers'),
      call(alice, 'PUT', '/function-providers/assistant', { configId: null }),
      call(alice, 'POST', '/test-connection')
    ]);

    expect(responses.map((response) => response.status)).toEqual([
      403, 403, 403, 403, 403, 403, 403
    ]);
    expect(await json(responses[0])).toMatchObject({
      success: false,
      code: 'HOUSEHOLD_SETTINGS_REQUIRED'
    });
    expect((db.prepare('SELECT COUNT(*) AS n FROM ai_configs').get() as { n: number }).n).toBe(0);
    const availability = await call(alice, 'GET', '/availability');
    expect(availability.status).toBe(200);
    expect(await json(availability)).toMatchObject({
      data: { hasActiveProvider: false }
    });
  });

  it('aísla configuraciones por hogar y permite usar la de casa sin conceder permiso settings', async () => {
    const personal = await crearConfig(alice, 'Personal');
    selectHousehold(alice, 'ai-home-a', { settings: true });
    const { activeAiConfig } = await import('../utils/ai-client.js');
    expect(activeAiConfig(db, alice.id)).toBeUndefined();

    const homeA = await crearConfig(alice, 'Proveedor casa A');
    expect(
      db.prepare('SELECT user_id, household_id FROM ai_configs WHERE id = ?').get(homeA.id)
    ).toEqual({ user_id: alice.id, household_id: 'ai-home-a' });

    const member = await makeUser('home-member@test.local');
    addMembership(member, 'ai-home-a', { settings: false });
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run('ai-home-a', member.id);
    expect((await call(member, 'GET', '/configs')).status).toBe(403);
    expect(await json(await call(member, 'GET', '/availability'))).toMatchObject({
      data: { hasActiveProvider: true, functions: { assistant: true } }
    });
    expect(activeAiConfig(db, member.id)?.id).toBe(homeA.id);

    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'ai-home-b',
      'Hogar ai-home-b',
      'invite-ai-home-b'
    );
    addMembership(alice, 'ai-home-b', { settings: true });
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run('ai-home-b', alice.id);
    const homeB = await crearConfig(alice, 'Proveedor casa B');

    expect(activeAiConfig(db, alice.id)?.id).toBe(homeB.id);
    expect((await data(await call(alice, 'GET', '/configs'))).map((row: any) => row.id)).toEqual([
      homeB.id
    ]);

    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run('ai-home-a', alice.id);
    expect(activeAiConfig(db, alice.id)?.id).toBe(homeA.id);
    expect((await data(await call(alice, 'GET', '/configs'))).map((row: any) => row.id)).toEqual([
      homeA.id
    ]);
    expect(db.prepare('SELECT household_id FROM ai_configs WHERE id = ?').get(personal.id)).toEqual(
      {
        household_id: null
      }
    );
  });
});

describe('POST /test-connection', () => {
  it('acepta timeouts sin límite de producto en alta, edición y prueba; rechaza fuera del rango técnico', async () => {
    const defaultConfig = await crearConfig(alice, 'Default provider');
    expect(defaultConfig.timeout).toBe(30000);

    const create = await call(alice, 'POST', '/configs', {
      name: 'Slow provider',
      provider: 'custom',
      baseUrl: 'http://localhost:9/v1',
      apiKey: 'sk-x',
      model: 'gpt-5',
      timeout: 900000
    });
    expect(create.status).toBe(201);
    const config = await data(create);
    expect(config.timeout).toBe(900000);

    const invalidCreate = await call(alice, 'POST', '/configs', {
      name: 'Too slow',
      provider: 'custom',
      baseUrl: 'http://localhost:9/v1',
      apiKey: 'sk-x',
      model: 'gpt-5',
      timeout: 2_147_483_648
    });
    expect(invalidCreate.status).toBe(400);
    const invalidCreateBody = await json(invalidCreate);
    expect(invalidCreateBody.message).toBe('timeout: debe ser como máximo 2.147.483.647');
    expect(invalidCreateBody.issues).toContainEqual({
      field: 'timeout',
      message: 'debe ser como máximo 2.147.483.647'
    });

    expect(
      (
        await call(alice, 'PATCH', `/configs/${config.id}`, {
          timeout: 1_800_000,
          retryAttempts: 0,
          provider: 'openai'
        })
      ).status
    ).toBe(200);
    expect(
      db
        .prepare('SELECT timeout, retry_attempts, provider FROM ai_configs WHERE id = ?')
        .get(config.id)
    ).toEqual({ timeout: 1_800_000, retry_attempts: 0, provider: 'openai' });
    expect(
      (await call(alice, 'PATCH', `/configs/${config.id}`, { timeout: 2_147_483_648 })).status
    ).toBe(400);

    stubDelProveedor('{"status":"ok","message":"conexión establecida"}');
    const validTest = await call(alice, 'POST', '/test-connection', {
      baseUrl: 'http://localhost:9',
      apiKey: 'sk-x',
      model: 'gpt-5',
      timeout: 1_800_000
    });
    expect(validTest.status).toBe(200);

    const invalidTest = await call(alice, 'POST', '/test-connection', {
      baseUrl: 'http://localhost:9',
      apiKey: 'sk-x',
      model: 'gpt-5',
      timeout: 2_147_483_648
    });
    expect(invalidTest.status).toBe(400);
    for (const timeout of [0, -1, 1.5]) {
      const invalidTimeout = await call(alice, 'POST', '/test-connection', {
        baseUrl: 'http://localhost:9',
        apiKey: 'sk-x',
        model: 'gpt-5',
        timeout
      });
      expect(invalidTimeout.status).toBe(400);
    }

    const oneMillisecondTest = await call(alice, 'POST', '/test-connection', {
      baseUrl: 'http://localhost:9',
      apiKey: 'sk-x',
      model: 'gpt-5',
      timeout: 1
    });
    expect(oneMillisecondTest.status).toBe(200);
  });

  it('persiste el estado antes del proveedor, deduplica pruebas activas y devuelve 202', async () => {
    const config = await crearConfig(alice, 'Slow provider');
    let releaseProvider!: (response: Response) => void;
    let markProviderStarted!: () => void;
    let providerCalls = 0;
    const providerStarted = new Promise<void>((resolve) => (markProviderStarted = resolve));
    const providerResponse = new Promise<Response>((resolve) => (releaseProvider = resolve));
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        providerCalls += 1;
        markProviderStarted();
        return providerResponse;
      }) as unknown as typeof fetch
    );

    const successfulResponse = () =>
      new Response(
        JSON.stringify({
          id: 'resp_1234567',
          status: 'completed',
          output: [
            {
              type: 'message',
              content: [
                {
                  type: 'output_text',
                  text: '{"status":"ok","message":"conexión establecida"}'
                }
              ]
            }
          ]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );

    try {
      const responses = await Promise.all([
        call(alice, 'POST', '/test-connection', { configId: config.id }),
        call(alice, 'POST', '/test-connection', { configId: config.id })
      ]);
      expect(responses.map((response) => response.status)).toEqual([202, 202]);
      for (const response of responses) {
        expect(await data(response)).toMatchObject({ status: 'testing', configId: config.id });
      }

      const initial = db
        .prepare(
          'SELECT test_status, test_error, test_started_at, test_latency_ms FROM ai_configs WHERE id = ?'
        )
        .get(config.id) as {
        test_status: string | null;
        test_error: string | null;
        test_started_at: string | null;
        test_latency_ms: number | null;
      };
      expect(initial).toMatchObject({
        test_status: 'testing',
        test_error: null,
        test_latency_ms: null
      });
      expect(initial.test_started_at).toBeTruthy();

      const refreshedConfig = (await data(await call(alice, 'GET', '/configs')))[0];
      expect(refreshedConfig).toMatchObject({
        id: config.id,
        testStatus: 'testing',
        testError: null,
        testLatencyMs: null
      });
      expect(refreshedConfig.testStartedAt).toBeTruthy();
      expect(refreshedConfig).not.toHaveProperty('apiKey');
      expect(refreshedConfig).not.toHaveProperty('api_key');

      await providerStarted;
      const repeated = await call(alice, 'POST', '/test-connection', { configId: config.id });
      expect(repeated.status).toBe(202);
      expect(await data(repeated)).toMatchObject({ status: 'testing', configId: config.id });
      expect(providerCalls).toBe(1);
      expect(
        (
          db
            .prepare(
              "SELECT COUNT(*) AS n FROM ai_jobs WHERE config_id = ? AND kind = 'connection_test'"
            )
            .get(config.id) as { n: number }
        ).n
      ).toBe(1);
    } finally {
      releaseProvider(successfulResponse());
    }

    await vi.waitFor(() => {
      const final = db
        .prepare(
          'SELECT test_status, test_error, test_started_at, test_latency_ms FROM ai_configs WHERE id = ?'
        )
        .get(config.id) as {
        test_status: string | null;
        test_error: string | null;
        test_started_at: string | null;
        test_latency_ms: number | null;
      };
      expect(final).toMatchObject({
        test_status: 'success',
        test_error: null,
        test_started_at: null
      });
      expect(typeof final.test_latency_ms).toBe('number');
    });
    expect(providerCalls).toBe(1);
    const completedConfig = (await data(await call(alice, 'GET', '/configs')))[0];
    expect(completedConfig.testStatus).toBe('success');
    expect(completedConfig.testLatencyMs).toEqual(expect.any(Number));
    expect(completedConfig.testStartedAt).toBeNull();
  });

  it('no inicia una prueba para una configuración fuera del scope del usuario', async () => {
    const other = await makeUser('other-ai-owner@test.local');
    const otherConfig = await crearConfig(other, 'Private provider');
    const response = await call(alice, 'POST', '/test-connection', { configId: otherConfig.id });

    expect(response.status).toBe(404);
    expect(
      await db.prepare('SELECT test_status FROM ai_configs WHERE id = ?').get(otherConfig.id)
    ).toEqual({ test_status: null });
  });

  it('persiste un fallo terminal sin guardar credenciales repetidas por el proveedor', async () => {
    const config = await crearConfig(alice, 'Local');
    const secret = 'fixture-secret-not-to-persist';
    db.prepare('UPDATE ai_configs SET api_key = ? WHERE id = ?').run(secret, config.id);
    vi.stubGlobal(
      'fetch',
      (async () => new Response(`Invalid API key: ${secret}`, { status: 401 })) as typeof fetch
    );

    const response = await call(alice, 'POST', '/test-connection', { configId: config.id });
    expect(response.status).toBe(202);
    const responseText = await response.text();
    expect(responseText).toContain('testing');
    expect(responseText).not.toContain(secret);

    await vi.waitFor(() => {
      const row = db
        .prepare('SELECT test_status, test_error, test_latency_ms FROM ai_configs WHERE id = ?')
        .get(config.id) as {
        test_status: string | null;
        test_error: string | null;
        test_latency_ms: number | null;
      };
      expect(row.test_status).toBe('failed');
      expect(row.test_error).toBe(
        'No se pudo completar la prueba de conexión. Revisa URL, modelo y credenciales.'
      );
      expect(row.test_error).not.toContain(secret);
      expect(typeof row.test_latency_ms).toBe('number');
    });
  });

  it('recovery de la cola libera el estado testing interrumpido', async () => {
    const config = await crearConfig(alice, 'Interrupted provider');
    db.prepare("UPDATE ai_configs SET test_status = 'testing', test_error = NULL WHERE id = ?").run(
      config.id
    );

    const { barrerArranque } = await import('../utils/ticket-queue.js');
    barrerArranque(db);

    const state = db
      .prepare('SELECT test_status, test_error FROM ai_configs WHERE id = ?')
      .get(config.id) as { test_status: string; test_error: string };
    expect(state.test_status).toBe('failed');
    expect(state.test_error).toMatch(/interrump/i);
  });

  it('prueba el formulario sin guardar y no persiste su configuración', async () => {
    stubDelProveedor('{"status":"ok","message":"conexión establecida"}');

    const response = await call(alice, 'POST', '/test-connection', {
      baseUrl: 'http://localhost:9',
      apiKey: 'sk-x',
      model: 'gpt-5'
    });
    expect(response.status).toBe(200);
    expect((await data(response)).success).toBe(true);
    expect((db.prepare('SELECT COUNT(*) AS n FROM ai_configs').get() as { n: number }).n).toBe(0);
  });

  it('devuelve un error seguro si falla el proveedor al probar desde el formulario', async () => {
    const secret = 'fixture-error-secret';
    vi.stubGlobal('fetch', (async () => {
      throw new Error(`provider failure containing ${secret}`);
    }) as typeof fetch);

    const response = await call(alice, 'POST', '/test-connection', {
      baseUrl: 'http://localhost:9',
      apiKey: secret,
      model: 'gpt-5'
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('No se pudo conectar con el proveedor');
    expect(text).not.toContain(secret);
  });

  it('sin configId ni datos de formulario no hay prueba que hacer', async () => {
    const response = await call(alice, 'POST', '/test-connection', {});
    expect(response.status).toBe(400);
  });
});
const recetaGenerada = {
  name: 'Lentejas de prueba',
  description: 'Una receta determinista de prueba.',
  difficulty: 'easy',
  cuisine: 'Mediterránea',
  totalTime: 30,
  prepTime: 10,
  cookTime: 20,
  restTime: null,
  baseServings: 1,
  calories: 420,
  ingredients: [
    {
      name: 'lentejas',
      quantity: 200,
      unit: 'g',
      preparation: '',
      isOptional: false,
      substitutes: [],
      notes: ''
    }
  ],
  utensils: ['Olla'],
  guidance: {
    appliances: ['Cocina de gas'],
    parallelTasks: ['Lavar y cortar las verduras mientras hierve el caldo.'],
    tipsAndVariations: ['Añadir pimentón fuera del fuego para que no se queme.'],
    batchCookingWarning: null
  },
  instructionsByLevel: {
    basic: [
      {
        stepNumber: 1,
        instruction: 'Cocer las lentejas.',
        duration: 20,
        temperature: null,
        timerRequired: true,
        timerDuration: 20,
        tips: '',
        warning: '',
        illustration: null
      }
    ],
    intermediate: [
      {
        stepNumber: 1,
        instruction: 'Sofreír y cocer las lentejas hasta que estén tiernas.',
        duration: 20,
        temperature: null,
        timerRequired: true,
        timerDuration: 20,
        tips: '',
        warning: '',
        illustration: null
      }
    ],
    expert: [
      {
        stepNumber: 1,
        instruction: 'Sofreír a fuego medio y cocer a hervor suave hasta textura al dente.',
        duration: 20,
        temperature: null,
        timerRequired: true,
        timerDuration: 20,
        tips: '',
        warning: '',
        illustration: null
      }
    ]
  },
  nutrition: { calories: 420, protein: 24, carbs: 60, fat: 8, fiber: 14 },
  storage: {
    method: 'Refrigerar',
    duration: '3 días',
    reheatingInstructions: 'Calentar',
    container: null,
    freezingPossible: true,
    freezingDuration: '3 meses'
  },
  tags: ['vegetariana']
};

const recetaConInstruccionesPorNivel = {
  ...recetaGenerada,
  instructionsByLevel: {
    basic: recetaGenerada.instructionsByLevel.basic,
    intermediate: recetaGenerada.instructionsByLevel.intermediate.map((step) => ({
      ...step,
      instruction: 'Sofreír las verduras y cocer las lentejas con el caldo.'
    })),
    expert: recetaGenerada.instructionsByLevel.expert.map((step) => ({
      ...step,
      instruction: 'Sofreír a fuego medio y cocer a hervor suave hasta textura al dente.'
    }))
  }
};

function mealReplacementPayload(
  name: string,
  description: string,
  ingredients: string[],
  totalTime = 30
) {
  return {
    safe: true,
    recipe: {
      ...recetaGenerada,
      name,
      description,
      totalTime,
      ingredients: ingredients.map((ingredientName) => ({
        ...recetaGenerada.ingredients[0],
        name: ingredientName
      }))
    }
  };
}

const peticionGeneracion = {
  ingredients: [{ id: 'lentils', name: 'lentejas', quantity: 200, unit: 'g' }],
  utensils: [{ id: 'pot', name: 'Olla', available: true }],
  servings: 2,
  difficulty: 'easy',
  detailLevel: 'basic',
  dietaryRestrictions: ['vegetariana'],
  allergies: ['cacahuete'],
  preferences: ['picante'],
  cookingTime: { min: 20, max: 35 }
};

function stubRecipeProvider(
  responseForCall: (callIndex: number) => Response = () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify(recetaGenerada) } }] }),
      { status: 200 }
    )
) {
  const requests: Array<{ url: string; body: string }> = [];
  vi.stubGlobal('fetch', (async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    requests.push({ url: String(input), body: String(init?.body ?? '') });
    const body = JSON.parse(String(init?.body ?? '{}'));
    expect(new URL(String(input)).pathname).toMatch(/\/responses$/);
    expect(body.background).toBe(true);
    expect(body.store).toBe(true);
    expect(Array.isArray(body.input)).toBe(true);
    expect(body.text?.format).toBeDefined();

    const fixture = await responseForCall(requests.length);
    if (!fixture.ok) return fixture;
    const payload = (await fixture
      .clone()
      .json()
      .catch(() => null)) as any;
    if (typeof payload?.id === 'string' && Array.isArray(payload?.output)) return fixture;
    const text = payload?.choices?.[0]?.message?.content;
    return responsesFixture(typeof text === 'string' ? text : '', `resp_route_${requests.length}`);
  }) as typeof fetch);
  return requests;
}

function recipeCount(): number {
  return (db.prepare('SELECT COUNT(*) AS count FROM recipes').get() as { count: number }).count;
}

function createMealForReplacement(
  userId: string,
  mealId: string,
  householdId: string | null = null
): void {
  const calendarId = `calendar-${mealId}`;
  db.prepare(
    `
    INSERT INTO weekly_calendars (id, household_id, user_id, week_start, week_end, goals)
    VALUES (?, ?, ?, '2026-10-05', '2026-10-11', '{}')
  `
  ).run(calendarId, householdId, userId);
  db.prepare(
    `
    INSERT INTO meals (id, calendar_id, date, meal_type, custom_meal, time, servings)
    VALUES (?, ?, '2026-10-07', 'dinner', 'Pasta con salsa', '20:00', 2)
  `
  ).run(mealId, calendarId);
}

describe('POST /generate-recipe y /generate-multiple-recipes', () => {
  it('rechaza restricciones estrictas sin verificador antes de llamar al proveedor', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider();

    for (const [path, body] of [
      ['/generate-recipe', { ...peticionGeneracion, allergies: ['fructosa'] }],
      ['/generate-multiple-recipes', { ...peticionGeneracion, count: 2, allergies: ['histamina'] }]
    ] as const) {
      const response = await call(alice, 'POST', path, body);
      expect(response.status).toBe(422);
      expect((await json(response)).code).toBe('UNSUPPORTED_STRICT_RESTRICTION');
    }

    expect(requests).toHaveLength(0);
  });

  it('instruye el idioma activo resuelto y evita forzar español cuando la app está en inglés', async () => {
    await crearConfig(alice, 'Proveedor de prueba', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/generate-recipe', peticionGeneracion, 'en');
    expect(response.status).toBe(200);
    const system = inputText(providerBodyView(requests[0].body), 0);
    const prompt = inputText(providerBodyView(requests[0].body), 1);

    expect(system).toContain('English (United Kingdom)');
    expect(prompt).toContain('English (United Kingdom)');
    expect(prompt).not.toContain('Responde siempre en español de España');
  });

  it('genera cantidades base para una ración y conserva en la respuesta el rendimiento normalizado', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/generate-recipe', {
      ...peticionGeneracion,
      servings: 4
    });
    const result = await json(response);
    const providerRequest = providerBodyView(requests[0].body);
    const prompt = inputText(providerRequest, 1);

    expect(response.status).toBe(200);
    expect(providerRequest.text.format.type).toBe('json_schema');
    expect(providerRequest.text.format.strict).toBe(true);
    expect(prompt).toContain('Raciones solicitadas para cocinar: 4');
    expect(prompt).toContain('rendimiento base de exactamente 1 ración');
    expect(prompt).toContain('cantidades de ingredientes por ración');
    expect(prompt).toContain('baseServings=1');
    expect(result.data).toMatchObject({
      baseServings: 1,
      ingredients: [{ name: 'lentejas', quantity: 200, unit: 'g' }],
      guidance: { batchCookingWarning: null }
    });
    expect(recipeCount()).toBe(0);
  });

  it('mantiene el nombre del plato al completar una receta desde una propuesta semanal', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/generate-recipe', {
      ...peticionGeneracion,
      recipeName: 'Lentejas estofadas con verduras'
    });
    const prompt = inputText(providerBodyView(requests[0].body), 1);

    expect(response.status).toBe(200);
    expect(prompt).toContain(
      'La receta solicitada debe desarrollar esta propuesta: Lentejas estofadas con verduras'
    );
    expect(recipeCount()).toBe(0);
  });

  it('rechaza una respuesta que no esté normalizada a una ración sin guardar nada', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [
              { message: { content: JSON.stringify({ ...recetaGenerada, baseServings: 4 }) } }
            ]
          }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/generate-recipe', {
      ...peticionGeneracion,
      servings: 4
    });

    expect(response.status).toBe(502);
    expect((await json(response)).success).toBe(false);
    expect(requests).toHaveLength(1);
    expect(recipeCount()).toBe(0);
  });

  it('uses the active household member count as the default recipe servings', async () => {
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'servings-house',
      'Casa de raciones',
      'SERVINGS1'
    );
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run('servings-house', alice.id);
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'admin', '{"settings":true}')`
    ).run('servings-admin-membership', 'servings-house', alice.id);
    for (const suffix of ['two', 'three']) {
      const member = await makeUser(`servings-${suffix}@test.local`);
      db.prepare(
        `INSERT INTO household_members (id, household_id, user_id, role, permissions)
         VALUES (?, ?, ?, 'member', '{}')`
      ).run(`servings-${suffix}-membership`, 'servings-house', member.id);
    }
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);

    const generated = { ...recetaGenerada, baseServings: 1 };
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify(generated) } }] }),
          { status: 200 }
        )
    );
    const request = { ...peticionGeneracion };
    delete (request as Partial<typeof peticionGeneracion>).servings;

    const response = await call(alice, 'POST', '/generate-recipe', request);
    const result = await json(response);
    const prompt = inputText(providerBodyView(requests[0].body), 1);

    expect(response.status).toBe(200);
    expect(result.data.baseServings).toBe(1);
    expect(prompt).toContain('Raciones solicitadas para cocinar: 3');
  });

  it('uses only selected active household tastes and ephemeral guest constraints', async () => {
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'participants-house',
      'Casa interna',
      'PARTICP1'
    );
    db.prepare('UPDATE users SET household_id = ?, preferences = ? WHERE id = ?').run(
      'participants-house',
      JSON.stringify({
        taste: { allergies: ['lactosa'], likes: ['calabacín'], notes: 'nota alice' }
      }),
      alice.id
    );
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'admin', '{"settings":true}')`
    ).run('participants-alice', 'participants-house', alice.id);
    const selected = await makeUser('selected-participant@test.local');
    db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(
      JSON.stringify({
        taste: { allergies: ['marisco'], likes: ['tomate'], notes: 'no enviar nota' }
      }),
      selected.id
    );
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'member', '{}')`
    ).run('participants-selected', 'participants-house', selected.id);
    const inactive = await makeUser('inactive-participant@test.local');
    db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(
      JSON.stringify({ taste: { allergies: ['anacardo'], likes: ['piña'] } }),
      inactive.id
    );
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions, is_active)
       VALUES (?, ?, ?, 'member', '{}', 0)`
    ).run('participants-inactive', 'participants-house', inactive.id);
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);

    const requests = stubRecipeProvider();
    const {
      servings: _legacyDefault,
      allergies: _legacyAllergies,
      ...request
    } = peticionGeneracion;
    const response = await call(alice, 'POST', '/generate-recipe', {
      ...request,
      householdMemberIds: ['participants-selected'],
      guests: [
        { allergies: ['huevo'], likes: ['lentejas'], notes: 'No usar correo ana@example.com' }
      ]
    });
    const result = await json(response);
    const prompt = inputText(providerBodyView(requests[0].body), 1);

    expect(response.status).toBe(200);
    expect(result.data.baseServings).toBe(1);
    expect(prompt).toContain('marisco');
    expect(prompt).toContain('tomate');
    expect(prompt).toContain('huevo');
    expect(prompt).toContain('lentejas');
    expect(prompt).not.toContain('lactosa');
    expect(prompt).not.toContain('anacardo');
    expect(prompt).not.toContain('nota alice');
    expect(prompt).not.toContain('no enviar nota');
    expect(prompt).not.toContain('alice@');
    expect(prompt).not.toContain('selected-participant@');
    expect(prompt).not.toContain('participants-selected');
    expect(prompt).not.toContain('ana@example.com');
  });

  it('rejects inactive or foreign member IDs before calling the recipe provider', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'invalid-participants-house',
      'Casa interna',
      'INVPART1'
    );
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(
      'invalid-participants-house',
      alice.id
    );
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'admin', '{}')`
    ).run('invalid-participants-alice', 'invalid-participants-house', alice.id);
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/generate-recipe', {
      ...peticionGeneracion,
      householdMemberIds: ['membership-from-another-house']
    });

    expect(response.status).toBe(400);
    expect((await json(response)).code).toBe('INVALID_HOUSEHOLD_MEMBER_SELECTION');
    expect(requests).toHaveLength(0);
    expect(recipeCount()).toBe(0);
  });

  it('does not return or save a generated recipe that conflicts with a selected allergy', async () => {
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'allergy-participants-house',
      'Casa interna',
      'ALLPART1'
    );
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(
      'allergy-participants-house',
      alice.id
    );
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'admin', '{"settings":true}')`
    ).run('allergy-participants-alice', 'allergy-participants-house', alice.id);
    db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(
      JSON.stringify({ taste: { allergies: ['cacahuete'] } }),
      alice.id
    );
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const conflictingRecipe = {
      ...recetaGenerada,
      ingredients: [
        {
          name: 'cacahuete',
          quantity: 30,
          unit: 'g',
          preparation: '',
          isOptional: false,
          substitutes: [],
          notes: ''
        }
      ]
    };
    stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify(conflictingRecipe) } }] })
        )
    );

    const response = await call(alice, 'POST', '/generate-recipe', {
      ...peticionGeneracion,
      householdMemberIds: ['allergy-participants-alice']
    });

    const result = await json(response);
    expect(response.status, JSON.stringify(result)).toBe(422);
    expect(result.code).toBe('PARTICIPANT_RESTRICTION_CONFLICT');
    expect(recipeCount()).toBe(0);
  });

  it('single rechaza la respuesta si falta un nivel de instrucciones', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    ...recetaGenerada,
                    instructionsByLevel: {
                      basic: recetaGenerada.instructionsByLevel.basic
                    }
                  })
                }
              }
            ]
          }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/generate-recipe', peticionGeneracion);
    const result = await json(response);

    expect(response.status).toBe(502);
    expect(result.success).toBe(false);
    expect(result).not.toHaveProperty('data');
    expect(requests).toHaveLength(1);
    expect(recipeCount()).toBe(0);
  });

  it('single devuelve todas las instrucciones y la selección inicial en una llamada', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(recetaConInstruccionesPorNivel) } }]
          }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/generate-recipe', peticionGeneracion);
    const result = await json(response);

    expect(response.status).toBe(200);
    expect(result.data.instructionsByLevel).toEqual(
      recetaConInstruccionesPorNivel.instructionsByLevel
    );
    expect(result.data.selectedDetailLevel).toBe('basic');
    expect(result.data).not.toHaveProperty('steps');
    expect(requests).toHaveLength(1);
    const prompt = inputText(providerBodyView(requests[0].body), 1);
    expect(prompt).toContain('genera SIEMPRE los tres niveles completos');
    expect(recipeCount()).toBe(0);
  });

  it('single devuelve un borrador con el prompt vigente y no crea filas', async () => {
    await crearConfig(alice, 'Proveedor de prueba', 'http://127.0.0.1:9/v1');
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/generate-recipe', peticionGeneracion);
    const result = await json(response);

    expect(response.status).toBe(200);
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject(recetaGenerada);
    expect(result.data).not.toHaveProperty('id');
    expect(recipeCount()).toBe(0);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('http://127.0.0.1:9/v1/responses');
    const providerBody = providerBodyView(requests[0].body);
    const prompt = inputText(providerBody, 1);
    expect(prompt).toContain('Ingredientes disponibles: 200 g de lentejas');
    expect(prompt).toContain('Utensilios disponibles: Olla');
    expect(prompt).toContain('Raciones solicitadas para cocinar: 2');
    expect(prompt).toContain('rendimiento base de exactamente 1 ración');
    expect(prompt).toContain('Dificultad: easy');
    expect(prompt).toContain('Nivel seleccionado al abrir la ficha: basic');
    expect(prompt).toContain('genera SIEMPRE los tres niveles completos');
    expect(prompt).toContain('Restricciones dietéticas: vegetariana');
    expect(prompt).toContain('Alergias: cacahuete');
    expect(prompt).toContain('Preferencias: picante');
    expect(prompt).toContain('Tiempo de cocción: entre 20 y 35 minutos');
    expect(prompt).toContain('español de España');
    expect(prompt).toContain('basic: pasos muy descriptivos');
    expect(prompt).toContain('El primer paso debe indicar qué ingredientes necesitan lavado');
    expect(prompt).toContain('si no hace falta lavar ninguno, indícalo expresamente');
    expect(prompt).toContain('freidora de aire/mini horno (máximo 200 °C)');
    expect(prompt).toContain('evita usarla si existe una alternativa razonable');
    expect(prompt).toContain('Instrucciones por nivel, todas completas y coherentes');
    expect(prompt).toContain('basic: pasos muy descriptivos');
    expect(prompt).toContain('intermediate: explicación equilibrada');
    expect(prompt).toContain('expert: instrucciones concisas y precisas');
    expect(prompt).toContain('Incluye tareas seguras que puedan hacerse en paralelo');
    expect(prompt).toContain(
      'consejos y variaciones concretos para mejorar sabor, textura o presentación'
    );
    expect(prompt).toContain('Estima kcal y macronutrientes por ración');
    expect(prompt).toContain('duración en frigorífico');
    expect(prompt).toContain('si admite congelación y recalentado');
    expect(prompt).toContain('nunca inventes URLs');
    expect(result.data.guidance).toEqual(recetaGenerada.guidance);
  });

  it('consume la salida final de Responses background tras polling y no usa Chat Completions', async () => {
    await crearConfig(alice, 'Proveedor de prueba', PROVIDER_BASE_URL, 0);
    const requests: Array<{ url: string; method: string; body: string; idempotencyKey: string }> =
      [];
    vi.stubGlobal('fetch', (async (
      input: string | URL | Request,
      init?: RequestInit
    ): Promise<Response> => {
      const url = String(input);
      const method = String(init?.method ?? 'GET').toUpperCase();
      requests.push({
        url,
        method,
        body: String(init?.body ?? ''),
        idempotencyKey: new Headers(init?.headers).get('Idempotency-Key') ?? ''
      });
      if (method === 'POST' && url.endsWith('/v1/responses')) {
        return responsesFixture('', 'resp_route_poll', 'queued');
      }
      if (method === 'GET' && url.endsWith('/v1/responses/resp_route_poll')) {
        return responsesFixture(JSON.stringify(recetaGenerada), 'resp_route_poll');
      }
      throw new Error(`Unexpected provider request: ${method} ${url}`);
    }) as typeof fetch);

    const response = await call(alice, 'POST', '/generate-recipe', peticionGeneracion);
    const result = await json(response);

    expect(response.status).toBe(200);
    expect(result.data).toMatchObject(recetaGenerada);
    expect(requests.map(({ method, url }) => [method, url])).toEqual([
      ['POST', `${PROVIDER_BASE_URL}/responses`],
      ['GET', `${PROVIDER_BASE_URL}/responses/resp_route_poll`]
    ]);
    const create = JSON.parse(requests[0].body);
    expect(create).toMatchObject({ model: 'gpt-5', background: true, store: true });
    expect(create.text.format).toMatchObject({ type: 'json_schema', strict: true });
    expect(requests[0].idempotencyKey).toMatch(/^hogaria-ai-/);
  });

  it('multiple genera exactamente las candidatas pedidas mediante el proveedor y no persiste ninguna', async () => {
    await crearConfig(alice, 'Proveedor de prueba', 'http://127.0.0.1:9/v1');
    const requests = stubRecipeProvider((callIndex) => {
      const recipe = {
        ...recetaGenerada,
        name: `Receta ${callIndex}`,
        ingredients: recetaGenerada.ingredients.map((ingredient) => ({
          ...ingredient,
          name: `ingrediente ${callIndex}`
        })),
        instructionsByLevel: {
          basic: recetaGenerada.instructionsByLevel.basic.map((step) => ({
            ...step,
            instruction: `Preparar receta ${callIndex} en versión basic.`
          })),
          intermediate: recetaGenerada.instructionsByLevel.intermediate.map((step) => ({
            ...step,
            instruction: `Preparar receta ${callIndex} en versión intermediate.`
          })),
          expert: recetaGenerada.instructionsByLevel.expert.map((step) => ({
            ...step,
            instruction: `Preparar receta ${callIndex} en versión expert.`
          }))
        }
      };
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(recipe) } }] }),
        { status: 200 }
      );
    });

    const response = await call(alice, 'POST', '/generate-multiple-recipes', {
      ...peticionGeneracion,
      count: 3
    });
    const result = await json(response);

    expect(response.status).toBe(200);
    expect(result.success).toBe(true);
    expect(result.data).toHaveLength(3);
    expect(result.data.map((recipe: { name: string }) => recipe.name)).toEqual([
      'Receta 1',
      'Receta 2',
      'Receta 3'
    ]);
    expect(requests).toHaveLength(3);
    expect(requests.every(({ url }) => url === 'http://127.0.0.1:9/v1/responses')).toBe(true);
    expect(recipeCount()).toBe(0);
  });

  it('multiple devuelve un borrador completo y utilizable con retries desactivados', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/generate-multiple-recipes', {
      ...peticionGeneracion,
      count: 1
    });
    const result = await json(response);

    expect(response.status).toBe(200);
    expect(result.success).toBe(true);
    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({
      name: recetaGenerada.name,
      description: recetaGenerada.description,
      difficulty: 'easy',
      totalTime: 30,
      prepTime: 10,
      cookTime: 20,
      baseServings: 1,
      ingredients: [{ name: 'lentejas', quantity: 200, unit: 'g' }],
      guidance: { batchCookingWarning: null },
      instructionsByLevel: recetaGenerada.instructionsByLevel
    });
    expect(requests).toHaveLength(1);
    expect(recipeCount()).toBe(0);
  });

  it('multiple comparte las raciones elegidas como contexto y devuelve cada candidata normalizada', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/generate-multiple-recipes', {
      ...peticionGeneracion,
      servings: 5,
      count: 1
    });
    const result = await json(response);
    const providerRequest = providerBodyView(requests[0].body);
    const prompt = inputText(providerRequest, 1);

    expect(response.status).toBe(200);
    expect(providerRequest.text.format.strict).toBe(true);
    expect(result.data).toHaveLength(1);
    expect(result.data.map((recipe: { baseServings: number }) => recipe.baseServings)).toEqual([1]);
    expect(
      result.data.map(
        (recipe: { ingredients: { quantity: number }[] }) => recipe.ingredients[0].quantity
      )
    ).toEqual([200]);
    expect(prompt).toContain('Raciones solicitadas para cocinar: 5');
    expect(prompt).toContain('cantidades de ingredientes por ración');
    expect(requests).toHaveLength(1);
    expect(recipeCount()).toBe(0);
  });

  it('valida y devuelve un aviso explícito de cocinar en tandas', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const warning = 'Dora la cebolla en tres tandas; amontonarla haría que soltara agua.';
    stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    ...recetaGenerada,
                    guidance: { ...recetaGenerada.guidance, batchCookingWarning: warning }
                  })
                }
              }
            ]
          }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/generate-recipe', {
      ...peticionGeneracion,
      servings: 6
    });
    const result = await json(response);

    expect(response.status).toBe(200);
    expect(result.data.guidance.batchCookingWarning).toBe(warning);
    expect(recipeCount()).toBe(0);
  });

  it('multiple rechaza un JSON insuficiente en lugar de devolver un candidato parcial', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ name: 'Solo el título' }) } }]
          }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/generate-multiple-recipes', {
      ...peticionGeneracion,
      count: 2
    });
    const result = await json(response);

    expect(response.status).toBe(502);
    expect(result.success).toBe(false);
    expect(result).not.toHaveProperty('data');
    expect(requests).toHaveLength(1);
    expect(recipeCount()).toBe(0);
  });

  it('multiple rechaza una receta duplicada por contenido aunque el título cambie', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(() => {
      const isSecondCall = requests.length !== 1;
      const recipe = {
        ...recetaGenerada,
        name: isSecondCall ? 'Guiso rústico de lentejas' : 'Lentejas mediterráneas',
        ingredients: [
          {
            ...recetaGenerada.ingredients[0],
            name: isSecondCall ? 'LÉNTEJAS' : 'lentejas'
          }
        ],
        instructionsByLevel: {
          basic: [
            {
              ...recetaGenerada.instructionsByLevel.basic[0],
              instruction: isSecondCall ? 'COCER las lentejas!!!' : 'Cocer las lentejas.'
            }
          ],
          intermediate: [
            {
              ...recetaGenerada.instructionsByLevel.intermediate[0],
              instruction: isSecondCall
                ? 'SOFREÍR y cocer las lentejas hasta que estén tiernas!!!'
                : 'Sofreír y cocer las lentejas hasta que estén tiernas.'
            }
          ],
          expert: [
            {
              ...recetaGenerada.instructionsByLevel.expert[0],
              instruction: isSecondCall
                ? 'SOFREÍR a fuego medio y cocer a hervor suave hasta textura al dente!!!'
                : 'Sofreír a fuego medio y cocer a hervor suave hasta textura al dente.'
            }
          ]
        }
      };
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(recipe) } }] }),
        { status: 200 }
      );
    });

    const response = await call(alice, 'POST', '/generate-multiple-recipes', {
      ...peticionGeneracion,
      count: 2
    });
    const result = await json(response);

    expect(response.status).toBe(502);
    expect(result.success).toBe(false);
    expect(result).not.toHaveProperty('data');
    expect(requests).toHaveLength(2);
    expect(recipeCount()).toBe(0);
  });

  it('multiple devuelve dos candidatas completas y distintas con una llamada por candidata', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider((callIndex) => {
      const recipe = {
        ...recetaGenerada,
        name: callIndex === 1 ? 'Lentejas mediterráneas' : 'Garbanzos al horno',
        ingredients: [
          {
            ...recetaGenerada.ingredients[0],
            name: callIndex === 1 ? 'lentejas' : 'garbanzos'
          },
          {
            ...recetaGenerada.ingredients[0],
            name: callIndex === 1 ? 'zanahoria' : 'calabacín'
          }
        ],
        instructionsByLevel: {
          basic: recetaGenerada.instructionsByLevel.basic.map((step) => ({
            ...step,
            instruction: callIndex === 1 ? 'Cocer las lentejas.' : 'Hornear los garbanzos.'
          })),
          intermediate: recetaGenerada.instructionsByLevel.intermediate.map((step) => ({
            ...step,
            instruction: callIndex === 1 ? 'Sofreír las lentejas.' : 'Dorar los garbanzos.'
          })),
          expert: recetaGenerada.instructionsByLevel.expert.map((step) => ({
            ...step,
            instruction:
              callIndex === 1
                ? 'Cocer las lentejas a hervor suave.'
                : 'Asar los garbanzos a temperatura controlada.'
          }))
        }
      };
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(recipe) } }] }),
        { status: 200 }
      );
    });

    const response = await call(alice, 'POST', '/generate-multiple-recipes', {
      ...peticionGeneracion,
      count: 2
    });
    const result = await json(response);

    expect(response.status).toBe(200);
    expect(result.success).toBe(true);
    expect(result.data).toHaveLength(2);
    expect(result.data[0].ingredients[0].name).toBe('lentejas');
    expect(result.data[1].ingredients[0].name).toBe('garbanzos');
    expect(result.data[0].instructionsByLevel.basic[0].instruction).not.toBe(
      result.data[1].instructionsByLevel.basic[0].instruction
    );
    expect(requests).toHaveLength(2);
    expect(recipeCount()).toBe(0);
  });

  it('un fallo del proveedor no se oculta como lista vacía ni éxito parcial', async () => {
    await crearConfig(alice, 'Proveedor de prueba', 'http://127.0.0.1:9/v1');
    const requests = stubRecipeProvider((callIndex) =>
      callIndex === 1
        ? new Response(
            JSON.stringify({ choices: [{ message: { content: JSON.stringify(recetaGenerada) } }] }),
            { status: 200 }
          )
        : new Response('provider unavailable', { status: 503 })
    );

    const response = await call(alice, 'POST', '/generate-multiple-recipes', {
      ...peticionGeneracion,
      count: 3
    });
    const result = await json(response);

    expect(response.status).toBe(502);
    expect(result.success).toBe(false);
    expect(result).not.toHaveProperty('data', []);
    expect(requests).toHaveLength(5);
    expect(recipeCount()).toBe(0);
  });

  it('single reporta el error del proveedor y no persiste una receta', async () => {
    await crearConfig(alice, 'Proveedor de prueba', 'http://127.0.0.1:9/v1');
    const requests = stubRecipeProvider(
      () => new Response('provider unavailable', { status: 503 })
    );

    const response = await call(alice, 'POST', '/generate-recipe', peticionGeneracion);
    const result = await json(response);

    expect(response.status).toBe(502);
    expect(result.success).toBe(false);
    expect(requests).toHaveLength(4);
    expect(recipeCount()).toBe(0);
  });

  it('multiple falla si el proveedor no produce ninguna candidata utilizable', async () => {
    await crearConfig(alice, 'Proveedor de prueba', 'http://127.0.0.1:9/v1');
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ ...recetaGenerada, name: ' ' }) } }]
          }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/generate-multiple-recipes', {
      ...peticionGeneracion,
      count: 3
    });
    const result = await json(response);

    expect(response.status).toBe(502);
    expect(result.success).toBe(false);
    expect(result.data ?? []).toHaveLength(0);
    expect(requests).toHaveLength(1);
    expect(recipeCount()).toBe(0);
  });

  it('una respuesta sin receta útil falla y no devuelve un borrador vacío', async () => {
    await crearConfig(alice, 'Proveedor de prueba', 'http://127.0.0.1:9/v1');
    stubRecipeProvider(
      () =>
        new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] }), { status: 200 })
    );

    const response = await call(alice, 'POST', '/generate-recipe', peticionGeneracion);
    const result = await json(response);

    expect(response.status).toBe(502);
    expect(result.success).toBe(false);
    expect(recipeCount()).toBe(0);
  });
});

describe('POST /replace-meal', () => {
  const guest = {
    allergies: ['cacahuete'],
    intolerances: ['lactosa'],
    diets: ['vegetariana'],
    likes: ['calabacín'],
    dislikes: ['cilantro'],
    notes: 'Sin picante; correo ana@example.test'
  };

  it('returns an ephemeral alternative, omits identifiers and leaves persistence to confirmation', async () => {
    await crearConfig(alice, 'Proveedor de reemplazo', 'http://127.0.0.1:9/v1', 0);
    createMealForReplacement(alice.id, 'replace-meal-safe');
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify(
                    mealReplacementPayload(
                      'Arroz de verduras',
                      'Una alternativa vegetal sencilla.',
                      ['arroz', 'calabacín', 'tomate']
                    )
                  )
                }
              }
            ]
          }),
          { status: 200 }
        )
    );

    const response = await call(
      alice,
      'POST',
      '/replace-meal',
      {
        mealId: 'replace-meal-safe',
        feedback: 'Prioriza recetas vegetarianas y fáciles de preparar.',
        currentRecipe: recetaGenerada,
        guests: [
          {
            ...guest,
            allergies: ['cacahuete; correo ana@example.test'],
            likes: ['calabacín; enlace https://example.test/perfil'],
            dislikes: ['cilantro; teléfono +34 600 123 456']
          }
        ]
      },
      'en'
    );
    const result = await json(response);
    const prompt = inputText(providerBodyView(requests[0].body), 1);
    const savedMeal = db
      .prepare('SELECT custom_meal FROM meals WHERE id = ?')
      .get('replace-meal-safe') as { custom_meal: string } | undefined;

    expect(response.status).toBe(200);
    expect(result.data.name).toBe('Arroz de verduras');
    expect(result.data.instructionsByLevel.expert).toHaveLength(1);
    expect(prompt).toContain('cacahuete');
    expect(prompt).toContain('English (United Kingdom)');
    expect(prompt).toContain('Prioriza recetas vegetarianas y fáciles de preparar.');
    expect(prompt).toContain('Receta borrador que se debe revisar');
    expect(prompt).toContain('"name":"Lentejas de prueba"');
    expect(prompt).toContain('lactosa');
    expect(prompt).toContain('vegetariana');
    expect(prompt).toContain('calabacín');
    expect(prompt).toContain('[dato omitido]');
    expect(prompt).not.toContain('ana@example.test');
    expect(prompt).not.toContain('https://example.test/perfil');
    expect(prompt).not.toContain('+34 600 123 456');
    expect(prompt).not.toContain(alice.id);
    expect(savedMeal?.custom_meal).toBe('Pasta con salsa');
  });

  it('accepts AI replacement text longer than the former character caps', async () => {
    const longText = 'x'.repeat(2_501);
    await crearConfig(alice, 'Proveedor de reemplazo', 'http://127.0.0.1:9/v1', 0);
    createMealForReplacement(alice.id, 'replace-meal-long-text');
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify(mealReplacementPayload(longText, longText, [longText]))
                }
              }
            ]
          }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/replace-meal', {
      mealId: 'replace-meal-long-text'
    });
    const result = await json(response);
    const body = providerBodyView(requests[0].body);

    expect(response.status).toBe(200);
    expect(result.data).toMatchObject({
      name: longText,
      description: longText,
      ingredients: [{ name: longText }]
    });
    expect(JSON.stringify(body.text.format.schema)).not.toContain('"maxLength"');
    expect(
      db.prepare('SELECT custom_meal FROM meals WHERE id = ?').get('replace-meal-long-text')
    ).toMatchObject({ custom_meal: 'Pasta con salsa' });
  });

  it('rejects an incomplete AI alternative and leaves the existing meal unchanged', async () => {
    await crearConfig(alice, 'Proveedor de reemplazo', 'http://127.0.0.1:9/v1', 0);
    createMealForReplacement(alice.id, 'replace-meal-incomplete');
    stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    safe: true,
                    recipe: { ...recetaGenerada, name: 'Crema de verduras', ingredients: [] }
                  })
                }
              }
            ]
          }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/replace-meal', {
      mealId: 'replace-meal-incomplete'
    });
    const body = await json(response);
    const savedMeal = db
      .prepare('SELECT custom_meal FROM meals WHERE id = ?')
      .get('replace-meal-incomplete') as { custom_meal: string } | undefined;

    expect(response.status).toBe(502);
    expect(body.code).toBe('INVALID_AI_RESULT');
    expect(savedMeal?.custom_meal).toBe('Pasta con salsa');
  });

  it('honors an explicit no-safe-alternative response without changing the existing meal', async () => {
    await crearConfig(alice, 'Proveedor de reemplazo', 'http://127.0.0.1:9/v1', 0);
    createMealForReplacement(alice.id, 'replace-meal-no-safe-alternative');
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    safe: false,
                    recipe: null
                  })
                }
              }
            ]
          }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/replace-meal', {
      mealId: 'replace-meal-no-safe-alternative',
      guests: [guest]
    });
    const body = await json(response);
    const savedMeal = db
      .prepare('SELECT custom_meal FROM meals WHERE id = ?')
      .get('replace-meal-no-safe-alternative') as { custom_meal: string } | undefined;

    expect(response.status).toBe(422);
    expect(body.code).toBe('NO_SAFE_ALTERNATIVE');
    expect(requests).toHaveLength(1);
    expect(savedMeal?.custom_meal).toBe('Pasta con salsa');
  });

  it('applies plural goals and only the selected household members preferences to the prompt', async () => {
    selectHousehold(alice, 'replan-house', { settings: true });
    await crearConfig(alice, 'Proveedor de reemplazo', 'http://127.0.0.1:9/v1', 0);
    const otherMember = await makeUser(
      `replan-other-${Math.random().toString(36).slice(2)}@test.local`
    );
    addMembership(otherMember, 'replan-house', { settings: false });
    db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(
      JSON.stringify({ taste: { allergies: ['huevo'], likes: ['lentejas'] } }),
      alice.id
    );
    db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(
      JSON.stringify({ taste: { allergies: ['nuez'], likes: ['champiñones'] } }),
      otherMember.id
    );
    createMealForReplacement(alice.id, 'replace-meal-goals', 'replan-house');
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify(
                    mealReplacementPayload(
                      'Lentejas con verduras',
                      'Un plato de cuchara.',
                      ['lentejas', 'zanahoria'],
                      35
                    )
                  )
                }
              }
            ]
          }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/replace-meal', {
      mealId: 'replace-meal-goals',
      householdMemberIds: [`member-replan-house-${alice.id}`],
      goals: {
        types: ['weight-loss', 'custom'],
        caloriesTarget: 1700,
        customInstructions: 'Prioriza platos saciantes con legumbres.'
      }
    });
    const prompt = inputText(providerBodyView(requests[0].body), 1);

    expect(response.status).toBe(200);
    expect(prompt).toContain('weight-loss');
    expect(prompt).toContain('1700');
    expect(prompt).toContain('Prioriza platos saciantes con legumbres.');
    expect(prompt).toContain('huevo');
    expect(prompt).not.toContain('nuez');
    expect(prompt).not.toContain(otherMember.id);
  });

  it('rejects a member from another household without contacting the provider', async () => {
    selectHousehold(alice, 'replan-house-a', { settings: true });
    const other = await makeUser(
      `replan-foreign-${Math.random().toString(36).slice(2)}@test.local`
    );
    selectHousehold(other, 'replan-house-b', { settings: true });
    createMealForReplacement(alice.id, 'replace-meal-foreign-member', 'replan-house-a');
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/replace-meal', {
      mealId: 'replace-meal-foreign-member',
      householdMemberIds: [`member-replan-house-b-${other.id}`]
    });

    expect(response.status).toBe(400);
    expect(requests).toHaveLength(0);
  });

  it('rejects guest identifiers and never calls the provider for an invalid request', async () => {
    await crearConfig(alice, 'Proveedor de reemplazo', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider();
    const response = await call(alice, 'POST', '/replace-meal', {
      mealId: 'some-meal',
      guests: [{ ...guest, name: 'Ana' }]
    });

    expect(response.status).toBe(400);
    expect(requests).toHaveLength(0);
  });

  it('rejects an unverified strict restriction before contacting the provider', async () => {
    await crearConfig(alice, 'Proveedor de reemplazo', 'http://127.0.0.1:9/v1', 0);
    createMealForReplacement(alice.id, 'replace-meal-unsupported');
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/replace-meal', {
      mealId: 'replace-meal-unsupported',
      guests: [{ ...guest, allergies: ['fructosa'] }]
    });

    expect(response.status).toBe(422);
    expect((await json(response)).code).toBe('UNSUPPORTED_STRICT_RESTRICTION');
    expect(requests).toHaveLength(0);
  });

  it('fails closed if the generated ingredient list contradicts an intolerance', async () => {
    await crearConfig(alice, 'Proveedor de reemplazo', 'http://127.0.0.1:9/v1', 0);
    createMealForReplacement(alice.id, 'replace-meal-unsafe');
    stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify(
                    mealReplacementPayload(
                      'Puré cremoso',
                      'Una alternativa sencilla.',
                      ['patata', 'leche'],
                      25
                    )
                  )
                }
              }
            ]
          }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/replace-meal', {
      mealId: 'replace-meal-unsafe',
      guests: [guest]
    });
    const body = await json(response);
    const savedMeal = db
      .prepare('SELECT custom_meal FROM meals WHERE id = ?')
      .get('replace-meal-unsafe') as { custom_meal: string } | undefined;

    expect(response.status).toBe(422);
    expect(body.code).toBe('NO_SAFE_ALTERNATIVE');
    expect(savedMeal?.custom_meal).toBe('Pasta con salsa');
  });

  it('does not disclose another user’s meal', async () => {
    const bob = await makeUser(`replace-bob-${Math.random().toString(36).slice(2)}@test.local`);
    createMealForReplacement(bob.id, 'replace-meal-private');
    await crearConfig(alice, 'Proveedor de reemplazo', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/replace-meal', { mealId: 'replace-meal-private' });

    expect(response.status).toBe(404);
    expect(requests).toHaveLength(0);
  });

  it('does not use the active home provider to replan a meal belonging to another home', async () => {
    selectHousehold(alice, 'replan-active-home', { settings: true });
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'replan-other-home',
      'Otra casa',
      'invite-replan-other'
    );
    addMembership(alice, 'replan-other-home', { settings: false });
    db.prepare(
      `
      INSERT INTO weekly_calendars (id, household_id, user_id, week_start, week_end, goals)
      VALUES ('calendar-other-home-meal', 'replan-other-home', ?, '2026-10-05', '2026-10-11', '{}')
    `
    ).run(alice.id);
    db.prepare(
      `
      INSERT INTO meals (id, calendar_id, date, meal_type, custom_meal, time, servings)
      VALUES ('meal-other-home', 'calendar-other-home-meal', '2026-10-07', 'dinner', 'Cena privada', '20:00', 2)
    `
    ).run();
    await crearConfig(alice, 'Proveedor hogar activo', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/replace-meal', { mealId: 'meal-other-home' });

    expect(response.status).toBe(404);
    expect((await json(response)).code).toBe('MEAL_NOT_FOUND');
    expect(requests).toHaveLength(0);
  });
});

describe('POST /calendar-meals/:mealId/recipe', () => {
  it('genera una receta canónica en background y la enlaza a la misma comida personal', async () => {
    createMealForReplacement(alice.id, 'calendar-recipe-meal');
    db.prepare('UPDATE meals SET notes = ? WHERE id = ?').run(
      'Ingredientes: tomate, arroz',
      'calendar-recipe-meal'
    );
    await crearConfig(alice, 'Proveedor de planificación', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(() =>
      responsesFixture(JSON.stringify(recetaGenerada), 'resp_calendar_recipe')
    );

    const response = await call(alice, 'POST', '/calendar-meals/calendar-recipe-meal/recipe');
    const result = await json(response);

    expect(response.status).toBe(200);
    expect(result).toMatchObject({
      success: true,
      data: {
        mealId: 'calendar-recipe-meal',
        recipeId: expect.any(String),
        reused: false
      }
    });
    expect(requests).toHaveLength(1);
    const providerBody = providerBodyView(requests[0].body);
    expect(providerBody.background).toBe(true);
    expect(providerBody.text.format).toMatchObject({ name: 'generated_recipe', strict: true });
    expect(inputText(providerBody, 1)).toContain('Pasta con salsa');
    expect(inputText(providerBody, 1)).toContain('Ingredientes: tomate, arroz');

    const savedMeal = db
      .prepare('SELECT recipe_id, custom_meal, notes FROM meals WHERE id = ?')
      .get('calendar-recipe-meal') as {
      recipe_id: string | null;
      custom_meal: string;
      notes: string | null;
    };
    expect(savedMeal).toMatchObject({
      recipe_id: result.data.recipeId,
      custom_meal: 'Pasta con salsa',
      notes: 'Ingredientes: tomate, arroz'
    });
    const savedRecipe = db
      .prepare('SELECT author, author_id, is_public, steps FROM recipes WHERE id = ?')
      .get(savedMeal.recipe_id) as {
      author: string;
      author_id: string;
      is_public: number;
      steps: string;
    };
    expect(savedRecipe).toMatchObject({
      author: 'ai',
      author_id: alice.id,
      is_public: 0,
      steps: JSON.stringify(recetaGenerada.instructionsByLevel)
    });
    expect(db.prepare("SELECT kind, status FROM ai_jobs WHERE kind = 'weekly_plan'").get()).toEqual(
      { kind: 'weekly_plan', status: 'done' }
    );

    const repeated = await call(alice, 'POST', '/calendar-meals/calendar-recipe-meal/recipe');
    expect(repeated.status).toBe(200);
    expect(await json(repeated)).toMatchObject({
      success: true,
      data: { mealId: 'calendar-recipe-meal', recipeId: result.data.recipeId, reused: true }
    });
    expect(requests).toHaveLength(1);
    expect(db.prepare('SELECT COUNT(*) AS count FROM recipes').get()).toEqual({ count: 1 });
  });

  it('reutiliza una sola receta si dos solicitudes cocinan la misma comida a la vez', async () => {
    createMealForReplacement(alice.id, 'calendar-recipe-concurrent');
    await crearConfig(alice, 'Proveedor de planificación', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(() =>
      responsesFixture(JSON.stringify(recetaGenerada), 'resp_calendar_recipe_concurrent')
    );

    const responses = await Promise.all([
      call(alice, 'POST', '/calendar-meals/calendar-recipe-concurrent/recipe'),
      call(alice, 'POST', '/calendar-meals/calendar-recipe-concurrent/recipe')
    ]);
    const results = await Promise.all(responses.map(json));

    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(results.every((result) => result.success)).toBe(true);
    expect(new Set(results.map((result) => result.data.recipeId)).size).toBe(1);
    expect(results.map((result) => result.data.reused).sort()).toEqual([false, true]);
    expect(requests).toHaveLength(2);
    expect(recipeCount()).toBe(1);
    expect(
      db
        .prepare(
          'SELECT COUNT(*) AS count FROM recipes WHERE id NOT IN (SELECT recipe_id FROM meals WHERE recipe_id IS NOT NULL)'
        )
        .get()
    ).toEqual({ count: 0 });
  });

  it('rechaza una respuesta canónica incompleta sin modificar ni enlazar la comida', async () => {
    createMealForReplacement(alice.id, 'calendar-recipe-incomplete');
    await crearConfig(alice, 'Proveedor de planificación', 'http://127.0.0.1:9/v1', 0);
    const incomplete = {
      ...recetaGenerada,
      instructionsByLevel: { ...recetaGenerada.instructionsByLevel }
    };
    delete (incomplete.instructionsByLevel as Partial<typeof recetaGenerada.instructionsByLevel>)
      .expert;
    const requests = stubRecipeProvider(() => responsesFixture(JSON.stringify(incomplete)));

    const response = await call(alice, 'POST', '/calendar-meals/calendar-recipe-incomplete/recipe');

    expect(response.status).toBe(502);
    expect((await json(response)).code).toBe('INVALID_AI_RESULT');
    expect(requests).toHaveLength(1);
    expect(db.prepare('SELECT COUNT(*) AS count FROM recipes').get()).toEqual({ count: 0 });
    expect(
      db
        .prepare('SELECT recipe_id, custom_meal FROM meals WHERE id = ?')
        .get('calendar-recipe-incomplete')
    ).toEqual({ recipe_id: null, custom_meal: 'Pasta con salsa' });
  });

  it('rechaza JSON malformado sin escrituras parciales', async () => {
    createMealForReplacement(alice.id, 'calendar-recipe-malformed');
    await crearConfig(alice, 'Proveedor de planificación', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(() => responsesFixture('no es JSON'));

    const response = await call(alice, 'POST', '/calendar-meals/calendar-recipe-malformed/recipe');

    expect(response.status).toBe(502);
    expect((await json(response)).code).toBe('INVALID_AI_RESULT');
    expect(requests).toHaveLength(1);
    expect(db.prepare('SELECT COUNT(*) AS count FROM recipes').get()).toEqual({ count: 0 });
    expect(
      db.prepare('SELECT recipe_id FROM meals WHERE id = ?').get('calendar-recipe-malformed')
    ).toEqual({ recipe_id: null });
  });

  it('revalida las alergias en ingredientes y sustitutos antes de persistir', async () => {
    createMealForReplacement(alice.id, 'calendar-recipe-allergy');
    db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(
      JSON.stringify({ taste: { allergies: ['huevo'] } }),
      alice.id
    );
    await crearConfig(alice, 'Proveedor de planificación', 'http://127.0.0.1:9/v1', 0);
    const conflicting = {
      ...recetaGenerada,
      ingredients: recetaGenerada.ingredients.map((ingredient, index) =>
        index === 0 ? { ...ingredient, substitutes: ['huevo'] } : ingredient
      )
    };
    const requests = stubRecipeProvider(() => responsesFixture(JSON.stringify(conflicting)));

    const response = await call(alice, 'POST', '/calendar-meals/calendar-recipe-allergy/recipe');

    expect(response.status).toBe(422);
    expect((await json(response)).code).toBe('PARTICIPANT_RESTRICTION_CONFLICT');
    expect(requests).toHaveLength(1);
    expect(db.prepare('SELECT COUNT(*) AS count FROM recipes').get()).toEqual({ count: 0 });
    expect(
      db.prepare('SELECT recipe_id FROM meals WHERE id = ?').get('calendar-recipe-allergy')
    ).toEqual({ recipe_id: null });
  });

  it('no revela comidas ajenas ni inicia una petición de IA', async () => {
    const bob = await makeUser('calendar-recipe-private@test.local');
    createMealForReplacement(bob.id, 'calendar-recipe-private');
    await crearConfig(alice, 'Proveedor de planificación', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/calendar-meals/calendar-recipe-private/recipe');

    expect(response.status).toBe(404);
    expect((await json(response)).code).toBe('MEAL_NOT_FOUND');
    expect(requests).toHaveLength(0);
  });

  it('mantiene el flujo de comidas compartidas fuera de la generación personal', async () => {
    createMealForReplacement(alice.id, 'calendar-recipe-shared');
    db.prepare('UPDATE meals SET source_proposal_id = ?, proposal_id = ? WHERE id = ?').run(
      'proposal:event',
      'proposal',
      'calendar-recipe-shared'
    );
    db.prepare('INSERT INTO meal_participants (meal_id, user_id) VALUES (?, ?)').run(
      'calendar-recipe-shared',
      alice.id
    );
    await crearConfig(alice, 'Proveedor de planificación', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/calendar-meals/calendar-recipe-shared/recipe');

    expect(response.status).toBe(404);
    expect((await json(response)).code).toBe('MEAL_NOT_FOUND');
    expect(requests).toHaveLength(0);
  });

  it('no envía ni genera una comida vacía', async () => {
    createMealForReplacement(alice.id, 'calendar-recipe-empty');
    db.prepare('UPDATE meals SET custom_meal = NULL, notes = NULL WHERE id = ?').run(
      'calendar-recipe-empty'
    );
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/calendar-meals/calendar-recipe-empty/recipe');

    expect(response.status).toBe(409);
    expect((await json(response)).code).toBe('MEAL_CONTENT_REQUIRED');
    expect(requests).toHaveLength(0);
  });

  it('rechaza restricciones no verificables antes de llamar al proveedor', async () => {
    createMealForReplacement(alice.id, 'calendar-recipe-unsupported');
    db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(
      JSON.stringify({ taste: { allergies: ['fructosa'] } }),
      alice.id
    );
    const requests = stubRecipeProvider();

    const response = await call(
      alice,
      'POST',
      '/calendar-meals/calendar-recipe-unsupported/recipe'
    );

    expect(response.status).toBe(422);
    expect((await json(response)).code).toBe('UNSUPPORTED_STRICT_RESTRICTION');
    expect(requests).toHaveLength(0);
  });

  it('si la comida cambia mientras responde IA, no guarda receta ni enlaza el resultado obsoleto', async () => {
    createMealForReplacement(alice.id, 'calendar-recipe-stale');
    await crearConfig(alice, 'Proveedor de planificación', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(() => {
      db.prepare('UPDATE meals SET custom_meal = ? WHERE id = ?').run(
        'Plato editado mientras carga',
        'calendar-recipe-stale'
      );
      return responsesFixture(JSON.stringify(recetaGenerada));
    });

    const response = await call(alice, 'POST', '/calendar-meals/calendar-recipe-stale/recipe');

    expect(response.status).toBe(409);
    expect((await json(response)).code).toBe('MEAL_CHANGED');
    expect(requests).toHaveLength(1);
    expect(db.prepare('SELECT COUNT(*) AS count FROM recipes').get()).toEqual({ count: 0 });
    expect(
      db
        .prepare('SELECT recipe_id, custom_meal FROM meals WHERE id = ?')
        .get('calendar-recipe-stale')
    ).toEqual({ recipe_id: null, custom_meal: 'Plato editado mientras carga' });
  });

  it('fija proveedor y preferencias al hogar inicial, y no persiste si se cambia de hogar durante IA', async () => {
    selectHousehold(alice, 'calendar-recipe-home-a', { settings: true });
    const homeAMember = await makeUser('calendar-recipe-home-a-member@test.local');
    addMembership(homeAMember, 'calendar-recipe-home-a', { settings: false });
    db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(
      JSON.stringify({ taste: { allergies: ['marisco'] } }),
      homeAMember.id
    );
    const providerA = await crearConfig(
      alice,
      'Proveedor hogar A',
      'http://127.0.0.1:9/home-a/v1',
      0
    );

    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'calendar-recipe-home-b',
      'Hogar B',
      'invite-calendar-recipe-home-b'
    );
    addMembership(alice, 'calendar-recipe-home-b', { settings: true });
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(
      'calendar-recipe-home-b',
      alice.id
    );
    const providerB = await crearConfig(
      alice,
      'Proveedor hogar B',
      'http://127.0.0.1:9/home-b/v1',
      0
    );
    expect(
      (await data(await call(alice, 'GET', '/function-providers'))).find(
        (assignment: any) => assignment.functionKey === 'planning'
      )
    ).toMatchObject({ configId: providerB.id });
    const { resolveAiParticipantContext } = await import('../utils/ai-participants.js');
    expect(
      resolveAiParticipantContext(db, alice.id, undefined, [], {
        householdId: 'calendar-recipe-home-a'
      }).prompt
    ).toContain('marisco');
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(
      'calendar-recipe-home-a',
      alice.id
    );
    createMealForReplacement(alice.id, 'calendar-recipe-home-a-meal', 'calendar-recipe-home-a');

    const requests = stubRecipeProvider(() => {
      db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(
        'calendar-recipe-home-b',
        alice.id
      );
      return responsesFixture(JSON.stringify(recetaGenerada));
    });

    const response = await call(
      alice,
      'POST',
      '/calendar-meals/calendar-recipe-home-a-meal/recipe'
    );

    expect(response.status).toBe(409);
    expect((await json(response)).code).toBe('HOUSEHOLD_CHANGED');
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toContain('/home-a/v1/responses');
    expect(requests[0].url).not.toContain('/home-b/');
    expect(inputText(providerBodyView(requests[0].body), 1)).toContain('marisco');
    expect(inputText(providerBodyView(requests[0].body), 1)).not.toContain('fructosa');
    expect(
      db
        .prepare('SELECT household_id, config_id, status FROM ai_jobs WHERE kind = ?')
        .get('weekly_plan')
    ).toMatchObject({
      household_id: 'calendar-recipe-home-a',
      config_id: providerA.id,
      status: 'done'
    });
    expect(providerB.id).not.toBe(providerA.id);
    expect(db.prepare('SELECT COUNT(*) AS count FROM recipes').get()).toEqual({ count: 0 });
    expect(
      db.prepare('SELECT recipe_id FROM meals WHERE id = ?').get('calendar-recipe-home-a-meal')
    ).toEqual({ recipe_id: null });
  });

  it('revierte la receta si falla el enlace de la comida dentro de la transacción', async () => {
    createMealForReplacement(alice.id, 'calendar-recipe-rollback');
    await crearConfig(alice, 'Proveedor de planificación', 'http://127.0.0.1:9/v1', 0);
    db.exec(`
      CREATE TRIGGER fail_calendar_recipe_link
      BEFORE UPDATE OF recipe_id ON meals
      WHEN NEW.id = 'calendar-recipe-rollback'
      BEGIN SELECT RAISE(ABORT, 'link failure'); END;
    `);
    stubRecipeProvider(() => responsesFixture(JSON.stringify(recetaGenerada)));

    try {
      const response = await call(alice, 'POST', '/calendar-meals/calendar-recipe-rollback/recipe');

      expect(response.status).toBe(500);
      expect(db.prepare('SELECT COUNT(*) AS count FROM recipes').get()).toEqual({ count: 0 });
      expect(
        db.prepare('SELECT recipe_id FROM meals WHERE id = ?').get('calendar-recipe-rollback')
      ).toEqual({ recipe_id: null });
    } finally {
      db.exec('DROP TRIGGER IF EXISTS fail_calendar_recipe_link');
    }
  });
});

describe('POST /recommendations y /plan-week', () => {
  it('can return a validated weekly-plan draft without persisting it', async () => {
    const plan = {
      days: [
        {
          date: '2026-10-12',
          meals: { lunch: { name: 'Garbanzos', ingredients: ['garbanzo'], time: 35 } },
          totalCalories: 620
        }
      ],
      shoppingList: ['garbanzo']
    };
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(() => responsesFixture(JSON.stringify(plan)));

    const response = await call(alice, 'POST', '/plan-week/preview', {
      startDate: '2026-10-12',
      endDate: '2026-10-12',
      goals: { type: 'balanced' },
      mealTypes: ['lunch']
    });

    expect(response.status, await response.clone().text()).toBe(200);
    expect(await data(response)).toEqual(plan);
    expect(requests).toHaveLength(1);
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM weekly_calendars WHERE user_id = ?').get(alice.id)
    ).toEqual({ count: 0 });
    expect(db.prepare('SELECT COUNT(*) AS count FROM meals').get()).toEqual({ count: 0 });
  });

  describe('sin alergias', () => {
    const lunch = (date: string, name = 'Garbanzos', time = 35) => ({
      date,
      meals: { lunch: { name, ingredients: time ? ['garbanzo'] : [], time } },
      totalCalories: 620
    });
    const askTwoDays = async (answers: string[]) => {
      await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
      const requests = stubRecipeProvider((index) =>
        responsesFixture(answers[Math.min(index, answers.length) - 1])
      );
      const response = await call(alice, 'POST', '/plan-week/preview', {
        startDate: '2026-10-12',
        endDate: '2026-10-13',
        goals: { type: 'balanced' },
        mealTypes: ['lunch']
      });
      return { requests, response };
    };
    const full = { days: [lunch('2026-10-12'), lunch('2026-10-13')], shoppingList: ['garbanzo'] };

    it.each([
      ['JSON roto', 'respuesta no parseable'],
      ['un día de menos', JSON.stringify({ ...full, days: full.days.slice(0, 1) })],
      ['ninguna comida', JSON.stringify({ days: [], shoppingList: [] })]
    ])('vuelve a pedir una propuesta con %s', async (_label, first) => {
      const { requests, response } = await askTwoDays([first, JSON.stringify(full)]);
      expect(response.status).toBe(200);
      expect(await data(response)).toEqual(full);
      expect(requests).toHaveLength(2);
      expect(inputText(providerBodyView(requests[1].body), 2)).toContain('le faltaban días');
    });

    it('descarta días repetidos o fuera del rango y ordena el resto sin otra petición', async () => {
      const { requests, response } = await askTwoDays([
        JSON.stringify({
          ...full,
          days: [
            lunch('2026-10-13'),
            lunch('2026-10-12'),
            lunch('2026-10-12', 'Repetido'),
            lunch('2026-11-01')
          ]
        })
      ]);
      expect(await data(response)).toEqual(full);
      expect(requests).toHaveLength(1);
    });

    it('deja vacío el hueco de una comida que se hace fuera', async () => {
      const { requests, response } = await askTwoDays([
        JSON.stringify({
          ...full,
          days: [lunch('2026-10-12'), lunch('2026-10-13', 'Comida fuera de casa', 0)]
        })
      ]);
      expect((await data(response)).days[1].meals.lunch).toEqual({
        name: '',
        ingredients: [],
        time: 0
      });
      expect(requests).toHaveLength(1);
    });

    it('entrega los días disponibles si el segundo intento sigue incompleto', async () => {
      const partial = { ...full, days: full.days.slice(0, 1) };
      const { requests, response } = await askTwoDays([JSON.stringify(partial)]);
      expect(await data(response)).toEqual(partial);
      expect(requests).toHaveLength(2);
    });

    it('responde INVALID_AI_RESULT si el segundo intento tampoco sirve', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { requests, response } = await askTwoDays(['respuesta no parseable']);
      expect(response.status).toBe(502);
      expect(await response.json()).toMatchObject({ code: 'INVALID_AI_RESULT' });
      expect(requests).toHaveLength(2);
    });
  });

  it('reintenta una propuesta con restricción alimentaria y devuelve la siguiente salida válida', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const conflictingPlan = {
      days: [
        {
          date: '2026-10-12',
          meals: { lunch: { name: 'Plato con huevo', ingredients: ['huevo'], time: 20 } },
          totalCalories: 500
        }
      ],
      shoppingList: []
    };
    const validPlan = {
      days: [
        {
          date: '2026-10-12',
          meals: { lunch: { name: 'Garbanzos', ingredients: ['garbanzo'], time: 35 } },
          totalCalories: 620
        }
      ],
      shoppingList: ['garbanzo']
    };
    const requests = stubRecipeProvider(
      (callIndex) =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify(callIndex === 1 ? conflictingPlan : validPlan)
                }
              }
            ]
          }),
          { status: 200 }
        )
    );
    const timeout = vi.spyOn(globalThis, 'setTimeout');

    const response = await call(alice, 'POST', '/plan-week/preview', {
      startDate: '2026-10-12',
      endDate: '2026-10-12',
      goals: { type: 'balanced' },
      mealTypes: ['lunch'],
      guests: [{ allergies: ['huevo'], intolerances: [], diets: [], likes: [], dislikes: [] }]
    });

    expect(response.status, await response.clone().text()).toBe(200);
    expect(await data(response)).toEqual(validPlan);
    expect(requests).toHaveLength(2);
    expect(providerBodyView(requests[0].body).text.format).toEqual(
      providerBodyView(requests[1].body).text.format
    );
    const correction = inputText(providerBodyView(requests[1].body), 2);
    expect(correction).toContain('restricciones alimentarias');
    expect(correction).not.toContain('Plato con huevo');
    expect(correction).not.toContain('huevo');
    expect(timeout.mock.calls.filter(([, delay]) => delay === 1000)).toHaveLength(1);
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM weekly_calendars WHERE user_id = ?').get(alice.id)
    ).toEqual({ count: 0 });
  });

  it('traduce un 413 del proveedor a un error explícito sin filtrar su mensaje', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    stubRecipeProvider(
      () => new Response(JSON.stringify({ error: 'Request too large' }), { status: 413 })
    );
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const response = await call(alice, 'POST', '/plan-week/preview', {
      startDate: '2026-10-12',
      endDate: '2026-10-12',
      goals: { type: 'balanced' },
      mealTypes: ['lunch']
    });

    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, code: 'AI_REQUEST_TOO_LARGE' });
    expect(JSON.stringify(body)).not.toContain('HTTP 413');
    expect(logged.mock.calls.flat().join(' ')).toContain('AI_REQUEST_TOO_LARGE');
  });

  it('traduce otros fallos del proveedor a 502 AI_PROVIDER_ERROR', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    stubRecipeProvider(
      () => new Response(JSON.stringify({ error: 'unavailable' }), { status: 503 })
    );
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const response = await call(alice, 'POST', '/plan-week/preview', {
      startDate: '2026-10-12',
      endDate: '2026-10-12',
      goals: { type: 'balanced' },
      mealTypes: ['lunch']
    });

    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ code: 'AI_PROVIDER_ERROR' });
  });

  it('no reintenta errores de proveedor como si fueran fallos de validación', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(
      () => new Response(JSON.stringify({ error: 'provider unavailable' }), { status: 503 })
    );
    const timeout = vi.spyOn(globalThis, 'setTimeout');

    const response = await call(alice, 'POST', '/plan-week/preview', {
      startDate: '2026-10-12',
      endDate: '2026-10-12',
      goals: { type: 'balanced' },
      mealTypes: ['lunch'],
      guests: [{ allergies: ['huevo'], intolerances: [], diets: [], likes: [], dislikes: [] }]
    });

    expect(response.status).not.toBe(200);
    expect(requests).toHaveLength(1);
    expect(timeout.mock.calls.filter(([, delay]) => delay === 1000)).toHaveLength(0);
  });

  it('reintenta JSON no parseable cuando hay restricciones estrictas', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const validPlan = {
      days: [
        {
          date: '2026-10-12',
          meals: { lunch: { name: 'Garbanzos', ingredients: ['garbanzo'], time: 35 } },
          totalCalories: 620
        }
      ],
      shoppingList: ['garbanzo']
    };
    const requests = stubRecipeProvider(
      (callIndex) =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: callIndex === 1 ? 'respuesta no parseable' : JSON.stringify(validPlan)
                }
              }
            ]
          }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/plan-week/preview', {
      startDate: '2026-10-12',
      endDate: '2026-10-12',
      goals: { type: 'balanced' },
      mealTypes: ['lunch'],
      guests: [{ allergies: ['huevo'], intolerances: [], diets: [], likes: [], dislikes: [] }]
    });

    expect(response.status, await response.clone().text()).toBe(200);
    expect(await data(response)).toEqual(validPlan);
    expect(requests).toHaveLength(2);
    expect(inputText(providerBodyView(requests[1].body), 2)).not.toContain(
      'respuesta no parseable'
    );
  });

  it('mantiene fijo el proveedor de un trabajo admitido si después cambia la asignación', async () => {
    const original = await crearConfig(
      alice,
      'Proveedor inicial',
      'http://127.0.0.1:9/first/v1',
      0
    );
    const next = await crearConfig(alice, 'Proveedor nuevo', 'http://127.0.0.1:9/second/v1', 0);
    let notifyStarted!: () => void;
    let finishProvider!: (response: Response) => void;
    const started = new Promise<void>((resolve) => (notifyStarted = resolve));
    const providerResponse = new Promise<Response>((resolve) => (finishProvider = resolve));
    const requests: string[] = [];
    vi.stubGlobal('fetch', (async (input: string | URL | Request): Promise<Response> => {
      requests.push(String(input));
      notifyStarted();
      return providerResponse;
    }) as typeof fetch);

    const pending = call(alice, 'POST', '/recommendations', { count: 1 });
    await started;
    await call(alice, 'PUT', '/function-providers/recipes', { configId: next.id });
    expect(
      db.prepare("SELECT config_id FROM ai_jobs WHERE kind = 'recommendations'").get()
    ).toEqual({
      config_id: original.id
    });

    finishProvider(responsesFixture('{"recommendations":[]}', 'resp_pinned_config'));
    expect((await pending).status).toBe(200);
    expect(requests).toEqual(['http://127.0.0.1:9/first/v1/responses']);
  });

  it('envía recomendaciones al proveedor asignado a recetas y no al asistente', async () => {
    const assistant = await crearConfig(alice, 'Asistente', 'http://127.0.0.1:9/assistant/v1', 0);
    const recipes = await crearConfig(alice, 'Recetas', 'http://127.0.0.1:9/recipes/v1', 0);
    const recommendations = [
      { name: 'Sopa', reason: 'Fixture sintético', ingredients: ['tomate'], estimatedTime: 10 }
    ];
    await call(alice, 'PUT', '/function-providers/recipes', { configId: recipes.id });
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ recommendations }) } }]
          }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/recommendations', {
      availableIngredients: ['tomate'],
      count: 1
    });

    expect(response.status).toBe(200);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('http://127.0.0.1:9/recipes/v1/responses');
    expect(
      db.prepare("SELECT config_id FROM ai_jobs WHERE kind = 'recommendations'").get()
    ).toEqual({ config_id: recipes.id });
    expect(requests[0].url).not.toContain(assistant.id);
  });

  it('rechaza intolerancias libres no verificables antes de llamar al proveedor o guardar', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/plan-week', {
      startDate: '2026-10-12',
      endDate: '2026-10-12',
      goals: { type: 'balanced' },
      mealTypes: ['lunch'],
      guests: [{ allergies: [], intolerances: ['histamina'], diets: [], likes: [], dislikes: [] }]
    });

    expect(response.status).toBe(422);
    expect((await json(response)).code).toBe('UNSUPPORTED_STRICT_RESTRICTION');
    expect(requests).toHaveLength(0);
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM weekly_calendars WHERE user_id = ?').get(alice.id)
    ).toEqual({ count: 0 });
  });

  it('devuelve recomendaciones usando comidas recientes, ingredientes y preferencias', async () => {
    const recommendations = [
      {
        name: 'Sopa de tomate',
        reason: 'Aprovecha lo disponible',
        ingredients: ['tomate'],
        estimatedTime: 20
      }
    ];
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ recommendations }) } }]
          }),
          { status: 200 }
        )
    );

    const response = await call(
      alice,
      'POST',
      '/recommendations',
      {
        recentMeals: [{ date: '2026-10-02', meal: 'Pasta', recipeId: 'pasta-1' }],
        availableIngredients: ['tomate'],
        householdPreferences: { likes: ['sopa'], dislikes: ['picante'], allergies: ['nuez'] },
        count: 1
      },
      'en'
    );
    const result = await json(response);

    expect(response.status).toBe(200);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(recommendations);
    expect(requests).toHaveLength(1);
    const prompt = inputText(providerBodyView(requests[0].body), 1);
    expect(prompt).toContain('2026-10-02: Pasta');
    expect(prompt).toContain('Ingredientes disponibles: tomate');
    expect(prompt).toContain('Likes=sopa, Dislikes=picante, Alergias=nuez');
    expect(prompt).toContain('English (United Kingdom)');
  });

  it('persiste el plan semanal solicitado y respeta solo las comidas elegidas', async () => {
    const plan = {
      days: [
        {
          date: '2026-10-05',
          meals: { dinner: { name: 'Cena QA', ingredients: ['Tomate'], time: 0 } },
          totalCalories: 180
        }
      ],
      shoppingList: ['Tomate']
    };
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }] }),
          { status: 200 }
        )
    );

    const response = await call(
      alice,
      'POST',
      '/plan-week',
      {
        startDate: '2026-10-05',
        endDate: '2026-10-05',
        goals: { type: 'balanced', caloriesTarget: 2000, customInstructions: 'Prioriza sencillez' },
        availableIngredients: ['Tomate'],
        mealTypes: ['dinner']
      },
      'en'
    );
    const result = await json(response);

    expect(response.status).toBe(200);
    expect(result.success).toBe(true);
    expect(result.data.days).toEqual(plan.days);
    expect(result.data.saved.created).toBe(1);
    expect(result.data.saved.skipped).toBe(0);
    expect(requests).toHaveLength(1);
    const prompt = inputText(providerBodyView(requests[0].body), 1);
    expect(prompt).toContain('Indicaciones del usuario (prioritarias): Prioriza sencillez');
    expect(prompt).toContain('Ingredientes disponibles: Tomate');
    expect(prompt).toContain('Planifica SOLO estas comidas: dinner');
    expect(prompt).toContain('English (United Kingdom)');
    expect(prompt).not.toContain('"breakfast":');

    const persisted = db
      .prepare(
        `SELECT m.date, m.meal_type, m.custom_meal, m.notes
         FROM meals m
         INNER JOIN weekly_calendars c ON c.id = m.calendar_id
         WHERE c.user_id = ?`
      )
      .get(alice.id) as
      { date: string; meal_type: string; custom_meal: string; notes: string } | undefined;
    expect(persisted).toEqual({
      date: '2026-10-05',
      meal_type: 'dinner',
      custom_meal: 'Cena QA',
      notes: 'Ingredientes: Tomate'
    });
  });

  it('rechaza preferencias de hogar falsificadas antes de llamar al proveedor o persistir', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/plan-week', {
      startDate: '2026-10-12',
      endDate: '2026-10-12',
      goals: { type: 'balanced' },
      mealTypes: ['lunch'],
      householdPreferences: {
        likes: ['forged-household-like'],
        dislikes: ['forged-household-dislike'],
        allergies: ['forged-household-allergy']
      }
    });

    expect(response.status).toBe(400);
    expect(requests).toHaveLength(0);
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM weekly_calendars WHERE user_id = ?').get(alice.id)
    ).toEqual({ count: 0 });
  });

  it('usa miembros activos como raciones al planificar y guardar una semana', async () => {
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'weekly-servings-house',
      'Casa de raciones',
      'WEEKSRV1'
    );
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(
      'weekly-servings-house',
      alice.id
    );
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'admin', '{"settings":true}')`
    ).run('weekly-servings-admin', 'weekly-servings-house', alice.id);
    for (const suffix of ['one', 'two']) {
      const user = await makeUser(`weekly-serving-${suffix}@test.local`);
      db.prepare(
        `INSERT INTO household_members (id, household_id, user_id, role, permissions)
         VALUES (?, ?, ?, 'member', '{}')`
      ).run(`weekly-serving-${suffix}`, 'weekly-servings-house', user.id);
    }
    const inactive = await makeUser('weekly-serving-inactive@test.local');
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions, is_active)
       VALUES (?, ?, ?, 'member', '{}', 0)`
    ).run('weekly-serving-inactive', 'weekly-servings-house', inactive.id);
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);

    const plan = {
      days: [
        { date: '2026-10-05', meals: { dinner: { name: 'Cena QA', ingredients: ['Tomate'] } } }
      ],
      shoppingList: []
    };
    const requests = stubRecipeProvider(
      () =>
        new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }] }))
    );

    const response = await call(alice, 'POST', '/plan-week', {
      startDate: '2026-10-05',
      endDate: '2026-10-05',
      goals: { type: 'balanced' },
      mealTypes: ['dinner']
    });
    const result = await json(response);
    const prompt = inputText(providerBodyView(requests[0].body), 1);
    const savedMeal = db
      .prepare(
        `SELECT m.servings FROM meals m
         JOIN weekly_calendars c ON c.id = m.calendar_id WHERE c.user_id = ?`
      )
      .get(alice.id) as { servings: number };

    expect(response.status).toBe(200);
    expect(prompt).toContain('Raciones por comida: 3');
    expect(result.data.saved.created).toBe(1);
    expect(savedMeal.servings).toBe(3);
  });

  it('planifica para miembros seleccionados e invitados sin persistir sus perfiles', async () => {
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'weekly-participants-house',
      'Casa interna',
      'WEEKPART1'
    );
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(
      'weekly-participants-house',
      alice.id
    );
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'admin', '{"settings":true}')`
    ).run('weekly-participants-alice', 'weekly-participants-house', alice.id);
    const selected = await makeUser('weekly-selected@test.local');
    db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(
      JSON.stringify({ taste: { allergies: ['sésamo'], likes: ['arroz'] } }),
      selected.id
    );
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'member', '{}')`
    ).run('weekly-participants-selected', 'weekly-participants-house', selected.id);
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const plan = {
      days: [
        {
          date: '2026-10-12',
          meals: { lunch: { name: 'Arroz con verduras', ingredients: ['arroz'], time: 30 } },
          totalCalories: 550
        }
      ],
      shoppingList: []
    };
    const requests = stubRecipeProvider(
      () =>
        new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }] }))
    );

    const response = await call(alice, 'POST', '/plan-week', {
      startDate: '2026-10-12',
      endDate: '2026-10-12',
      goals: { type: 'balanced' },
      mealTypes: ['lunch'],
      householdMemberIds: ['weekly-participants-selected'],
      guests: [{ allergies: ['huevo'], likes: ['lentejas'] }]
    });
    const result = await json(response);
    const prompt = inputText(providerBodyView(requests[0].body), 1);
    const calendar = db
      .prepare('SELECT goals FROM weekly_calendars WHERE user_id = ?')
      .get(alice.id) as {
      goals: string;
    };
    const savedMeal = db.prepare('SELECT servings FROM meals WHERE calendar_id = ?').get(
      (
        db.prepare('SELECT id FROM weekly_calendars WHERE user_id = ?').get(alice.id) as {
          id: string;
        }
      ).id
    ) as { servings: number };

    expect(response.status).toBe(200);
    expect(prompt).toContain('Raciones por comida: 2');
    expect(prompt).toContain('sésamo');
    expect(prompt).toContain('arroz');
    expect(prompt).toContain('huevo');
    expect(prompt).toContain('lentejas');
    expect(prompt).not.toContain('weekly-selected@');
    expect(prompt).not.toContain('weekly-participants-selected');
    expect(result.data.saved.created).toBe(1);
    expect(savedMeal.servings).toBe(2);
    expect(calendar.goals).not.toContain('huevo');
    expect(calendar.goals).not.toContain('lentejas');
  });

  it('rechaza un plan semanal que incluya ingredientes incompatibles y no lo persiste', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      'weekly-allergy-house',
      'Casa interna',
      'WEEKALG1'
    );
    db.prepare('UPDATE users SET household_id = ?, preferences = ? WHERE id = ?').run(
      'weekly-allergy-house',
      JSON.stringify({ taste: { allergies: ['huevo'] } }),
      alice.id
    );
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'admin', '{"settings":true}')`
    ).run('weekly-allergy-alice', 'weekly-allergy-house', alice.id);
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    days: [
                      {
                        date: '2026-10-12',
                        meals: { lunch: { name: 'Tortilla', ingredients: ['huevo'], time: 20 } },
                        totalCalories: 500
                      }
                    ],
                    shoppingList: []
                  })
                }
              }
            ]
          })
        )
    );

    const response = await call(alice, 'POST', '/plan-week', {
      startDate: '2026-10-12',
      endDate: '2026-10-12',
      goals: { type: 'balanced' },
      mealTypes: ['lunch'],
      householdMemberIds: ['weekly-allergy-alice']
    });

    expect(response.status).toBe(422);
    expect((await json(response)).code).toBe('PARTICIPANT_RESTRICTION_CONFLICT');
    expect(requests).toHaveLength(4);
    expect(timeout.mock.calls.filter(([, delay]) => delay === 1000)).toHaveLength(3);
    expect(warn).toHaveBeenCalledWith('[AI] weekly_plan.rejected', {
      code: 'PARTICIPANT_RESTRICTION_CONFLICT',
      stage: 'generated_output'
    });
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM weekly_calendars WHERE user_id = ?').get(alice.id)
    ).toEqual({ count: 0 });
  });

  const unverifiablePlans: Array<{ label: string; plan: unknown }> = [
    {
      label: 'plato devuelto como string',
      plan: { days: [{ date: '2026-10-12', meals: { lunch: 'Tortilla' } }], shoppingList: [] }
    },
    {
      label: 'lista de ingredientes vacía',
      plan: {
        days: [{ date: '2026-10-12', meals: { lunch: { name: 'Tortilla', ingredients: [] } } }],
        shoppingList: []
      }
    },
    {
      label: 'campo de ingredientes ausente',
      plan: {
        days: [{ date: '2026-10-12', meals: { lunch: { name: 'Tortilla' } } }],
        shoppingList: []
      }
    },
    { label: 'respuesta sin días', plan: { shoppingList: [] } },
    { label: 'lista de días vacía', plan: { days: [], shoppingList: [] } },
    { label: 'día mal formado', plan: { days: [null], shoppingList: [] } },
    {
      label: 'día sin comidas verificables',
      plan: { days: [{ date: '2026-10-12' }], shoppingList: [] }
    },
    {
      label: 'comidas con forma no válida',
      plan: { days: [{ date: '2026-10-12', meals: [] }], shoppingList: [] }
    }
  ];

  for (const { label, plan } of unverifiablePlans) {
    it(`no devuelve ni persiste una comida con restricciones sin ingredientes verificables: ${label}`, async () => {
      db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(
        JSON.stringify({ taste: { allergies: ['huevo'] } }),
        alice.id
      );
      await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
      const requests = stubRecipeProvider(
        () =>
          new Response(
            JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }] }),
            { status: 200 }
          )
      );

      const response = await call(alice, 'POST', '/plan-week', {
        startDate: '2026-10-12',
        endDate: '2026-10-12',
        goals: { type: 'balanced' },
        mealTypes: ['lunch']
      });
      const result = await json(response);

      expect(response.status).toBe(422);
      expect(result.code).toBe('PARTICIPANT_RESTRICTIONS_UNVERIFIABLE');
      expect(result).not.toHaveProperty('data');
      expect(requests).toHaveLength(4);
      expect(
        db.prepare('SELECT COUNT(*) AS count FROM weekly_calendars WHERE user_id = ?').get(alice.id)
      ).toEqual({ count: 0 });
      expect(db.prepare('SELECT COUNT(*) AS count FROM meals').get()).toEqual({ count: 0 });
    });
  }

  it('acepta varios objetivos y texto libre, los incluye en el prompt y persiste el contrato plural', async () => {
    const plan = {
      days: [
        {
          date: '2026-10-12',
          meals: {
            lunch: { name: 'Garbanzos con espinacas', ingredients: ['garbanzos', 'espinacas'] }
          }
        }
      ],
      shoppingList: []
    };
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }] }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/plan-week', {
      startDate: '2026-10-12',
      endDate: '2026-10-12',
      goals: {
        types: ['weight-loss', 'variety'],
        caloriesTarget: 1850,
        customInstructions: 'Prioriza legumbres y cenas sencillas'
      },
      mealTypes: ['lunch']
    });
    const result = await json(response);

    expect(response.status).toBe(200);
    expect(result.success).toBe(true);
    expect(result.data.saved.created).toBe(1);
    const prompt = inputText(providerBodyView(requests[0].body), 1);
    expect(prompt).toContain('Objetivos: Perder peso, Variada');
    expect(prompt).toContain(
      'Indicaciones del usuario (prioritarias): Prioriza legumbres y cenas sencillas'
    );

    const calendar = db
      .prepare('SELECT goals FROM weekly_calendars WHERE user_id = ?')
      .get(alice.id) as { goals: string };
    expect(JSON.parse(calendar.goals)).toMatchObject({
      type: 'weight-loss',
      types: ['weight-loss', 'variety'],
      customInstructions: 'Prioriza legumbres y cenas sencillas',
      dailyCalories: 1850
    });
  });

  it('rechaza objetivos vacíos o un objetivo personalizado sin texto antes de llamar al proveedor', async () => {
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider();

    for (const goals of [{ types: [] }, { types: ['custom'] }]) {
      const response = await call(alice, 'POST', '/plan-week', {
        startDate: '2026-10-12',
        endDate: '2026-10-12',
        goals
      });

      expect(response.status).toBe(400);
    }
    expect(requests).toHaveLength(0);
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM weekly_calendars WHERE user_id = ?').get(alice.id)
    ).toEqual({ count: 0 });
  });

  it('mantiene compatible el objetivo singular legacy y lo normaliza a una lista', async () => {
    const plan = { days: [{ date: '2026-10-12', meals: { dinner: { name: 'Sopa' } } }] };
    await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
    const requests = stubRecipeProvider(
      () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }] }),
          { status: 200 }
        )
    );

    const response = await call(alice, 'POST', '/plan-week', {
      startDate: '2026-10-12',
      endDate: '2026-10-12',
      goals: { type: 'balanced' },
      mealTypes: ['dinner']
    });

    expect(response.status).toBe(200);
    expect(inputText(providerBodyView(requests[0].body), 1)).toContain('Objetivo: Equilibrada');
    const calendar = db
      .prepare('SELECT goals FROM weekly_calendars WHERE user_id = ?')
      .get(alice.id) as { goals: string };
    expect(JSON.parse(calendar.goals)).toMatchObject({ type: 'balanced', types: ['balanced'] });
  });

  it('rechaza un plan cuando todas las comidas están bloqueadas sin llamar al proveedor', async () => {
    db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(
      JSON.stringify({
        mealPlan: { breakfast: false, lunch: false, snack: false, dinner: false }
      }),
      alice.id
    );
    const requests = stubRecipeProvider();

    const response = await call(alice, 'POST', '/plan-week', {
      startDate: '2026-10-05',
      endDate: '2026-10-05',
      goals: { type: 'balanced' },
      mealTypes: ['dinner']
    });
    const result = await json(response);

    expect(response.status).toBe(400);
    expect(result.success).toBe(false);
    expect(result.code).toBe('MEAL_PLAN_ALL_BLOCKED');
    expect(requests).toHaveLength(0);
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM weekly_calendars WHERE user_id = ?').get(alice.id)
    ).toEqual({ count: 0 });
  });

  describe('POST /improve-recipe', () => {
    it('enforces a byte ceiling without invoking the provider', async () => {
      await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
      const requests = stubRecipeProvider();
      const response = await call(alice, 'POST', '/improve-recipe', {
        recipe: { description: 'x'.repeat(MAX_RECIPE_CONTENT_REQUEST_BYTES + 1) },
        scopes: ['details']
      });

      expect(response.status).toBe(413);
      expect(await json(response)).toMatchObject({
        success: false,
        code: 'RECIPE_CONTENT_BODY_TOO_LARGE'
      });
      expect(requests).toHaveLength(0);
    });

    it('accepts long recipe input and validates equally long canonical AI output', async () => {
      await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
      const longText = 'x'.repeat(2_501);
      const longRecipe = {
        ...recetaGenerada,
        name: longText,
        description: longText,
        cuisine: longText,
        ingredients: [
          {
            ...recetaGenerada.ingredients[0],
            name: longText,
            preparation: longText,
            substitutes: [longText],
            notes: longText
          }
        ],
        utensils: [longText],
        guidance: {
          appliances: [longText],
          parallelTasks: [longText],
          tipsAndVariations: [longText],
          batchCookingWarning: longText
        },
        instructionsByLevel: Object.fromEntries(
          Object.entries(recetaGenerada.instructionsByLevel).map(([level, steps]) => [
            level,
            steps.map((step) => ({
              ...step,
              instruction: longText,
              tips: longText,
              warning: longText
            }))
          ])
        ),
        storage: {
          method: longText,
          duration: longText,
          reheatingInstructions: longText,
          container: longText,
          freezingPossible: true,
          freezingDuration: longText
        },
        tags: [longText]
      };
      const requests = stubRecipeProvider(
        () =>
          new Response(
            JSON.stringify({ choices: [{ message: { content: JSON.stringify(longRecipe) } }] }),
            { status: 200 }
          )
      );

      const response = await call(alice, 'POST', '/improve-recipe', {
        recipe: longRecipe,
        scopes: ['details']
      });
      const result = await json(response);
      const providerBody = providerBodyView(requests[0].body);

      expect(response.status).toBe(200);
      expect(providerBody.text.format).toEqual(
        responsesTextFormat(
          (await import('../schemas/ai-generated-output.schema.js')).RECIPE_RESPONSE_FORMAT
        )
      );
      expect(inputText(providerBody, 1)).toContain(longText);
      expect(result.data.proposal).toMatchObject({
        name: longText,
        description: longText,
        ingredients: [{ name: longText, preparation: longText }],
        instructionsByLevel: { basic: [{ instruction: longText, tips: longText }] },
        guidance: { batchCookingWarning: longText },
        storage: { reheatingInstructions: longText },
        tags: [longText]
      });
      expect(recipeCount()).toBe(0);
    });

    it('usa contrato estricto y devuelve patch solo con ámbitos pedidos', async () => {
      await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
      const proposal = {
        ...recetaGenerada,
        totalTime: 42,
        prepTime: 12,
        cookTime: 30,
        restTime: 0,
        utensils: ['Olla', 'Cuchara'],
        guidance: {
          ...recetaGenerada.guidance,
          tipsAndVariations: ['Remueve con suavidad']
        },
        name: 'Nombre revisado',
        ingredients: [
          {
            ...recetaGenerada.ingredients[0],
            name: 'ingrediente protegido'
          }
        ]
      };
      const requests = stubRecipeProvider(
        () =>
          new Response(
            JSON.stringify({ choices: [{ message: { content: JSON.stringify(proposal) } }] }),
            { status: 200 }
          )
      );

      const response = await call(alice, 'POST', '/improve-recipe', {
        recipe: recetaGenerada,
        scopes: ['timing', 'guidance']
      });
      const result = await json(response);
      const providerBody = providerBodyView(requests[0].body);

      expect(response.status).toBe(200);
      expect(providerBody.text.format).toEqual(
        responsesTextFormat(
          (await import('../schemas/ai-generated-output.schema.js')).RECIPE_RESPONSE_FORMAT
        )
      );
      expect(result).toMatchObject({
        success: true,
        data: {
          proposal,
          scopes: ['timing', 'guidance'],
          patch: {
            totalTime: 42,
            prepTime: 12,
            cookTime: 30,
            restTime: 0,
            utensils: ['Olla', 'Cuchara'],
            guidance: proposal.guidance
          }
        }
      });
      expect(Object.keys(result.data.patch).sort()).toEqual(
        ['cookTime', 'guidance', 'prepTime', 'restTime', 'totalTime', 'utensils'].sort()
      );
      expect(recipeCount()).toBe(0);
    });

    it('incluye el feedback del chat en una propuesta completa sin persistir la receta', async () => {
      await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
      const requests = stubRecipeProvider();

      const response = await call(alice, 'POST', '/improve-recipe', {
        recipe: recetaGenerada,
        scopes: [
          'details',
          'ingredients',
          'timing',
          'preparation',
          'guidance',
          'nutrition',
          'storage'
        ],
        feedback: 'Añade más verduras y reduce la sal.'
      });
      const prompt = inputText(providerBodyView(requests[0].body), 1);

      expect(response.status).toBe(200);
      expect(prompt).toContain('Petición de cambios culinarios de la persona');
      expect(prompt).toContain('Añade más verduras y reduce la sal.');
      expect((await json(response)).data.proposal).toBeTruthy();
      expect(recipeCount()).toBe(0);
    });

    it('convierte preparación legacy solo cuando se pide y devuelve sus tres variantes', async () => {
      await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
      const { instructionsByLevel: _levels, ...canonical } = recetaGenerada;
      const legacyRecipe = {
        ...canonical,
        steps: [
          {
            stepNumber: 1,
            instruction: 'Cocer las lentejas.',
            duration: 20,
            temperature: null,
            timerRequired: true,
            timerDuration: 20,
            tips: null,
            warning: null
          }
        ]
      };
      const requests = stubRecipeProvider();

      const response = await call(alice, 'POST', '/improve-recipe', {
        recipe: legacyRecipe,
        scopes: ['preparation']
      });
      const result = await json(response);
      const prompt = inputText(providerBodyView(requests[0].body), 1);

      expect(response.status).toBe(200);
      expect(prompt).toContain('legacy');
      expect(result.data.patch.instructionsByLevel).toEqual(recetaGenerada.instructionsByLevel);
      expect(result.data.patch).not.toHaveProperty('steps');
      expect(recipeCount()).toBe(0);
    });

    it('rechaza respuesta no canónica sin proponer ni guardar y protege ámbitos no seleccionados', async () => {
      await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
      const invalidProposal = { ...recetaGenerada, unexpected: 'forged' };
      stubRecipeProvider(
        () =>
          new Response(
            JSON.stringify({
              choices: [{ message: { content: JSON.stringify(invalidProposal) } }]
            }),
            { status: 200 }
          )
      );

      const invalid = await call(alice, 'POST', '/improve-recipe', {
        recipe: recetaGenerada,
        scopes: ['details']
      });
      expect(invalid.status).toBe(502);
      expect((await json(invalid)).data).toBeUndefined();
      expect(recipeCount()).toBe(0);

      const adversarial = {
        ...recetaGenerada,
        name: 'Nombre propuesto',
        ingredients: [{ ...recetaGenerada.ingredients[0], name: 'Cambio fuera de ámbito' }],
        storage: { ...recetaGenerada.storage, duration: 'Otro plazo' }
      };
      stubRecipeProvider(
        () =>
          new Response(
            JSON.stringify({ choices: [{ message: { content: JSON.stringify(adversarial) } }] }),
            { status: 200 }
          )
      );
      const protectedResponse = await call(alice, 'POST', '/improve-recipe', {
        recipe: recetaGenerada,
        scopes: ['details']
      });
      const protectedResult = await json(protectedResponse);

      expect(protectedResponse.status).toBe(200);
      expect(protectedResult.data.patch).toEqual({
        name: adversarial.name,
        description: adversarial.description,
        difficulty: adversarial.difficulty,
        cuisine: adversarial.cuisine,
        tags: adversarial.tags
      });
      expect(protectedResult.data.patch).not.toHaveProperty('ingredients');
      expect(protectedResult.data.patch).not.toHaveProperty('storage');
      expect(recipeCount()).toBe(0);
    });

    it('bloquea ingredientes incompatibles o restricciones no verificables antes de devolver propuesta', async () => {
      await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
      db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(
        JSON.stringify({ taste: { allergies: ['cacahuete'], notes: 'dato privado de prueba' } }),
        alice.id
      );
      const conflicting = {
        ...recetaGenerada,
        ingredients: [
          {
            ...recetaGenerada.ingredients[0],
            name: 'cacahuete'
          }
        ]
      };
      const requests = stubRecipeProvider(
        () =>
          new Response(
            JSON.stringify({ choices: [{ message: { content: JSON.stringify(conflicting) } }] }),
            { status: 200 }
          )
      );

      const response = await call(alice, 'POST', '/improve-recipe', {
        recipe: recetaGenerada,
        scopes: ['ingredients']
      });
      const providerBody = providerBodyView(requests[0].body);
      const prompt = inputText(providerBody, 1);

      expect(response.status).toBe(422);
      expect((await json(response)).code).toBe('PARTICIPANT_RESTRICTION_CONFLICT');
      expect(prompt).toContain('cacahuete');
      expect(JSON.stringify(providerBody)).not.toContain('dato privado de prueba');
      expect(JSON.stringify(providerBody)).not.toContain(alice.id);
      expect(recipeCount()).toBe(0);
    });

    it('rechaza una alergia no verificable y mapea timeout/error de proveedor sin persistir', async () => {
      await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
      db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(
        JSON.stringify({ taste: { allergies: ['fructosa'] } }),
        alice.id
      );
      const noCalls = stubRecipeProvider();
      const unsupported = await call(alice, 'POST', '/improve-recipe', {
        recipe: recetaGenerada,
        scopes: ['ingredients']
      });
      expect(unsupported.status).toBe(422);
      expect((await json(unsupported)).code).toBe('UNSUPPORTED_STRICT_RESTRICTION');
      expect(noCalls).toHaveLength(0);

      db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run('{}', alice.id);
      vi.stubGlobal('fetch', (async () => {
        throw new Error('request timeout');
      }) as typeof fetch);
      const timeout = await call(alice, 'POST', '/improve-recipe', {
        recipe: recetaGenerada,
        scopes: ['timing']
      });
      expect(timeout.status).toBe(504);
      expect((await json(timeout)).data).toBeUndefined();
      expect(recipeCount()).toBe(0);

      vi.stubGlobal(
        'fetch',
        (async () => new Response('unavailable', { status: 503 })) as typeof fetch
      );
      const providerError = await call(alice, 'POST', '/improve-recipe', {
        recipe: recetaGenerada,
        scopes: ['timing']
      });
      expect(providerError.status).toBe(502);
      expect((await json(providerError)).data).toBeUndefined();
      expect(recipeCount()).toBe(0);
    });

    it('valida request estricto y exige autenticación', async () => {
      const noAuth = await app.request('/api/ai/improve-recipe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ recipe: recetaGenerada, scopes: ['details'] })
      });
      expect(noAuth.status).toBe(401);

      await crearConfig(alice, 'Proveedor sin retries', 'http://127.0.0.1:9/v1', 0);
      const requests = stubRecipeProvider();
      const invalidRequests = await Promise.all([
        call(alice, 'POST', '/improve-recipe', {
          recipe: recetaGenerada,
          scopes: ['media'],
          householdName: 'Privado'
        }),
        call(alice, 'POST', '/improve-recipe', {
          recipe: { ...recetaGenerada, image: 'https://media.example/image.jpg' },
          scopes: ['details']
        })
      ]);
      expect(invalidRequests.map((response) => response.status)).toEqual([400, 400]);
      expect(requests).toHaveLength(0);
    });
  });
});
