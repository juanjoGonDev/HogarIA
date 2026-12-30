import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { Page, expect } from '@playwright/test';
import { test } from './fixtures';
import { registerAndGoto } from './helpers/auth';

async function api(page: Page, path: string): Promise<any> {
  const token = await page.evaluate(() => window.localStorage.getItem('hogar:v1:auth_token'));
  const response = await page.request.get(path, { headers: { authorization: `Bearer ${token}` } });
  expect(response.ok(), path).toBeTruthy();
  return (await response.json()).data;
}

function seedReceipt(userId: string, beforeHousehold: boolean): string {
  const runDirectory = process.env.E2E_RUN_DIR;
  const databasePath = process.env.DATABASE_PATH;
  if (!runDirectory || !databasePath) throw new Error('E2E needs isolated temporary paths');
  const inside = relative(resolve(runDirectory), resolve(databasePath));
  if (isAbsolute(inside) || inside.startsWith('..')) throw new Error('Database is not isolated');
  const id = `receipt-category-${randomUUID()}`;
  const database = new Database(databasePath);
  try {
    database
      .prepare(
        `INSERT INTO receipts (id, user_id, household_id, status, store, purchase_date, currency, total_minor,
           file_url, file_kind, file_name, file_bytes)
         VALUES (?, ?, (SELECT household_id FROM users WHERE id = ? AND ?), 'review', 'Mercado QA', '2026-01-05', 'EUR', 450, ?, 'png', 'synthetic.png', 8)`
      )
      .run(id, userId, userId, beforeHousehold ? 0 : 1, `/api/uploads/receipts/${id}.png`);
    database
      .prepare(
        `INSERT INTO receipt_items (id, receipt_id, name, quantity, unit, category, price_minor, confidence, position)
         VALUES (?, ?, 'Pienso QA', 1, 'lata', 'other', 450, 0.99, 0)`
      )
      .run(`${id}-food`, id);
  } finally {
    database.close();
  }
  return id;
}

for (const beforeHousehold of [false, true]) {
  test(`a category can be created and assigned while reviewing a receipt uploaded ${beforeHousehold ? 'before' : 'after'} joining a household`, async ({
    page
  }, testInfo) => {
    await registerAndGoto(page, '/receipts', 'receipt-category');
    const user = await api(page, '/api/auth/profile');
    await page.goto(`/receipts/${seedReceipt(user.id, beforeHousehold)}`);

    const trigger = page.getByRole('button', { name: /^Categoría:/ });
    await expect(trigger).toContainText('Otros');
    await trigger.click();
    const search = page.getByPlaceholder('Buscar o crear…');
    await expect(search).toBeFocused();

    await search.fill('Panad');
    await expect(page.getByRole('option', { name: /Panadería/ })).toBeVisible();
    await search.press('Enter');
    await expect(trigger).toContainText('Panadería');

    await trigger.click();
    await search.fill('Mascotas');
    const create = page.getByRole('option', { name: /Mascotas.*crear categoría/ });
    await expect(create).toBeVisible();
    const folder = resolve('.e2e-screenshots', 'receipt-category');
    mkdirSync(folder, { recursive: true });
    await page.screenshot({
      path: join(folder, `${testInfo.project.name}.png`),
      animations: 'disabled'
    });
    await page.route('**/api/pantry/categories', (route) => route.abort(), { times: 1 });
    await search.press('Enter');
    await expect(
      page.getByText('No se pudo crear la categoría. Puedes reintentarlo.')
    ).toBeVisible();
    await expect(trigger).toContainText('Panadería');

    await trigger.click();
    await search.fill('Mascotas');
    await create.click();
    await expect(trigger).toContainText('Mascotas');

    await trigger.click();
    await search.fill('mascótas');
    await search.press('Enter');
    await expect(trigger).toContainText('Mascotas');
    const categories = await api(page, '/api/pantry/categories?limit=100');
    expect(
      categories.filter((category: { name: string }) => /masc/i.test(category.name))
    ).toHaveLength(1);

    await page.reload();
    await expect(trigger).toContainText('Mascotas');
    await page.locator('[data-test="confirmar-ticket"] button').click();
    await expect(page.locator('[data-test="ticket-confirmed"]')).toBeVisible();
    await page.goto('/pantry');
    const product = async () => {
      const products = await api(page, '/api/pantry/ingredients');
      const rows = Array.isArray(products) ? products : (products.items ?? products.ingredients);
      return rows.find((item: { name: string }) => item.name.startsWith('Pienso QA'));
    };
    expect((await product()).category).toBe('mascotas');

    const row = page.locator('tr.ingredient-item').filter({ hasText: 'Pienso QA' });
    await row.locator('[data-test^="pantry-editar-"]').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('#pantry-ingredient-unit')).toHaveValue('lata');
    await dialog.locator('[data-test="pantry-picker-categoria"] button').first().click();
    await page.getByRole('option', { name: /Panadería/ }).click();
    await page.screenshot({
      path: join(folder, `${testInfo.project.name}-unit.png`),
      animations: 'disabled'
    });
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(await product()).toMatchObject({ category: 'bakery', unit: 'lata' });

    await page.goto(`/pantry/inventario/${(await product()).id}/editar`);
    const unit = page.locator('[data-test="editar-campo-unidad"] button').first();
    await expect(unit).toContainText('lata');
    await page.locator('[data-test="editar-campo-categoria"] button').first().click();
    await page.getByRole('option', { name: /Mascotas/ }).click();
    await page.getByRole('button', { name: /^Guardar/ }).click();
    await page.waitForURL(/\/pantry\/inventario\/[^/]+$/);
    expect(await product()).toMatchObject({ category: 'mascotas', unit: 'lata' });

    await page.goto(`/pantry/products/${(await product()).id}`);
    await expect(
      page.locator('[data-test="gestor-productos-campo-unidad"] button').first()
    ).toContainText('lata');
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' && response.url().includes('/pantry/products/')
    );
    await page.getByRole('button', { name: /^Guardar/ }).click();
    expect((await saved).ok()).toBeTruthy();
    expect(await product()).toMatchObject({ category: 'mascotas', unit: 'lata' });

    const longName = `Pienso QA ${'x'.repeat(130)}`;
    const database = new Database(process.env.DATABASE_PATH!);
    database
      .prepare('UPDATE ingredients SET name = ? WHERE id = ?')
      .run(longName, (await product()).id);
    database.close();
    await page.goto(`/pantry/inventario/${(await product()).id}/editar`);
    await unit.click();
    await page.getByRole('option', { name: /Unidades/ }).click();
    await page.getByRole('button', { name: /^Guardar/ }).click();
    await page.waitForURL(/\/pantry\/inventario\/[^/]+$/);
    expect(await product()).toMatchObject({
      name: longName,
      category: 'mascotas',
      unit: 'unit'
    });
  });
}
