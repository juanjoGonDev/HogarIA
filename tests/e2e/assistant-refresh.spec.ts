import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from './fixtures';
import { mockAiFunctionAvailable } from './helpers/ai';
import { registerWithHousehold } from './helpers/auth';

test.use({ serviceWorkers: 'block' });

async function capture(page: Page, name: string): Promise<void> {
  const directory = join(process.env.E2E_SCREENSHOT_DIR ?? '.e2e-screenshots', 'assistant-refresh');
  await mkdir(directory, { recursive: true });
  await page.screenshot({
    path: join(directory, `${test.info().project.name}-${name}.png`),
    animations: 'disabled'
  });
}

test('the open inventory shows what the assistant has just added', async ({ page }) => {
  await mockAiFunctionAvailable(page, 'assistant');
  await page.route('**/api/ai/assistant/proposals', (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          id: '99999999-9999-4999-8999-999999999999',
          summary: 'Añade lentejas.',
          questions: [],
          actions: [
            {
              id: '11111111-1111-4111-8111-111111111111',
              kind: 'pantry.add_ingredient',
              domain: 'pantry',
              actionType: 'add_ingredient',
              title: 'Añadir lentejas',
              summary: 'Añade lentejas a la despensa.',
              dependsOn: [],
              warnings: [],
              selected: false,
              status: 'pending',
              payload: {
                name: 'Lentejas QA',
                category: 'other',
                quantity: 500,
                unit: 'g',
                expirationDate: null,
                location: 'pantry',
                notes: null
              }
            }
          ]
        }
      }
    })
  );
  await registerWithHousehold(page, '/pantry', 'Ana sintética');
  await expect(page.locator('[data-test="ai-assistant-open"]')).toBeVisible();
  await page.locator('[data-test="ai-assistant-open"]').click();
  await page.locator('[data-test="ai-assistant-prompt"]').fill('Añade lentejas');
  await page.locator('[data-test="ai-assistant-submit"] button').click();
  await page.locator('[data-test="ai-assistant-actions"]').getByRole('checkbox').click();
  await page.locator('[data-test="ai-assistant-continue"] button').click();
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/pantry/ingredients') && response.request().method() === 'POST'
  );
  await page.locator('[data-test="ai-assistant-confirm-submit"] button').click();
  expect((await saved).status()).toBe(201);

  await page.getByRole('dialog', { name: 'Asistente' }).locator('.modal__close').click();
  await expect(page.getByText('Lentejas QA').first()).toBeVisible();
  await capture(page, 'inventory');
});

test('a week of tasks that did not load can be loaded without leaving', async ({
  page,
  isMobile
}) => {
  await registerWithHousehold(page, '/household', 'Ana sintética');
  let failing = true;
  await page.route(/\/api\/household\/tasks/, (route) =>
    failing && route.request().method() === 'GET'
      ? route.fulfill({ status: 500, json: { success: false } })
      : route.fallback()
  );
  await page.goto('/household?tab=tasks');
  await expect(page.getByText('No se pudo cargar esta semana.')).toBeVisible();
  const reload = page.locator('[data-test="tasks-reload"]');
  await expect(reload).toHaveText('Reintentar');
  expect((await reload.boundingBox())!.height).toBeGreaterThanOrEqual(isMobile ? 44 : 40);
  await capture(page, 'tasks-retry');

  failing = false;
  await reload.click();
  await expect(page.getByText('No se pudo cargar esta semana.')).toHaveCount(0);
  await expect(reload).toHaveCount(0);
});
