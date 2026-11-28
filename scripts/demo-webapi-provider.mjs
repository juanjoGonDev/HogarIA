import { resolveAiLiveWebApiOrigin, selectAiLiveModel } from './ai-live-smoke-safety.mjs';

const REQUEST_TIMEOUT_MS = 8_000;
const TOKEN_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const DEMO_WEBAPI_TOKEN_NAME = 'HogarIA demo local provider';
export const DEMO_AI_CONFIG_NAME = 'WebAPI local (demo)';
export const DEMO_AI_PROVIDER_BASE_URL_SUFFIX = '/v1';
export const DEMO_AI_FUNCTION_KEYS = Object.freeze([
  'assistant',
  'recipes',
  'planning',
  'shopping_pantry',
  'household_automation'
]);

export function resolveDemoWebApiBaseUrl(env = process.env) {
  return resolveAiLiveWebApiOrigin(env) + DEMO_AI_PROVIDER_BASE_URL_SUFFIX;
}

function assertTokenId(value) {
  if (typeof value !== 'string' || !TOKEN_ID_PATTERN.test(value)) {
    throw new Error('The demo WebAPI token metadata is invalid.');
  }
  return value;
}

function assertTokenRecords(value) {
  if (!Array.isArray(value)) throw new Error('The demo WebAPI token list is invalid.');
  return value;
}

async function requestJson(fetchImpl, origin, path, options = {}, expectedStatus = 200) {
  let response;
  try {
    response = await fetchImpl(new URL(path, origin), {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch {
    throw new Error('The local demo WebAPI request failed.');
  }

  if (response.status !== expectedStatus) {
    await response.body?.cancel().catch(() => {});
    throw new Error('The local demo WebAPI returned an unexpected status.');
  }
  try {
    return await response.json();
  } catch {
    throw new Error('The local demo WebAPI response is invalid.');
  }
}

export async function validateDemoWebApiReadiness({
  env = process.env,
  fetchImpl = globalThis.fetch
} = {}) {
  const origin = resolveAiLiveWebApiOrigin(env);
  const [identity, health, session] = await Promise.all([
    requestJson(fetchImpl, origin, '/'),
    requestJson(fetchImpl, origin, '/health/ready'),
    requestJson(fetchImpl, origin, '/admin/api/chatgpt/session')
  ]);
  if (
    identity?.name !== 'web-api' ||
    !Array.isArray(identity.routes) ||
    !identity.routes.includes('/v1/models')
  ) {
    throw new Error('The local demo WebAPI identity is invalid.');
  }
  if (health?.ready !== true) throw new Error('The local demo WebAPI is not ready.');
  if (session?.state !== 'ready') {
    throw new Error('The local demo WebAPI ChatGPT session is not ready.');
  }
  return origin;
}

async function readTokenRecords(fetchImpl, origin) {
  return assertTokenRecords(await requestJson(fetchImpl, origin, '/admin/api/tokens'));
}

async function deleteOwnedToken(fetchImpl, origin, tokenId) {
  const id = assertTokenId(tokenId);
  let response;
  try {
    response = await fetchImpl(new URL(`/admin/api/tokens/${encodeURIComponent(id)}`, origin), {
      method: 'DELETE',
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch {
    throw new Error('The previous demo WebAPI token could not be revoked safely.');
  }
  if (response.status !== 204 && response.status !== 404) {
    await response.body?.cancel().catch(() => {});
    throw new Error('The previous demo WebAPI token could not be revoked safely.');
  }
  await response.body?.cancel().catch(() => {});
  const records = await readTokenRecords(fetchImpl, origin);
  if (records.some((record) => record?.id === id)) {
    throw new Error('The previous demo WebAPI token revocation could not be verified.');
  }
}

async function revokeNewToken(fetchImpl, origin, tokenId) {
  try {
    await deleteOwnedToken(fetchImpl, origin, tokenId);
  } catch {
    throw new Error('Demo WebAPI setup failed; the seed-owned token may need cleanup.');
  }
}

export async function createDemoWebApiProviderToken({
  env = process.env,
  fetchImpl = globalThis.fetch,
  metadata,
  previousTokenId
} = {}) {
  if (!metadata || typeof metadata.write !== 'function') {
    throw new Error('Demo WebAPI token metadata storage is unavailable.');
  }

  const origin = await validateDemoWebApiReadiness({ env, fetchImpl });
  const existingRecords = await readTokenRecords(fetchImpl, origin);
  const reserved = existingRecords.filter((record) => record?.name === DEMO_WEBAPI_TOKEN_NAME);
  let ownedPreviousId;
  if (previousTokenId !== undefined && previousTokenId !== null) {
    ownedPreviousId = assertTokenId(previousTokenId);
    const previousMatches = existingRecords.filter((record) => record?.id === ownedPreviousId);
    if (previousMatches.length > 1) {
      throw new Error('Demo WebAPI token ownership is ambiguous.');
    }
    if (previousMatches.length === 1) {
      if (
        previousMatches[0].name !== DEMO_WEBAPI_TOKEN_NAME ||
        previousMatches[0].expiresAt !== null
      ) {
        throw new Error('The recorded demo WebAPI token is not permanent.');
      }
      await deleteOwnedToken(fetchImpl, origin, ownedPreviousId);
    }
    if (reserved.some((record) => record?.id !== ownedPreviousId)) {
      throw new Error('An unowned token uses the reserved demo WebAPI name.');
    }
  } else if (reserved.length > 0) {
    throw new Error('A token already uses the reserved demo WebAPI name without seed metadata.');
  }

  const tokenName = DEMO_WEBAPI_TOKEN_NAME;
  let createdTokenId;
  try {
    const created = await requestJson(
      fetchImpl,
      origin,
      '/admin/api/tokens',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: tokenName, expiresAt: null })
      },
      201
    );
    createdTokenId = assertTokenId(created?.record?.id);
    if (
      typeof created?.token !== 'string' ||
      created.token.length < 32 ||
      created.record.expiresAt !== null ||
      created.record.name !== tokenName
    ) {
      throw new Error('The local demo WebAPI did not return a permanent token.');
    }

    const catalog = await requestJson(fetchImpl, origin, '/v1/models', {
      headers: { authorization: `Bearer ${created.token}` }
    });
    const model = selectAiLiveModel(catalog?.data ?? catalog);
    await metadata.write(createdTokenId, tokenName);
    return {
      origin,
      baseUrl: origin + DEMO_AI_PROVIDER_BASE_URL_SUFFIX,
      model,
      token: created.token,
      tokenId: createdTokenId
    };
  } catch (error) {
    if (createdTokenId) await revokeNewToken(fetchImpl, origin, createdTokenId);
    if (error instanceof Error && !error.message.includes('secret')) throw error;
    throw new Error('Demo WebAPI provider setup failed.');
  }
}
