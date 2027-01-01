import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import Database from 'better-sqlite3';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { test } from './fixtures';
import { createHousehold, readAccessToken, registerAndGoto, registerUser } from './helpers/auth';
import { mockAiFunctionAvailable } from './helpers/ai';

const PRODUCT = 'Agua mineral';

async function price(page: Page, name: string, priceMinor: number, store: string): Promise<void> {
  const response = await page.request.post('/api/shopping/prices', {
    headers: { authorization: `Bearer ${await readAccessToken(page)}` },
    data: { productName: name, priceMinor, quantity: 1, unit: 'ud', store }
  });
  expect(response.ok()).toBeTruthy();
}

function propose(email: string, name: string, store: string, packCount: number): void {
  const database = new Database(process.env.DATABASE_PATH!);
  try {
    database.pragma('busy_timeout = 10000');
    const { household_id } = database
      .prepare('SELECT household_id FROM users WHERE email = ?')
      .get(email) as { household_id: string };
    const payload = {
      name,
      store,
      product: PRODUCT,
      brand: null,
      packCount,
      contentAmount: 1.5,
      contentUnit: 'l'
    };
    database
      .prepare(
        `INSERT INTO pending_actions (id, household_id, kind, dedupe_key, payload, source)
         VALUES (?, ?, 'product_link', ?, ?, 'receipt')`
      )
      .run(`${household_id}-${name}`, household_id, name, JSON.stringify(payload));
  } finally {
    database.close();
  }
}

async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const width = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth
  ]);
  expect(width[0]).toBeLessThanOrEqual(width[1]);
  const directory = resolve('.e2e-screenshots/pending-actions', testInfo.project.name);
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: `${directory}/${name}.png`, animations: 'disabled' });
}

test('suggested products are edited, accepted and compared by litre @pending', async ({
  page
}, testInfo) => {
  test.setTimeout(90_000);
  const email = await registerAndGoto(page, '/dashboard', 'pending-actions');
  await price(page, 'AGUA MIN 1,5', 60, 'Consum');
  await price(page, 'FONT 6X1,5', 270, 'Alcampo');
  propose(email, 'AGUA MIN 1,5', 'Consum', 1);
  propose(email, 'FONT 6X1,5', 'Alcampo', 1);
  propose(email, 'AGUA DE COCO', 'Consum', 1);

  await page.goto('/pending-actions');
  const rows = page.locator('[data-test="action-row"]');
  await expect(rows).toHaveCount(3);
  await capture(page, testInfo, 'inbox');

  await rows.filter({ hasText: 'FONT 6X1,5' }).getByRole('button').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('#link-packs').fill('6');
  await capture(page, testInfo, 'detail');
  await dialog.getByRole('button', { name: 'Aceptar', exact: true }).click();
  await expect(rows).toHaveCount(2);

  await rows.filter({ hasText: 'AGUA DE COCO' }).getByRole('checkbox').click();
  await page
    .locator('[data-test="actions-bulk"]')
    .getByRole('button', { name: 'Marcar como revisada' })
    .click();
  await expect(rows).toHaveCount(1);
  await page.getByRole('checkbox', { name: 'Seleccionar todo' }).click();
  await page.locator('[data-test="actions-bulk"]').getByRole('button', { name: 'Aceptar' }).click();
  await expect(page.locator('[data-test="actions-empty"]')).toBeVisible();

  await page.locator('[data-test="actions-tab-resolved"]').click();
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: 'AGUA DE COCO' })).toContainText('Revisada sin cambios');
  await capture(page, testInfo, 'history');

  const headers = { authorization: `Bearer ${await readAccessToken(page)}` };
  const created = await page.request.post('/api/pantry/ingredients', {
    headers,
    data: { name: PRODUCT, category: 'other', quantity: 1, unit: 'unit', location: 'pantry' }
  });
  const { data } = await created.json();
  await page.goto(`/pantry/inventario/${data.id}?tab=precios`);
  const offers = page.locator('[data-test="product-offer"]');
  await expect(offers).toHaveCount(2);
  await expect(offers.first()).toContainText('Alcampo');
  await expect(offers.first()).toContainText('0,30 €/l');
  await expect(offers.first()).toContainText('Más barato');
  await expect(offers.nth(1)).toContainText('0,40 €/l');
  await capture(page, testInfo, 'offers');

  const list = await page.request.post('/api/shopping/lists', {
    headers,
    data: { name: 'Compra' }
  });
  const listData = (await list.json()).data;
  const listId = listData.id ?? listData.list.id;
  await page.request.post(`/api/shopping/lists/${listId}/items`, {
    headers,
    data: { name: PRODUCT, quantity: 1, unit: 'ud' }
  });
  await page.goto(`/shopping/${listId}`);
  await expect(page.locator('[data-test="line-cheapest"]')).toHaveText(
    'Más barato en Alcampo · 0,30 €/l'
  );
  await capture(page, testInfo, 'list');
});

test('expired food, unsorted items and missing sizes are resolved from the inbox @pending', async ({
  page
}, testInfo) => {
  test.setTimeout(90_000);
  await registerAndGoto(page, '/dashboard', 'pending-kinds');
  const headers = { authorization: `Bearer ${await readAccessToken(page)}` };
  const add = async (data: Record<string, unknown>) =>
    expect(
      (
        await page.request.post('/api/pantry/ingredients', {
          headers,
          data: { category: 'dairy', quantity: 2, unit: 'unit', location: 'pantry', ...data }
        })
      ).ok()
    ).toBeTruthy();
  await add({
    name: 'Yogur griego con un nombre largo para el móvil',
    expirationDate: '2026-01-15'
  });
  await add({ name: 'Baguette rústica', category: 'other' });
  for (const [name, store] of [
    ['AGUA MIN', 'Consum'],
    ['AGUA FONT', 'Alcampo']
  ]) {
    await price(page, name, 60, store);
    const linked = await page.request.put('/api/products/link', {
      headers,
      data: { name, store, product: PRODUCT }
    });
    expect(linked.ok()).toBeTruthy();
  }

  await page.goto('/pending-actions');
  const rows = page.locator('[data-test="action-row"]');
  await expect(rows).toHaveCount(4);
  await capture(page, testInfo, 'kinds');
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 720 });
  await capture(page, testInfo, 'kinds-320');
  await page.setViewportSize(size);

  await page.locator('[data-test="actions-kind-product_size"]').click();
  await expect(rows).toHaveCount(2);
  await rows.filter({ hasText: 'AGUA MIN · Consum' }).getByRole('button').click();
  const dialog = page.getByRole('dialog');
  const accept = dialog.getByRole('button', { name: 'Aceptar', exact: true });
  await expect(accept).toBeDisabled();
  await dialog.locator('#link-content').fill('2');
  await dialog.locator('[data-test="link-unit"]').getByRole('button').first().click();
  await page.getByRole('option', { name: 'l', exact: true }).click();
  await accept.click();
  await expect(rows).toHaveCount(1);

  await page.locator('[data-test="actions-kind-all"]').click();
  await rows.filter({ hasText: 'Yogur griego' }).getByRole('button').click();
  await capture(page, testInfo, 'expired');
  await dialog.getByRole('button', { name: 'Retirar del inventario' }).click();
  await expect(rows).toHaveCount(2);
  await page.getByRole('checkbox', { name: 'Seleccionar todo' }).click();
  await page.locator('[data-test="actions-bulk"]').getByRole('button', { name: 'Aceptar' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('AGUA FONT');

  const { data } = await (await page.request.get('/api/pantry/ingredients', { headers })).json();
  const items = data.ingredients;
  expect(items.find((item: { name: string }) => item.name.startsWith('Baguette')).category).toBe(
    'bakery'
  );
  expect(items.find((item: { name: string }) => item.name.startsWith('Yogur'))?.quantity ?? 0).toBe(
    0
  );
});

test('an unread name can be classified by hand and the scan reports nothing new @pending', async ({
  page
}) => {
  await mockAiFunctionAvailable(page, 'shopping_pantry');
  await registerAndGoto(page, '/dashboard', 'pending-scan');
  await page.goto('/pending-actions');
  await page.locator('[data-test="actions-scan"] button').click();
  await expect(page.getByText('No hay nada nuevo que proponer')).toBeVisible();

  await price(page, PRODUCT, 60, 'Consum');
  const headers = { authorization: `Bearer ${await readAccessToken(page)}` };
  const created = await page.request.post('/api/pantry/ingredients', {
    headers,
    data: { name: PRODUCT, category: 'other', quantity: 1, unit: 'unit', location: 'pantry' }
  });
  const { data } = await created.json();
  await page.goto(`/pantry/inventario/${data.id}?tab=precios`);
  await page.getByRole('button', { name: `Cambiar producto y tamaño de ${PRODUCT}` }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#link-content').fill('2');
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Guardar' })).toBeDisabled();
  await dialog.locator('[data-test="link-unit"]').getByRole('button').first().click();
  await page.getByRole('option', { name: 'l', exact: true }).click();
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.locator('[data-test="product-offer"]')).toContainText('0,30 €/l');
});

test('logs are only for the administrators of the home @pending', async ({ page, browser }) => {
  await registerUser(page, 'Admin logs');
  await createHousehold(page, 'Casa logs');
  const inviteUrl = (await page.locator('.invite-card__code').innerText()).trim();
  const inviteCode = new URL(inviteUrl).pathname.split('/').at(-1)!;
  await expect(page.locator('.sidebar__nav a[href="/logs"]')).toHaveCount(1);

  const context = await browser.newContext({ locale: 'es-ES' });
  const member = await context.newPage();
  try {
    await registerUser(member, 'Miembro logs');
    await member.goto('/household');
    await member.getByRole('button', { name: /Unirse con código/i }).click();
    const join = member.getByRole('dialog', { name: 'Unirse a un Hogar' });
    await join.getByRole('textbox', { name: 'Código de invitación' }).fill(inviteCode);
    await join.getByRole('button', { name: 'Unirse', exact: true }).click();
    await expect(member.locator('.household-info__name')).toHaveText('Casa logs');
    await expect(member.locator('.sidebar__nav a[href="/logs"]')).toHaveCount(0);
    await member.goto('/logs');
    await expect(member).toHaveURL(/\/dashboard$/);
    const headers = { authorization: `Bearer ${await readAccessToken(member)}` };
    for (const request of [
      member.request.get('/api/logs', { headers }),
      member.request.delete('/api/logs', { headers })
    ]) {
      expect((await request).status()).toBe(403);
    }
  } finally {
    await context.close();
  }
});

test('a long inbox loads the next page on the way down @pending', async ({ page }, testInfo) => {
  const email = await registerAndGoto(page, '/dashboard', 'pending-scroll');
  for (let index = 0; index < 54; index += 1) propose(email, `AGUA ${index}`, 'Consum', 1);
  await page.goto('/pending-actions');
  const rows = page.locator('[data-test="action-row"]');
  await expect(rows).toHaveCount(50);
  await rows.nth(45).scrollIntoViewIfNeeded();
  await expect(rows).toHaveCount(54);
  await expect(page.getByRole('button', { name: 'Cargar más' })).toHaveCount(0);
  const names = await rows.locator('.actions__text').allInnerTexts();
  expect(new Set(names.filter((name) => name.includes('AGUA'))).size).toBe(54);
  await capture(page, testInfo, 'long-inbox');
});
