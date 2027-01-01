import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { registerWithHousehold } from './helpers/auth';

async function client(page: Page) {
  const token = await page.evaluate(() => window.localStorage.getItem('hogar:v1:auth_token'));
  return async (method: string, path: string, data?: unknown) => {
    const response = await page.request.fetch(`/api${path}`, {
      method,
      headers: { authorization: `Bearer ${token}` },
      data
    });
    expect(response.ok(), path).toBeTruthy();
    return (await response.json()).data;
  };
}

const row = (page: Page, name: string) => page.locator('[data-test="item-row"]', { hasText: name });

test('the list opens, changes and survives a reload without a connection, and syncs once', async ({
  page,
  context
}, testInfo) => {
  test.slow();
  await registerWithHousehold(page, '/shopping', `offline-${testInfo.project.name}`);
  const api = await client(page);
  const list = await api('POST', '/shopping/lists', { name: 'Compra QA', store: 'Mercado QA' });
  await api('POST', `/shopping/lists/${list.id}/items`, { name: 'Leche QA', quantity: 2 });
  await api('POST', `/shopping/lists/${list.id}/items`, { name: 'Huevos QA', quantity: 1 });

  await page.goto(`/shopping/${list.id}`);
  const status = page.locator('[data-test="sync-status"]');
  await expect(row(page, 'Leche QA')).toBeVisible();
  await expect(status).toHaveText('Guardado');

  const withWorker = await page.evaluate(
    async () =>
      'serviceWorker' in navigator &&
      (await fetch('/ngsw.json').then((answer) =>
        (answer.headers.get('content-type') ?? '').includes('json')
      ))
  );
  if (withWorker) {
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await expect
      .poll(() => page.evaluate(async () => (await caches.keys()).length), { timeout: 40_000 })
      .toBeGreaterThan(0);
    await page.reload();
    await expect(row(page, 'Leche QA')).toBeVisible();
    await context.setOffline(true);
  } else {
    // The development server does not install the worker: only the API goes missing.
    await page.route('**/api/**', (route) => route.abort('internetdisconnected'));
  }

  await page.locator('[data-test="add-input"]').fill('Pan QA');
  await page.locator('[data-test="add-input"]').press('Enter');
  await expect(row(page, 'Pan QA')).toBeVisible();
  await expect(status).toHaveText('Sin conexión · 1 sin enviar');
  await row(page, 'Pan QA').getByRole('checkbox').click();
  await expect(row(page, 'Pan QA')).toBeHidden();
  await expect(status).toHaveText('Sin conexión · 2 sin enviar');

  await page.reload();
  await expect(row(page, 'Leche QA')).toBeVisible();
  await expect(row(page, 'Pan QA')).toBeHidden();
  await expect(status).toHaveText('Sin conexión · 2 sin enviar');

  const folder = resolve('.e2e-screenshots', 'offline-shopping');
  mkdirSync(folder, { recursive: true });
  await page.screenshot({
    path: join(folder, `${testInfo.project.name}-offline.png`),
    animations: 'disabled'
  });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const right = (selector: string) =>
    page.locator(selector).evaluate((element) => element.getBoundingClientRect().right);
  expect(
    Math.abs((await right('[data-test="sync-status"]')) - (await right('.detail__bar')))
  ).toBeLessThanOrEqual(1);

  await api(
    'PATCH',
    `/shopping/lists/${list.id}/items/${(await api('GET', `/shopping/lists/${list.id}`)).items[0].id}`,
    {
      quantityDelta: 3
    }
  );
  if (withWorker) await context.setOffline(false);
  else {
    await page.unroute('**/api/**');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
  }
  await expect(status).toHaveText('Guardado', { timeout: 30_000 });
  const saved = (await api('GET', `/shopping/lists/${list.id}`)).items;
  expect(
    saved.map((item: { name: string; quantity: number; checked: number }) => [
      item.name,
      item.quantity,
      item.checked
    ])
  ).toEqual([
    ['Leche QA', 5, 0],
    ['Huevos QA', 1, 0],
    ['Pan QA', 1, 1]
  ]);
});
