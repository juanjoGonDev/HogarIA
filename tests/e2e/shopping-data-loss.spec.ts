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

test('the suggested payment is the total of the line and closing again adds nothing', async ({
  page
}, testInfo) => {
  await registerWithHousehold(page, '/shopping', `pay-total-${testInfo.project.name}`);
  const api = await client(page);
  await api('POST', '/shopping/prices', {
    productName: 'Batido QA',
    store: 'Mercado QA',
    priceMinor: 130
  });
  const list = await api('POST', '/shopping/lists', { name: 'Compra QA', store: 'Mercado QA' });
  const item = await api('POST', `/shopping/lists/${list.id}/items`, {
    name: 'Batido QA',
    quantity: 3
  });
  await api('PATCH', `/shopping/lists/${list.id}/items/${item.id}`, { checked: true });
  const quantity = async () => {
    const products = await api('GET', '/pantry/ingredients');
    const rows = Array.isArray(products) ? products : (products.items ?? products.ingredients);
    return rows
      .filter((row: { name: string }) => row.name === 'Batido QA')
      .map((row: { quantity: number }) => row.quantity);
  };

  await page.goto(`/shopping/${list.id}`);
  await expect(page.locator('[data-test="total"]')).toHaveText('3,90 €');
  await page.locator('[data-test="complete"]').click();
  const sheet = page.locator('[data-test="pay-sheet"]');
  await expect(sheet).toBeVisible();
  await expect(page.locator('[data-test="pay-foot"]')).toContainText('3,90');
  await expect(page.locator('[data-test="pay-foot"]')).not.toContainText('11,70');
  const folder = resolve('.e2e-screenshots', 'shopping-data-loss');
  mkdirSync(folder, { recursive: true });
  await page.screenshot({
    path: join(folder, `${testInfo.project.name}-pay.png`),
    animations: 'disabled'
  });
  await page.locator('[data-test="pay-confirm"]').click();
  await expect(sheet).toBeHidden();
  await expect.poll(quantity).toEqual([3]);

  const { version } = await api('GET', `/shopping/lists/${list.id}`);
  await api('PATCH', `/shopping/lists/${list.id}`, { status: 'active', version });
  await page.goto(`/shopping/${list.id}`);
  await page.locator('[data-test="complete"]').click();
  await expect
    .poll(async () => (await api('GET', `/shopping/lists/${list.id}`)).status)
    .toBe('done');
  expect(await quantity()).toEqual([3]);
});

test('each line shows its own offer', async ({ page }, testInfo) => {
  await registerWithHousehold(page, '/shopping', `own-offer-${testInfo.project.name}`);
  const api = await client(page);
  const list = await api('POST', '/shopping/lists', { name: 'Ofertas QA' });
  const add = (name: string, offer?: { buy: number; take: number }) =>
    api('POST', `/shopping/lists/${list.id}/items`, { name, quantity: 3, priceMinor: 100, offer });
  await add('Yogur QA', { buy: 3, take: 2 });
  await add('Queso QA');
  await page.goto(`/shopping/${list.id}`);
  const sheet = page.locator('[data-test="edit-sheet"]');
  for (const [name, pressed] of [
    ['Yogur QA', 'true'],
    ['Queso QA', 'false'],
    ['Yogur QA', 'true']
  ]) {
    await page
      .locator('[data-test="item-row"]')
      .filter({ hasText: name })
      .getByRole('button', { name: 'Acciones de la línea' })
      .click();
    await expect(sheet.locator('[data-test="offer-preset"]', { hasText: '3x2' })).toHaveAttribute(
      'aria-pressed',
      pressed
    );
    await sheet.locator('[data-test="edit-close"]').click();
    await expect(sheet).toHaveCount(0);
  }
});
