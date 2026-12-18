import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createDemoProviderBrowserEnvironment,
  createDemoProviderSeedEnvironments
} from './demo-provider-seed-env.mjs';

const TOKEN = 'demo-seed-secret-sentinel';

test('keeps the demo WebAPI bearer only in the Playwright seed process', () => {
  const source = {
    HOGARIA_DEMO_AI_PROVIDER_SEED: '1',
    HOGARIA_DEMO_WEBAPI_TOKEN: TOKEN,
    HOGARIA_DEMO_WEBAPI_MODEL: 'gpt-5',
    PATH: 'synthetic-path'
  };

  const environments = createDemoProviderSeedEnvironments(source, { demoMode: true });

  assert.equal(environments.server.HOGARIA_DEMO_WEBAPI_TOKEN, undefined);
  assert.equal(environments.browser.HOGARIA_DEMO_WEBAPI_TOKEN, undefined);
  assert.equal(environments.playwright.HOGARIA_DEMO_WEBAPI_TOKEN, TOKEN);
  assert.equal(environments.server.HOGARIA_DEMO_AI_PROVIDER_SEED, undefined);
  assert.equal(environments.browser.HOGARIA_DEMO_AI_PROVIDER_SEED, undefined);
  assert.equal(environments.server.PATH, source.PATH);
});

test('creates a browser launch environment without any demo seed credentials or controls', () => {
  const browserEnvironment = createDemoProviderBrowserEnvironment(
    {
      HOGARIA_DEMO_MODE: '1',
      HOGARIA_DEMO_AI_PROVIDER_SEED: '1',
      HOGARIA_DEMO_WEBAPI_TOKEN: TOKEN,
      HOGARIA_DEMO_WEBAPI_MODEL: 'gpt-5',
      HOGARIA_DEMO_WEBAPI_BASE_URL: 'http://127.0.0.1:3001/v1',
      PATH: 'synthetic-path'
    },
    { demoMode: true }
  );

  assert.equal(browserEnvironment.HOGARIA_DEMO_WEBAPI_TOKEN, undefined);
  assert.equal(browserEnvironment.HOGARIA_DEMO_AI_PROVIDER_SEED, undefined);
  assert.equal(browserEnvironment.HOGARIA_DEMO_WEBAPI_MODEL, undefined);
  assert.equal(browserEnvironment.HOGARIA_DEMO_WEBAPI_BASE_URL, undefined);
  assert.equal(browserEnvironment.PATH, 'synthetic-path');
});

test('rejects seed bearer outside explicit demo mode and strips unexpected bearer', () => {
  assert.throws(
    () => createDemoProviderSeedEnvironments({ HOGARIA_DEMO_AI_PROVIDER_SEED: '1' }),
    /demo mode/i
  );
  const environments = createDemoProviderSeedEnvironments(
    { HOGARIA_DEMO_WEBAPI_TOKEN: TOKEN },
    { demoMode: false }
  );
  assert.equal(environments.server.HOGARIA_DEMO_WEBAPI_TOKEN, undefined);
  assert.equal(environments.browser.HOGARIA_DEMO_WEBAPI_TOKEN, undefined);
  assert.equal(environments.playwright.HOGARIA_DEMO_WEBAPI_TOKEN, undefined);
});
