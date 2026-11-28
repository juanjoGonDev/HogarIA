import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEMO_WEBAPI_TOKEN_NAME,
  createDemoWebApiProviderToken,
  resolveDemoWebApiBaseUrl,
  validateDemoWebApiReadiness
} from './demo-webapi-provider.mjs';

const OWNED_TOKEN_ID = '9f6c2774-0118-4c37-9ea2-7ca3440f0db7';
const PREVIOUS_TOKEN_ID = '770a3911-5177-4c95-9e77-69e1b4a609d9';
const TOKEN = 'demo-webapi-bearer-secret-sentinel-000000000000';
const MODELS = [
  {
    id: 'gpt-5',
    status: 'active',
    modalities: { input: ['text', 'image'] }
  }
];

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function fakeWebApi({ previousTokenId, modelCatalog = MODELS, sessionState = 'ready' } = {}) {
  const calls = [];
  let tokenExists = Boolean(previousTokenId);
  let currentTokenId = previousTokenId;
  const fetchImpl = async (input, options = {}) => {
    const url = new URL(String(input));
    const method = options.method ?? 'GET';
    const headers = new Headers(options.headers);
    calls.push({ method, path: url.pathname, headers, body: options.body });

    if (url.pathname === '/' && method === 'GET') {
      return jsonResponse({ name: 'web-api', routes: ['/v1/models'] });
    }
    if (url.pathname === '/health/ready' && method === 'GET') {
      return jsonResponse({ ready: true });
    }
    if (url.pathname === '/admin/api/chatgpt/session' && method === 'GET') {
      return jsonResponse({ state: sessionState });
    }
    if (url.pathname === '/admin/api/tokens' && method === 'GET') {
      return jsonResponse(
        tokenExists ? [{ id: currentTokenId, name: DEMO_WEBAPI_TOKEN_NAME, expiresAt: null }] : []
      );
    }
    if (
      (url.pathname === `/admin/api/tokens/${PREVIOUS_TOKEN_ID}` ||
        url.pathname === `/admin/api/tokens/${OWNED_TOKEN_ID}`) &&
      method === 'DELETE'
    ) {
      tokenExists = false;
      currentTokenId = null;
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/admin/api/tokens' && method === 'POST') {
      const payload = JSON.parse(String(options.body));
      assert.equal(payload.name, DEMO_WEBAPI_TOKEN_NAME);
      assert.equal(payload.expiresAt, null);
      tokenExists = true;
      currentTokenId = OWNED_TOKEN_ID;
      return jsonResponse(
        { token: TOKEN, record: { id: OWNED_TOKEN_ID, name: payload.name, expiresAt: null } },
        201
      );
    }
    if (url.pathname === '/v1/models' && method === 'GET') {
      assert.equal(headers.get('authorization'), `Bearer ${TOKEN}`);
      return jsonResponse({ data: modelCatalog });
    }
    assert.fail(`Unexpected request: ${method} ${url.pathname}`);
  };
  return { calls, fetchImpl };
}

const metadataStore = () => ({
  tokenId: null,
  write(tokenId) {
    this.tokenId = tokenId;
  }
});

test('checks WebAPI identity, readiness and ChatGPT session without creating a token', async () => {
  const { calls, fetchImpl } = fakeWebApi();

  await validateDemoWebApiReadiness({ fetchImpl });

  assert.deepEqual(
    calls.map(({ method, path }) => `${method} ${path}`),
    ['GET /', 'GET /health/ready', 'GET /admin/api/chatgpt/session']
  );
  assert.equal(
    calls.some(({ path }) => path === '/admin/api/tokens'),
    false
  );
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

test('creates one non-expiring owned token, validates its model catalog and stores only its id', async () => {
  const { calls, fetchImpl } = fakeWebApi();
  const metadata = metadataStore();

  const result = await createDemoWebApiProviderToken({ fetchImpl, metadata });

  assert.deepEqual(result, {
    origin: 'http://127.0.0.1:3001',
    baseUrl: 'http://127.0.0.1:3001/v1',
    model: 'gpt-5',
    token: TOKEN,
    tokenId: OWNED_TOKEN_ID
  });
  assert.equal(metadata.tokenId, OWNED_TOKEN_ID);
  const createCall = calls.find(
    ({ method, path }) => method === 'POST' && path === '/admin/api/tokens'
  );
  assert.equal(JSON.parse(String(createCall.body)).expiresAt, null);
  assert.equal(JSON.stringify(metadata).includes(TOKEN), false);
});

test('rotates only the previously recorded seed token and rejects unknown reserved tokens', async () => {
  const owned = fakeWebApi({ previousTokenId: PREVIOUS_TOKEN_ID });
  const metadata = metadataStore();
  const result = await createDemoWebApiProviderToken({
    fetchImpl: owned.fetchImpl,
    metadata,
    previousTokenId: PREVIOUS_TOKEN_ID
  });
  const deleteIndex = owned.calls.findIndex(({ method }) => method === 'DELETE');
  const createIndex = owned.calls.findIndex(
    ({ method, path }) => method === 'POST' && path === '/admin/api/tokens'
  );
  assert.ok(deleteIndex >= 0 && createIndex > deleteIndex);
  assert.equal(result.tokenId, OWNED_TOKEN_ID);

  const unowned = fakeWebApi({ previousTokenId: OWNED_TOKEN_ID });
  await assert.rejects(
    createDemoWebApiProviderToken({ fetchImpl: unowned.fetchImpl, metadata: metadataStore() }),
    /reserved.*name|ownership/i
  );
  assert.equal(
    unowned.calls.some(({ method }) => method === 'DELETE' || method === 'POST'),
    false
  );
});

test('fails before token creation when WebAPI identity or ChatGPT readiness is wrong', async () => {
  const notReady = fakeWebApi({ sessionState: 'needs_login' });
  await assert.rejects(
    createDemoWebApiProviderToken({ fetchImpl: notReady.fetchImpl, metadata: metadataStore() }),
    /session|ready/i
  );
  assert.equal(
    notReady.calls.some(({ method }) => method === 'POST'),
    false
  );

  let calls = 0;
  await assert.rejects(
    createDemoWebApiProviderToken({
      env: { HOGARIA_AI_REAL_SMOKE_WEB_API_ORIGIN: 'https://example.invalid' },
      fetchImpl: async () => {
        calls += 1;
        throw new Error('network error');
      },
      metadata: metadataStore()
    }),
    /loopback|local/i
  );
  assert.equal(calls, 0);
});

test('removes a newly created token when catalog validation fails and never leaks it in errors', async () => {
  const { calls, fetchImpl } = fakeWebApi({ modelCatalog: [] });
  const metadata = metadataStore();

  await assert.rejects(createDemoWebApiProviderToken({ fetchImpl, metadata }), (error) => {
    assert.equal(String(error).includes(TOKEN), false);
    return /model|catalog/i.test(String(error));
  });
  assert.equal(metadata.tokenId, null);
  assert.ok(
    calls.some(
      ({ method, path }) => method === 'DELETE' && path === `/admin/api/tokens/${OWNED_TOKEN_ID}`
    )
  );
  assert.equal(DEMO_WEBAPI_TOKEN_NAME.length > 0, true);
});
