import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from './fixtures';
import { readAccessToken, registerWithHousehold } from './helpers/auth';

async function capture(page: Page, name: string): Promise<void> {
  const directory = join(process.env.E2E_SCREENSHOT_DIR ?? '.e2e-screenshots', 'usable-screens');
  await mkdir(directory, { recursive: true });
  await page.screenshot({
    path: join(directory, `${test.info().project.name}-${name}.png`),
    animations: 'disabled'
  });
}

async function createList(page: Page): Promise<string> {
  const headers = { authorization: `Bearer ${await readAccessToken(page)}` };
  const list = await page.request.post('/api/shopping/lists', {
    headers,
    data: { name: 'Compra QA' }
  });
  const { id } = (await list.json()).data;
  const item = await page.request.post(`/api/shopping/lists/${id}/items`, {
    headers,
    data: { name: 'Batido QA', quantity: 3, offer: { buy: 3, take: 2 } }
  });
  expect(item.ok()).toBeTruthy();
  return id;
}

test('a shopping sheet fits a landscape phone and behaves like a dialog', async ({ page }) => {
  await registerWithHousehold(page, '/shopping', 'Ana sintética');
  const id = await createList(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto(`/shopping/${id}`);

  const offer = page.locator('[data-test="offer-chip"]');
  await offer.focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Editar línea' });
  await expect(sheet).toBeFocused();
  await expect(offer).toHaveCount(1);
  await expect(async () => {
    const box = await sheet.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(391);
  }).toPass({ timeout: 3000 });
  const done = sheet.getByRole('button', { name: /Hecho/i });
  await done.scrollIntoViewIfNeeded();
  await expect(done).toBeInViewport();
  await capture(page, 'landscape-sheet');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(offer).toBeFocused();

  await page.getByRole('button', { name: 'Compra QA' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-test="rename-input"]')).toBeVisible();
});

test('failed loads offer a retry instead of looking empty', async ({ page }) => {
  await registerWithHousehold(page, '/shopping', 'Ana sintética');
  const id = await createList(page);
  let failing = true;
  const fail = async (route: import('@playwright/test').Route) =>
    failing ? route.fulfill({ status: 500, json: { success: false } }) : route.fallback();
  await page.route(/\/api\/shopping\/lists(\?|$)/, fail);
  await page.route(`**/api/shopping/lists/${id}`, fail);
  await page.route('**/api/pantry/utensils', fail);

  for (const [path, message] of [
    ['/shopping', 'No se han podido cargar tus listas.'],
    [`/shopping/${id}`, 'No se ha podido cargar la lista.'],
    ['/pantry?tab=utensils', 'No se han podido cargar tus utensilios.']
  ]) {
    failing = true;
    await page.goto(path);
    await expect(page.getByText(message)).toBeVisible();
    if (path === `/shopping/${id}`) await capture(page, 'list-retry');
    failing = false;
    await page.locator('[data-test="load-retry"] button').click();
    await expect(page.getByText(message)).toHaveCount(0);
  }
});
