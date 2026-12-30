import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from './fixtures';
import { registerWithHousehold } from './helpers/auth';

async function capture(page: Page, name: string): Promise<void> {
  const directory = join(process.env.E2E_SCREENSHOT_DIR ?? '.e2e-screenshots', 'single-result');
  await mkdir(directory, { recursive: true });
  await page.screenshot({
    path: join(directory, `${test.info().project.name}-${name}.png`),
    animations: 'disabled'
  });
}

async function ensureMobileSidebarOpen(page: Page): Promise<void> {
  if (test.info().project.name !== 'mobile-chrome') return;
  const sidebar = page.locator('.sidebar');
  if (!(await sidebar.evaluate((element) => element.classList.contains('sidebar--open')))) {
    await page.locator('.header__menu').click();
  }
  await expect(sidebar).toHaveClass(/sidebar--open/);
}

/** Calls the real API with the session of the page. */
async function api(page: Page, method: string, path: string, body?: unknown): Promise<any> {
  return page.evaluate(
    async ([verb, url, payload]) => {
      const response = await fetch(`/api${url}`, {
        method: verb as string,
        headers: {
          authorization: `Bearer ${localStorage.getItem('hogar:v1:auth_token')}`,
          'content-type': 'application/json'
        },
        body: payload === undefined ? undefined : JSON.stringify(payload)
      });
      const json = await response.json();
      if (!response.ok) throw new Error(`${verb} ${url} ${response.status}`);
      return json.data;
    },
    [method, path, body] as const
  );
}

test('switching home from the menu shows the inventory of the new home', async ({ page }) => {
  await registerWithHousehold(page, '/pantry', 'Ana sintética');
  await api(page, 'POST', '/pantry/ingredients', {
    name: 'Arroz del primer hogar',
    category: 'other',
    quantity: 1,
    unit: 'kg'
  });
  const [first] = (await api(page, 'GET', '/household/memberships')).memberships;
  await api(page, 'POST', '/household', { name: 'Segundo hogar' });
  await api(page, 'POST', '/household/active', { householdId: first.id });
  await page.reload();
  await expect(page.getByText('Arroz del primer hogar').first()).toBeVisible();

  await ensureMobileSidebarOpen(page);
  await page.locator('[data-test="active-household-select"] .picker__trigger').click();
  const reloaded = page.waitForResponse(
    (response) => response.url().includes('/api/pantry/ingredients?pageSize=100') && response.ok()
  );
  await page.getByRole('option', { name: 'Segundo hogar' }).click();
  await reloaded;
  await expect(page.getByText('Arroz del primer hogar')).toHaveCount(0);
  await capture(page, 'other-home');
});

test('adding by hand joins the product that is already in the fridge', async ({ page }) => {
  await registerWithHousehold(page, '/pantry', 'Ana sintética');
  await api(page, 'POST', '/pantry/ingredients', {
    name: 'Bebida sintética',
    category: 'other',
    quantity: 1,
    unit: 'l',
    location: 'fridge'
  });
  await api(page, 'POST', '/pantry/ingredients', {
    name: 'Bebida sintética',
    category: 'other',
    quantity: 500,
    unit: 'ml'
  });
  const { ingredients } = await api(
    page,
    'GET',
    `/pantry/ingredients?search=${encodeURIComponent('Bebida sintética')}`
  );
  expect(ingredients).toEqual([expect.objectContaining({ quantity: 1.5, location: 'fridge' })]);
});

test('pasted lines are understood like typed ones and are counted', async ({ page }) => {
  await registerWithHousehold(page, '/shopping', 'Ana sintética');
  const list = await api(page, 'POST', '/shopping/lists', { name: 'Compra' });
  await api(page, 'POST', `/shopping/lists/${list.id}/items`, {
    name: 'Leche',
    quantity: 1,
    unit: 'l'
  });
  await page.goto(`/shopping/${list.id}`);
  await page.locator('[data-test="paste-open"]').click();
  await page
    .locator('[data-test="paste-input"] textarea, textarea[data-test="paste-input"]')
    .fill('2 l Leche\n1. Pan');
  await page.locator('[data-test="paste-submit"]').click();
  await expect(page.getByText('2 líneas añadidas')).toBeVisible();
  await capture(page, 'paste');
  const { items } = await api(page, 'GET', `/shopping/lists/${list.id}`);
  expect(items.map((item: any) => [item.name, item.quantity]).sort()).toEqual([
    ['Leche', 3],
    ['Pan', 1]
  ]);
});
