import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from './fixtures';
import { registerWithHousehold } from './helpers/auth';

async function capture(page: Page, name: string): Promise<void> {
  const directory = join(
    process.env.E2E_SCREENSHOT_DIR ?? '.e2e-screenshots',
    'home-switch-reload'
  );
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
    // Pages below a section show a back button, so the menu opens by swiping from the edge.
    await expect(page.locator('[data-gesture-ready="true"]')).toBeAttached();
    const touch = await page.context().newCDPSession(page);
    const at = (type: string, x: number) =>
      touch.send('Input.dispatchTouchEvent', {
        type: type as 'touchStart',
        touchPoints: type === 'touchEnd' ? [] : [{ x, y: 400 }]
      });
    await at('touchStart', 4);
    for (const x of [40, 110, 180, 250]) await at('touchMove', x);
    await at('touchEnd', 250);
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

async function openSecondHome(page: Page): Promise<void> {
  await ensureMobileSidebarOpen(page);
  await page.locator('[data-test="active-household-select"] .picker__trigger').click();
  await page.getByRole('option', { name: 'Segundo hogar' }).click();
}

/** Two homes, each with a product that expires today; the first one stays active. */
async function prepareHomes(page: Page): Promise<string> {
  await registerWithHousehold(page, '/pantry', 'Ana sintética');
  const today = await page.evaluate(() => new Date().toLocaleDateString('sv'));
  const add = (name: string) =>
    api(page, 'POST', '/pantry/ingredients', {
      name,
      category: 'other',
      quantity: 1,
      unit: 'kg',
      expirationDate: today
    });
  const added = await add('Yogur del primer hogar');
  const [first] = (await api(page, 'GET', '/household/memberships')).memberships;
  await api(page, 'POST', '/household', { name: 'Segundo hogar' });
  await add('Queso del segundo hogar');
  await api(page, 'POST', '/household/active', { householdId: first.id });
  return added.id;
}

for (const path of ['/dashboard', '/pantry/caducidades', '/pantry/products?filter=in-pantry']) {
  test(`${path} shows the data of the new home after switching`, async ({ page }) => {
    await prepareHomes(page);
    await page.goto(path);
    const shown = (name: string) => page.getByText(name).filter({ visible: true }).first();
    await expect(shown('Yogur del primer hogar')).toBeVisible();

    await openSecondHome(page);
    await expect(shown('Queso del segundo hogar')).toBeVisible();
    await expect(page.getByText('Yogur del primer hogar')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await capture(page, path.replace(/\W+/g, '-').slice(1));
  });
}

test('an open product of the previous home closes when switching', async ({ page }) => {
  const id = await prepareHomes(page);
  await page.goto(`/pantry/inventario/${id}`);
  await expect(page.getByText('Yogur del primer hogar').first()).toBeVisible();

  await openSecondHome(page);
  await expect(page).toHaveURL(/\/pantry(\?.*)?$/);
  await expect(page.getByText('Queso del segundo hogar').first()).toBeAttached();
  await expect(page.getByText('Yogur del primer hogar')).toHaveCount(0);
});
