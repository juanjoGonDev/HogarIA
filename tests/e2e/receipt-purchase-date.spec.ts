import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { Page, TestInfo, expect } from '@playwright/test';
import { test } from './fixtures';
import { registerAndGoto } from './helpers/auth';

const TOKEN_KEY = 'hogar:v1:auth_token';

async function api(page: Page, method: string, path: string, body?: unknown): Promise<any> {
  const token = await page.evaluate((key) => window.localStorage.getItem(key), TOKEN_KEY);
  const response = await page.request.fetch(path, {
    method,
    headers: { authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { data: body })
  });
  expect(response.ok(), `${method} ${path}: ${response.status()}`).toBeTruthy();
  return (await response.json()).data;
}

function seedReceipt(userId: string, purchaseDate: string | null): string {
  const runDirectory = process.env.E2E_RUN_DIR;
  const databasePath = process.env.DATABASE_PATH;
  if (!runDirectory || !databasePath) throw new Error('E2E needs isolated temporary paths');
  const inside = relative(resolve(runDirectory), resolve(databasePath));
  if (isAbsolute(inside) || inside.startsWith('..')) {
    throw new Error('DATABASE_PATH must stay inside the isolated test directory');
  }
  const id = `receipt-date-${randomUUID()}`;
  const database = new Database(databasePath);
  try {
    database
      .prepare(
        `INSERT INTO receipts (id, user_id, status, store, purchase_date, currency, total_minor,
           file_url, file_kind, file_name, file_bytes)
         VALUES (?, ?, 'review', 'Mercado QA', ?, 'EUR', 300, ?, 'png', 'synthetic.png', 8)`
      )
      .run(id, userId, purchaseDate, `/api/uploads/receipts/${id}.png`);
    const line = database.prepare(
      `INSERT INTO receipt_items (id, receipt_id, name, quantity, unit, category, price_minor, confidence, position)
       VALUES (?, ?, ?, 1, 'ud', 'dairy', ?, 0.99, ?)`
    );
    line.run(`${id}-milk`, id, 'Leche QA', 120, 0);
    line.run(`${id}-butter`, id, 'Mantequilla QA', 180, 1);
  } finally {
    database.close();
  }
  return id;
}

async function productId(page: Page, name: string): Promise<string> {
  const products = await api(page, 'GET', '/api/pantry/ingredients');
  const rows = Array.isArray(products) ? products : (products.items ?? products.ingredients);
  return rows.find((row: { name: string }) => row.name === name).id;
}

async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const folder = resolve('.e2e-screenshots', 'receipt-purchase-date');
  mkdirSync(folder, { recursive: true });
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (animation) =>
          animation.playState !== 'running' ||
          animation.effect?.getComputedTiming().iterations === Infinity
      )
  );
  await page.screenshot({ path: join(folder, `${testInfo.project.name}-${name}.png`) });
}

async function expectNoOverflow(page: Page): Promise<void> {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  ).toBeLessThanOrEqual(0);
}

test('the price history uses the receipt date and lets the user correct it', async ({
  page
}, testInfo) => {
  await registerAndGoto(page, '/receipts', 'receipt-date');
  const user = await api(page, 'GET', '/api/auth/profile');
  const id = seedReceipt(user.id, '2026-01-04');

  await page.goto(`/receipts/${id}`);
  const receiptDate = page.getByLabel('Fecha de compra', { exact: true });
  await expect(receiptDate).toHaveValue('2026-01-04');

  await receiptDate.fill('2999-01-01');
  await expect(page.getByText('La fecha no puede ser futura.')).toBeVisible();
  await expect(page.locator('[data-test="save-receipt-metadata"] button')).toBeDisabled();
  await receiptDate.fill('2026-01-05');
  await page.locator('[data-test="confirmar-ticket"] button').click();
  await expect(page.locator('[data-test="ticket-confirmed"]')).toBeVisible();
  await expect(page.getByText('También cambia en el historial de precios.')).toBeVisible();
  await receiptDate.scrollIntoViewIfNeeded();
  await capture(page, testInfo, 'receipt');

  await page.goto(`/pantry/inventario/${await productId(page, 'Leche QA')}?tab=precios`);
  const row = page.locator('[data-test^="item-precio-"]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('5 de enero de 2026');
  await row.scrollIntoViewIfNeeded();
  await capture(page, testInfo, 'history');

  const edit = row.getByRole('button', { name: 'Cambiar la fecha', exact: true });
  const box = await edit.boundingBox();
  if (testInfo.project.name === 'mobile-chrome') {
    expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  }
  await edit.click();
  const dialog = page.getByRole('dialog', { name: 'Cambiar la fecha' });
  const historyDate = dialog.getByLabel('Fecha', { exact: false });
  const save = dialog.getByRole('button', { name: 'Guardar', exact: true });
  await expect(historyDate).toHaveValue('2026-01-05');
  await expect(save).toBeDisabled();
  await expect(dialog).toContainText('Cambia también la fecha del ticket');
  await capture(page, testInfo, 'dialog');
  await historyDate.fill('2999-01-01');
  await expect(dialog.getByRole('alert')).toHaveText('La fecha no puede ser futura.');
  await expect(save).toBeDisabled();

  await page.route('**/api/shopping/prices/*', (route) => route.abort(), { times: 1 });
  await historyDate.fill('2024-02-29');
  await save.click();
  await expect(save).toBeEnabled();
  await expect(historyDate).toHaveValue('2024-02-29');
  await historyDate.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(row).toContainText('29 de febrero de 2024');

  await page.reload();
  await expect(row).toContainText('29 de febrero de 2024');
  await page.goto(`/pantry/inventario/${await productId(page, 'Mantequilla QA')}?tab=precios`);
  await expect(row).toContainText('29 de febrero de 2024');
  for (const width of [320, 641, 768]) {
    await page.setViewportSize({ width, height: 800 });
    await expectNoOverflow(page);
  }
  await page.goto(`/receipts/${id}`);
  await expect(receiptDate).toHaveValue('2024-02-29');
});

test('a receipt without a date warns before confirming and can be dated later', async ({
  page
}, testInfo) => {
  await registerAndGoto(page, '/receipts', 'receipt-undated');
  const user = await api(page, 'GET', '/api/auth/profile');
  const id = seedReceipt(user.id, null);
  await page.goto(`/receipts/${id}`);
  await expect(
    page.getByText('Sin fecha, los precios usarán el día de la confirmación.')
  ).toBeVisible();
  await capture(page, testInfo, 'undated');
  await page.locator('[data-test="confirmar-ticket"] button').click();
  await expect(page.locator('[data-test="ticket-confirmed"]')).toBeVisible();

  await page.getByLabel('Fecha de compra', { exact: true }).fill('2026-01-05');
  await page.locator('[data-test="save-receipt-metadata"] button').click();
  await expect(page.getByText('Cambios guardados')).toBeVisible();
  const prices = await api(page, 'GET', '/api/shopping/prices?limit=50');
  expect(prices.map((price: { observed_at: string }) => price.observed_at)).toEqual([
    '2026-01-05',
    '2026-01-05'
  ]);
});

test('another household member can correct the store of confirmed prices', async ({
  page,
  browser
}, testInfo) => {
  await registerAndGoto(page, '/receipts', 'receipt-store-owner');
  const user = await api(page, 'GET', '/api/auth/profile');
  const id = seedReceipt(user.id, '2026-01-05');
  await api(page, 'POST', `/api/receipts/${id}/confirm`);
  const household = await api(page, 'GET', '/api/household');

  const context = await browser.newContext({
    locale: 'es-ES',
    viewport: page.viewportSize(),
    isMobile: testInfo.project.use.isMobile,
    hasTouch: testInfo.project.use.hasTouch
  });
  try {
    const member = await context.newPage();
    await registerAndGoto(member, '/household', 'receipt-store-member');
    await api(member, 'POST', '/api/household/join', { inviteCode: household.inviteCode });
    await member.goto(`/receipts/${id}`);
    const store = member.getByLabel('Tienda', { exact: true });
    await expect(store).toHaveValue('Mercado QA');
    await store.fill('Tienda corregida QA');
    await member.getByRole('button', { name: 'Guardar cambios', exact: true }).click();
    await expect(
      member.getByRole('button', { name: 'Guardar cambios', exact: true })
    ).toBeDisabled();
  } finally {
    await context.close();
  }

  await page.goto(`/pantry/inventario/${await productId(page, 'Leche QA')}?tab=precios`);
  const row = page.locator('[data-test^="item-precio-"]');
  await expect(row).toContainText('Tienda corregida QA');
  await expect(row).not.toContainText('Mercado QA');
  await row.scrollIntoViewIfNeeded();
  await capture(page, testInfo, 'store-corrected');
  await expectNoOverflow(page);
});
