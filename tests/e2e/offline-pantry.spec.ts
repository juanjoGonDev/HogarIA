import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { registerWithHousehold } from './helpers/auth';
import { cutConnection } from './helpers/connection';

async function client(page: Page) {
  const token = await page.evaluate(() => window.localStorage.getItem('hogar:v1:auth_token'));
  return async (method: string, path: string, data?: unknown) => {
    const response = await page.request.fetch(`/api/pantry/ingredients${path}`, {
      method,
      headers: { authorization: `Bearer ${token}` },
      data
    });
    expect(response.ok(), path).toBeTruthy();
    return (await response.json()).data;
  };
}

const row = (page: Page, name: string) => page.locator('tr.ingredient-item', { hasText: name });

test('the inventory opens, changes and survives a reload without a connection, and syncs once', async ({
  page
}, testInfo) => {
  test.slow();
  await registerWithHousehold(page, '/pantry', `offline-pantry-${testInfo.project.name}`);
  const api = await client(page);
  const flour = await api('POST', '', { name: 'Harina QA', quantity: 2, unit: 'kg' });
  await api('POST', '', { name: 'Tomate QA', quantity: 3, unit: 'unit' });
  await page.goto('/pantry');
  await expect(row(page, 'Harina QA')).toBeVisible();
  const status = page.locator('[data-test="sync-status"]');
  await expect(status).toHaveCount(0);

  const plus = row(page, 'Harina QA').getByRole('button', { name: 'Añadir una unidad' });
  await plus.click();
  await expect(row(page, 'Harina QA')).toContainText('3 kg');
  await expect(plus).toBeFocused();
  await expect.poll(async () => (await api('GET', `/${flour.id}`)).quantity).toBe(3);

  const reconnect = await cutConnection(page, row(page, 'Harina QA'));
  await plus.click();
  await expect(row(page, 'Harina QA')).toContainText('4 kg');
  await expect(status).toHaveText('Sin conexión · 1 sin enviar');

  await page.getByRole('button', { name: '+ Agregar', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Agregar Ingrediente' });
  await dialog.locator('input#ingredientName').fill('Arroz QA');
  await dialog.locator('input#quantity').fill('1');
  await dialog.locator('select[name="unit"]').selectOption('kg');
  await dialog.getByRole('button', { name: 'Agregar', exact: true }).click();
  await row(page, 'Arroz QA').getByRole('button', { name: 'Añadir una unidad' }).click();
  await expect(row(page, 'Arroz QA')).toContainText('2 kg');
  await row(page, 'Tomate QA').getByRole('button', { name: 'Eliminar ingrediente' }).click();
  await page.locator('.modal-overlay').getByRole('button', { name: 'Eliminar' }).click();
  await expect(row(page, 'Tomate QA')).toHaveCount(0);
  await expect(status).toHaveText('Sin conexión · 3 sin enviar');

  await page.reload();
  await expect(row(page, 'Harina QA')).toContainText('4 kg');
  await expect(row(page, 'Arroz QA')).toContainText('2 kg');
  await expect(row(page, 'Tomate QA')).toHaveCount(0);
  await expect(status).toHaveText('Sin conexión · 3 sin enviar');

  const folder = resolve('.e2e-screenshots', 'offline-pantry');
  mkdirSync(folder, { recursive: true });
  await page.screenshot({
    path: join(folder, `${testInfo.project.name}-offline.png`),
    animations: 'disabled'
  });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);

  await api('PATCH', `/${flour.id}`, { quantity: 5000, unit: 'g' });
  await reconnect();
  await expect(status).toHaveCount(0, { timeout: 30_000 });
  await expect(row(page, 'Harina QA')).toContainText('6000 g');
  const saved = async () =>
    (await api('GET', '?pageSize=100')).ingredients
      .filter((item: { quantity: number }) => item.quantity > 0)
      .map(
        (item: { name: string; quantity: number; unit: string }) =>
          `${item.name}: ${item.quantity} ${item.unit}`
      )
      .sort();
  await expect.poll(saved).toEqual(['Arroz QA: 2 kg', 'Harina QA: 6000 g']);
  await expect(row(page, 'Arroz QA')).toContainText('2 kg');
  await expect(row(page, 'Tomate QA')).toHaveCount(0);
});
