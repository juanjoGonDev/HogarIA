import { test } from './fixtures';
import { configureDemoAiProviders } from './helpers/demo-ai-provider-seeds';

test('configura los cuatro hogares demo para IA mediante WebAPI local', async ({ page }) => {
  test.setTimeout(2 * 60 * 1000);
  test.skip(
    process.env.HOGARIA_DEMO_AI_PROVIDER_SEED !== '1',
    'Solo demo:seed configura proveedores; las suites normales no tienen credenciales WebAPI.'
  );

  if (process.env.HOGARIA_DEMO_MODE !== '1' || process.env.HOGARIA_DEMO_RUN !== '1') {
    throw new Error('Demo AI provider seeding requires the exact persistent demo environment.');
  }
  await page.goto('/auth/login');
  await configureDemoAiProviders(page, {
    token: process.env.HOGARIA_DEMO_WEBAPI_TOKEN ?? '',
    model: process.env.HOGARIA_DEMO_WEBAPI_MODEL ?? '',
    baseUrl: process.env.HOGARIA_DEMO_WEBAPI_BASE_URL ?? ''
  });
});
