import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from './fixtures';
import { registerWithHousehold } from './helpers/auth';

test('buying a product and adding it by hand end in the same row', async ({ page }, testInfo) => {
  await registerWithHousehold(page, '/pantry', `single-stock-${testInfo.project.name}`);
  const token = await page.evaluate(() => window.localStorage.getItem('hogar:v1:auth_token'));
  const headers = { authorization: `Bearer ${token}` };
  const send = async (method: string, path: string, data?: unknown) => {
    const response = await page.request.fetch(`/api/shopping${path}`, { method, headers, data });
    expect(response.ok(), path).toBeTruthy();
    return (await response.json()).data;
  };
  const list = await send('POST', '/lists', { name: 'Compra QA' });
  const item = await send('POST', `/lists/${list.id}/items`, {
    name: 'Batido QA',
    quantity: 500,
    unit: 'ml',
    priceMinor: 1
  });
  await send('PATCH', `/lists/${list.id}/items/${item.id}`, { checked: true });
  await send('POST', `/lists/${list.id}/complete`);

  await page.reload();
  const row = page.locator('tr.ingredient-item').filter({ hasText: /batido qa/i });
  await expect(row).toHaveCount(1);
  await page.getByRole('button', { name: '+ Agregar', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Agregar Ingrediente' });
  await dialog.locator('input#ingredientName').fill('batido qa');
  await dialog.locator('input#quantity').fill('1');
  await dialog.locator('select[name="unit"]').selectOption('l');
  await dialog.getByRole('button', { name: 'Agregar', exact: true }).click();
  await expect(dialog).toBeHidden();

  await expect(row).toHaveCount(1);
  await expect(row).toContainText('1500');
  await page.reload();
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('1500');
  const folder = resolve('.e2e-screenshots', 'single-stock-flow');
  mkdirSync(folder, { recursive: true });
  await page.screenshot({
    path: join(folder, `${testInfo.project.name}.png`),
    animations: 'disabled'
  });
});
