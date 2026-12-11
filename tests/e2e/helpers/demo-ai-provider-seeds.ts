import type { APIResponse, Page } from '@playwright/test';

import { createAiPersonaSeedPlan } from '../../../scripts/ai-persona-seeds.mjs';
import { loginUser, readAccessToken } from './auth';

const DEMO_AI_CONFIG_NAME = 'WebAPI local (demo)';
const DEMO_AI_FUNCTION_KEYS = [
  'assistant',
  'recipes',
  'planning',
  'shopping_pantry',
  'household_automation'
];

interface ApiEnvelope<T> {
  success?: boolean;
  data?: T;
}

interface HouseholdSnapshot {
  id: string;
  name: string;
}

interface AiConfigSnapshot {
  id: string;
  name: string;
  provider: string;
  baseUrl: string;
  model: string;
  isActive: boolean;
  assignedFunctions: string[];
}

interface DemoProviderSeedOptions {
  token: string;
  model: string;
  baseUrl: string;
}

async function apiJson<T>(
  page: Page,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  path: string,
  token: string,
  householdId: string,
  data?: Record<string, unknown>
): Promise<T> {
  const origin = new URL(page.url()).origin;
  let response: APIResponse;
  try {
    response = await page.request.fetch(new URL(path, origin).toString(), {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(householdId ? { 'x-household-id': householdId } : {})
      },
      ...(data ? { data } : {})
    });
  } catch {
    throw new Error(`Demo household API request failed: ${method} ${path}.`);
  }

  const payload = (await response.json().catch(() => null)) as ApiEnvelope<T> | null;
  if (!response.ok() || !payload || payload.success === false || payload.data === undefined) {
    throw new Error(
      `Demo household API request failed: ${method} ${path} (HTTP ${response.status()}).`
    );
  }
  return payload.data;
}

function validateOptions(options: DemoProviderSeedOptions): void {
  if (!options.token || options.token.length < 32) {
    throw new Error('The local demo WebAPI credential is invalid.');
  }
  let url: URL;
  try {
    url = new URL(options.baseUrl);
  } catch {
    throw new Error('The demo AI provider must use the local WebAPI v1 endpoint.');
  }
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    url.pathname !== '/v1' ||
    url.search ||
    url.hash
  ) {
    throw new Error('The demo AI provider must use the local WebAPI v1 endpoint.');
  }
  if (!options.model.trim()) throw new Error('The demo WebAPI model is missing.');
}

export async function configureDemoAiProviders(
  page: Page,
  options: DemoProviderSeedOptions,
  runId = 'demo'
): Promise<void> {
  validateOptions(options);
  const plan = createAiPersonaSeedPlan(runId);
  const origin = new URL(page.url()).origin;

  for (const [householdKey, householdPlan] of Object.entries(plan.households)) {
    const owner = plan.users.find(
      (persona) => persona.householdKey === householdKey && persona.role === 'admin'
    );
    if (!owner) throw new Error('Demo household has no synthetic admin.');
    await loginUser(page, owner.email);
    const authToken = await readAccessToken(page);
    const household = await apiJson<HouseholdSnapshot>(
      page,
      'GET',
      '/api/household',
      authToken,
      ''
    );
    if (household.name !== householdPlan.name) {
      throw new Error('The logged-in synthetic admin belongs to a different demo household.');
    }

    const configs = await apiJson<AiConfigSnapshot[]>(
      page,
      'GET',
      '/api/ai/configs',
      authToken,
      household.id
    );
    const matches = configs.filter((config) => config.name === DEMO_AI_CONFIG_NAME);
    if (matches.length > 1) throw new Error('The demo household has duplicate WebAPI configs.');
    const existing = matches[0];
    if (existing && existing.provider !== 'openai') {
      throw new Error('The existing demo WebAPI config has an incompatible provider.');
    }

    let config: AiConfigSnapshot;
    if (existing) {
      config = await apiJson<AiConfigSnapshot>(
        page,
        'PATCH',
        `/api/ai/configs/${encodeURIComponent(existing.id)}`,
        authToken,
        household.id,
        {
          baseUrl: options.baseUrl,
          apiKey: options.token,
          model: options.model,
          isActive: true
        }
      );
    } else {
      config = await apiJson<AiConfigSnapshot>(
        page,
        'POST',
        '/api/ai/configs',
        authToken,
        household.id,
        {
          name: DEMO_AI_CONFIG_NAME,
          provider: 'openai',
          baseUrl: options.baseUrl,
          apiKey: options.token,
          model: options.model,
          temperature: 0.7,
          maxTokens: 4096,
          concurrency: 0
        }
      );
    }
    if (!config.id || config.provider !== 'openai' || config.baseUrl !== options.baseUrl) {
      throw new Error('The demo household did not save the local WebAPI config.');
    }

    for (const functionKey of DEMO_AI_FUNCTION_KEYS) {
      await apiJson(
        page,
        'PUT',
        `/api/ai/function-providers/${encodeURIComponent(functionKey)}`,
        authToken,
        household.id,
        { configId: config.id }
      );
    }

    const savedConfigs = await apiJson<AiConfigSnapshot[]>(
      page,
      'GET',
      '/api/ai/configs',
      authToken,
      household.id
    );
    const saved = savedConfigs.find(({ id }) => id === config.id);
    if (
      !saved ||
      saved.model !== options.model ||
      !saved.isActive ||
      JSON.stringify([...saved.assignedFunctions].sort()) !==
        JSON.stringify([...DEMO_AI_FUNCTION_KEYS].sort()) ||
      JSON.stringify(savedConfigs).includes(options.token)
    ) {
      throw new Error('The demo household WebAPI config read-back did not match its seed.');
    }
  }

  if (new URL(page.url()).origin !== origin) {
    throw new Error('The demo WebAPI seed changed its local app origin.');
  }
}
