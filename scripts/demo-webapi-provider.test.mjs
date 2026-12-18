import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { readLocalDemoWebApiToken } from './demo-webapi-token.mjs';
import {
  DEMO_AI_CONFIG_NAME,
  DEMO_AI_FUNCTION_KEYS,
  DEMO_AI_PROVIDER_BASE_URL_SUFFIX,
  resolveDemoWebApiBaseUrl,
  validateDemoWebApiProviderToken
} from './demo-webapi-provider.mjs';

const TOKEN = 'synthetic-demo-webapi-bearer-secret-000000000000';
const MODELS = [{ id: 'gpt-5', status: 'active', modalities: { input: ['text', 'image'] } }];

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function fakeWebApi({ modelCatalog = MODELS, ready = true, identity = true } = {}) {
  const calls = [];
  const fetchImpl = async (input, options = {}) => {
    const url = new URL(String(input));
    const method = options.method ?? 'GET';
    const authorization = new Headers(options.headers).get('authorization');
    calls.push({ method, path: url.pathname, authorization });

    if (url.pathname === '/' && method === 'GET') {
      return identity
        ? jsonResponse({ name: 'web-api', routes: ['/v1/models'] })
        : jsonResponse({ name: 'unknown', routes: [] });
    }
    if (url.pathname === '/health/ready' && method === 'GET') {
      return jsonResponse({ ready });
    }
    if (url.pathname === '/v1/models' && method === 'GET') {
      if (authorization !== `Bearer ${TOKEN}`) return jsonResponse({ error: 'unauthorized' }, 401);
      return jsonResponse({ data: modelCatalog });
    }
    assert.fail(`Unexpected request: ${method} ${url.pathname}`);
  };
  return { calls, fetchImpl };
}

test('reads the editable local token constant and ignores comments', () => {
  const projectRoot = mkdtempSync(resolve(tmpdir(), 'hogaria-demo-token-'));
  const scriptDirectory = resolve(projectRoot, 'scripts');
  mkdirSync(scriptDirectory, { recursive: true });
  writeFileSync(
    join(scriptDirectory, 'demo-webapi-token.local.mjs'),
    `// Local-only credential.\nexport const DEMO_WEBAPI_TOKEN = '${TOKEN}';\n`
  );

  try {
    assert.equal(readLocalDemoWebApiToken({ projectRoot }), TOKEN);
  } finally {
    rmSync(projectRoot, { recursive: true, force: true });
  }
});

test('rejects missing, empty, or executable local token files without exposing their contents', () => {
  const projectRoot = mkdtempSync(resolve(tmpdir(), 'hogaria-demo-token-'));
  const scriptDirectory = resolve(projectRoot, 'scripts');
  mkdirSync(scriptDirectory, { recursive: true });

  try {
    assert.throws(() => readLocalDemoWebApiToken({ projectRoot }), /DEMO_WEBAPI_TOKEN/i);
    const tokenFile = join(scriptDirectory, 'demo-webapi-token.local.mjs');
    writeFileSync(tokenFile, "export const DEMO_WEBAPI_TOKEN = '';\n");
    assert.throws(() => readLocalDemoWebApiToken({ projectRoot }), /DEMO_WEBAPI_TOKEN/i);
    writeFileSync(
      tokenFile,
      `export const DEMO_WEBAPI_TOKEN = '${TOKEN}';\nthrow new Error('${TOKEN}');\n`
    );
    assert.throws(
      () => readLocalDemoWebApiToken({ projectRoot }),
      (error) => !String(error).includes(TOKEN)
    );
  } finally {
    rmSync(projectRoot, { recursive: true, force: true });
  }
});

test('resolves only the local WebAPI provider base URL and honors a configured loopback port', () => {
  assert.equal(resolveDemoWebApiBaseUrl({}), 'http://127.0.0.1:3001/v1');
  assert.equal(
    resolveDemoWebApiBaseUrl({ HOGARIA_AI_REAL_SMOKE_WEB_API_ORIGIN: 'http://127.0.0.1:4401' }),
    'http://127.0.0.1:4401/v1'
  );
  assert.throws(
    () =>
      resolveDemoWebApiBaseUrl({ HOGARIA_AI_REAL_SMOKE_WEB_API_ORIGIN: 'https://example.invalid' }),
    /local URL/i
  );
});

test('validates a user-managed bearer and model catalog without creating or revoking tokens', async () => {
  const { calls, fetchImpl } = fakeWebApi();

  const result = await validateDemoWebApiProviderToken({ token: TOKEN, fetchImpl });

  assert.deepEqual(result, {
    origin: 'http://127.0.0.1:3001',
    baseUrl: `http://127.0.0.1:3001${DEMO_AI_PROVIDER_BASE_URL_SUFFIX}`,
    model: 'gpt-5',
    token: TOKEN
  });
  assert.deepEqual(
    calls.map(({ method, path }) => `${method} ${path}`),
    ['GET /', 'GET /health/ready', 'GET /v1/models']
  );
  assert.ok(calls.at(-1).authorization === `Bearer ${TOKEN}`);
  assert.equal(
    JSON.stringify(calls.map(({ method, path }) => ({ method, path }))).includes(TOKEN),
    false
  );
  assert.equal(DEMO_AI_CONFIG_NAME, 'WebAPI local (demo)');
  assert.equal(DEMO_AI_FUNCTION_KEYS.length > 0, true);
});

test('fails before networking for a missing bearer and rejects non-loopback WebAPI origins', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    throw new Error('unexpected network request');
  };

  await assert.rejects(validateDemoWebApiProviderToken({ token: '', fetchImpl }), /token/i);
  await assert.rejects(
    validateDemoWebApiProviderToken({
      token: TOKEN,
      env: { HOGARIA_AI_REAL_SMOKE_WEB_API_ORIGIN: 'https://example.invalid' },
      fetchImpl
    }),
    /local URL/i
  );
  assert.equal(calls, 0);
});

test('rejects an invalid WebAPI identity, readiness, or bearer without leaking the bearer', async () => {
  for (const options of [{ identity: false }, { ready: false }]) {
    const { calls, fetchImpl } = fakeWebApi(options);
    await assert.rejects(
      validateDemoWebApiProviderToken({ token: TOKEN, fetchImpl }),
      (error) => !String(error).includes(TOKEN)
    );
    assert.equal(
      calls.some(({ path }) => path === '/v1/models'),
      false
    );
  }

  const { calls, fetchImpl } = fakeWebApi();
  await assert.rejects(
    validateDemoWebApiProviderToken({ token: `${TOKEN}-wrong`, fetchImpl }),
    (error) => !String(error).includes(`${TOKEN}-wrong`)
  );
  assert.equal(calls.at(-1).path, '/v1/models');
});

test('rejects an empty catalog and does not fall back to another model', async () => {
  const { fetchImpl } = fakeWebApi({ modelCatalog: [] });
  await assert.rejects(
    validateDemoWebApiProviderToken({ token: TOKEN, fetchImpl }),
    /model|catalog/i
  );
});
