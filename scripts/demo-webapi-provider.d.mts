export const DEMO_AI_CONFIG_NAME: string;
export const DEMO_AI_PROVIDER_BASE_URL_SUFFIX: string;
export const DEMO_AI_FUNCTION_KEYS: readonly [
  'assistant',
  'recipes',
  'planning',
  'shopping_pantry',
  'household_automation'
];

export function resolveDemoWebApiBaseUrl(env?: NodeJS.ProcessEnv): string;

export function validateDemoWebApiProviderToken(options: {
  token: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<{
  origin: string;
  baseUrl: string;
  model: string;
  token: string;
}>;
