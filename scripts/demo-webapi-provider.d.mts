export const DEMO_WEBAPI_TOKEN_NAME: string;
export const DEMO_AI_CONFIG_NAME: string;
export const DEMO_AI_PROVIDER_BASE_URL_SUFFIX: string;
export const DEMO_AI_FUNCTION_KEYS: readonly [
  'assistant',
  'recipes',
  'planning',
  'shopping_pantry',
  'household_automation'
];

export function validateDemoWebApiReadiness(options?: {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<string>;

export function resolveDemoWebApiBaseUrl(env?: NodeJS.ProcessEnv): string;

export function createDemoWebApiProviderToken(options: {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  metadata: {
    write(tokenId: string, tokenName: string): void | Promise<void>;
  };
  previousTokenId?: string | null;
}): Promise<{
  origin: string;
  baseUrl: string;
  model: string;
  token: string;
  tokenId: string;
}>;
