import { resolveAiLiveWebApiOrigin, selectAiLiveModel } from './ai-live-smoke-safety.mjs';

const REQUEST_TIMEOUT_MS = 8_000;
const WEBAPI_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,}$/;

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

export async function validateDemoWebApiProviderToken({
  token,
  env = process.env,
  fetchImpl = globalThis.fetch
} = {}) {
  if (typeof token !== 'string' || !WEBAPI_TOKEN_PATTERN.test(token)) {
    throw new Error('The local demo WebAPI token is missing or invalid.');
  }

  const origin = resolveAiLiveWebApiOrigin(env);
  const [identity, health] = await Promise.all([
    requestJson(fetchImpl, origin, '/'),
    requestJson(fetchImpl, origin, '/health/ready')
  ]);
  if (
    identity?.name !== 'web-api' ||
    !Array.isArray(identity.routes) ||
    !identity.routes.includes('/v1/models')
  ) {
    throw new Error('The local demo WebAPI identity is invalid.');
  }
  if (health?.ready !== true) throw new Error('The local demo WebAPI is not ready.');

  const catalog = await requestJson(fetchImpl, origin, '/v1/models', {
    headers: { authorization: `Bearer ${token}` }
  });
  let model;
  try {
    model = selectAiLiveModel(catalog?.data ?? catalog);
  } catch {
    throw new Error('The local demo WebAPI model catalog has no compatible model.');
  }

  return {
    origin,
    baseUrl: origin + DEMO_AI_PROVIDER_BASE_URL_SUFFIX,
    model,
    token
  };
}
