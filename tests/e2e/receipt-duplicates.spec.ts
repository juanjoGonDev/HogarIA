import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, type TestInfo } from '@playwright/test';
import Database from 'better-sqlite3';
import { test } from './fixtures';
import { mockAiFunctionAvailable } from './helpers/ai';
import { registerAndGoto } from './helpers/auth';

const DIR = process.env.E2E_SCREENSHOT_DIR ?? '.e2e-screenshots/duplicates';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('synthetic receipt')
]);

function inDatabase<T>(work: (db: Database.Database) => T): T {
  const path = process.env.DATABASE_PATH;
  if (!process.env.E2E_RUN_DIR || !path) throw new Error('E2E needs its isolated database');
  const db = new Database(path);
  try {
    return work(db);
  } finally {
    db.close();
  }
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  mkdirSync(DIR, { recursive: true });
  await page.screenshot({
    path: join(DIR, `${name}-${testInfo.project.name}.png`),
    animations: 'disabled'
  });
}

async function send(page: Page) {
  await page
    .locator('app-receipts input[type="file"]')
    .first()
    .setInputFiles({ name: 'ticket.png', mimeType: 'image/png', buffer: PNG });
  await page.locator('[data-test="ticket-enviar"]').click();
}

test('the same receipt twice is caught before and after reading it', async ({ page }, testInfo) => {
  await mockAiFunctionAvailable(page, 'shopping_pantry');
  await registerAndGoto(page, '/receipts');
  const uploaded = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().endsWith('/api/receipts')
  );
  await send(page);
  const { id } = (await (await uploaded).json()).data as { id: string };
  await expect
    .poll(() =>
      inDatabase((db) => db.prepare('SELECT status FROM receipts WHERE id = ?').pluck().get(id))
    )
    .toBe('failed');
  inDatabase((db) => {
    db.prepare(
      `UPDATE receipts SET status = 'confirmed', store = 'Mercado Norte', error_code = NULL,
              purchase_date = date('now', '-1 day'), total_minor = 3240 WHERE id = ?`
    ).run(id);
    const line = db.prepare(
      `INSERT INTO receipt_items (id, receipt_id, name, quantity, category, price_minor)
       VALUES (?, ?, ?, 1, 'other', ?)`
    );
    line.run(`${id}-1`, id, 'Leche entera', 95);
    line.run(`${id}-2`, id, 'Aceite de oliva', 895);
    const again = `${id}-again`;
    db.prepare(
      `INSERT INTO receipts (id, user_id, household_id, status, store, purchase_date, total_minor,
                             file_url, file_kind, file_name)
       SELECT ?, user_id, household_id, 'review', 'MERCADO NORTE S.A.', purchase_date, total_minor,
              '/api/uploads/receipts/otra.png', 'png', 'otra.png' FROM receipts WHERE id = ?`
    ).run(again, id);
    line.run(`${again}-1`, again, 'Leche ent. brik', 95);
    line.run(`${again}-2`, again, 'Aceite oliva', 895);
  });

  await page.reload();
  await send(page);
  const dialog = page.getByRole('dialog', { name: 'Este ticket ya está subido' });
  await expect(dialog).toContainText('Mercado Norte');
  await capture(page, testInfo, 'upload');
  await dialog.getByRole('button', { name: 'Es el mismo' }).click();
  await expect(page.locator('[data-test="ticket-enviar"]')).toHaveCount(0);

  const row = page.locator('[data-test="ticket-history-item"]', { hasText: 'Posible duplicado' });
  await expect(row).toHaveCount(1);
  await row.getByRole('link').click();
  const alert = page.locator('[data-test="ticket-duplicate"]');
  await expect(alert).toContainText('100 % igual');
  await expect(alert).toContainText('32,40 €');
  await capture(page, testInfo, 'alert');
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize(size);

  await page.locator('[data-test="confirmar-ticket"] button').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
  await expect(alert).toBeVisible();
  await alert.getByRole('button', { name: 'Es el mismo' }).click();
  await expect(alert).toContainText('Archivado como duplicado');
  await expect(page.locator('[data-test="confirmar-ticket"]')).toHaveCount(0);
  await capture(page, testInfo, 'archived');
  await alert.getByRole('button', { name: 'Recuperar' }).click();
  await expect(page.locator('[data-test="confirmar-ticket"]')).toBeVisible();
  await expect(alert).toHaveCount(0);
});
