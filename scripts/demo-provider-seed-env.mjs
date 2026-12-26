const TOKEN_ENV = 'HOGARIA_DEMO_WEBAPI_TOKEN';
const SEED_OPT_IN_ENV = 'HOGARIA_DEMO_AI_PROVIDER_SEED';
const SEED_ONLY_ENV = [
  SEED_OPT_IN_ENV,
  TOKEN_ENV,
  'HOGARIA_DEMO_WEBAPI_MODEL',
  'HOGARIA_DEMO_WEBAPI_BASE_URL'
];

export function createDemoProviderSeedEnvironments(environments, { demoMode = false } = {}) {
  const isProcessEnvironmentMap =
    environments &&
    typeof environments === 'object' &&
    'server' in environments &&
    'browser' in environments &&
    'playwright' in environments;
  const source = isProcessEnvironmentMap
    ? environments
    : { server: environments, browser: environments, playwright: environments };
  const server = { ...source.server };
  const browser = { ...source.browser };
  const playwright = { ...source.playwright };
  const seedEnabled = source.playwright?.[SEED_OPT_IN_ENV] === '1';

  if (seedEnabled && !demoMode) {
    throw new Error('Demo provider seeding requires the explicit demo mode.');
  }
  for (const key of SEED_ONLY_ENV) {
    delete server[key];
    delete browser[key];
    if (!seedEnabled) delete playwright[key];
  }

  return { server, browser, playwright };
}

export function createDemoProviderBrowserEnvironment(environment, options) {
  return createDemoProviderSeedEnvironments(environment, options).browser;
}
