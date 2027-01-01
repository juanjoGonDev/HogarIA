import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, type TestInfo } from '@playwright/test';
import Database from 'better-sqlite3';
import { test } from './fixtures';
import { backControl } from './helpers/app-bar';
import { registerAndGoto } from './helpers/auth';

const DIR = process.env.E2E_SCREENSHOT_DIR ?? '.e2e-screenshots/history';
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

async function seed(page: Page, write: (db: Database.Database, user: User) => void) {
  const path = process.env.DATABASE_PATH;
  if (!process.env.E2E_RUN_DIR || !path) throw new Error('E2E needs its isolated database');
  const profile = await page.request.get('/api/auth/profile', {
    headers: {
      authorization: `Bearer ${await page.evaluate(() => localStorage.getItem('hogar:v1:auth_token'))}`
    }
  });
  const { id } = ((await profile.json()) as { data: { id: string } }).data;
  const db = new Database(path);
  try {
    const user = db.prepare('SELECT id, household_id FROM users WHERE id = ?').get(id) as User;
    db.transaction(() => write(db, user))();
  } finally {
    db.close();
  }
}
type User = { id: string; household_id: string | null };

const settle = (page: Page) =>
  page.evaluate(async () => {
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished)
    );
  });

async function capture(page: Page, testInfo: TestInfo, name: string) {
  mkdirSync(DIR, { recursive: true });
  await settle(page);
  await page.screenshot({ path: join(DIR, `${name}-${testInfo.project.name}.png`) });
}

async function fitsNarrowScreens(page: Page) {
  const size = page.viewportSize()!;
  for (const width of [320, 393]) {
    await page.setViewportSize({ width, height: 800 });
    await settle(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width
    );
  }
  await page.setViewportSize(size);
}

test('receipts are searched, filtered and cleared from their own page', async ({
  page
}, testInfo) => {
  await registerAndGoto(page, '/receipts');
  await seed(page, (db, { id, household_id }) => {
    const add = db.prepare(
      `INSERT INTO receipts (id, user_id, household_id, status, store, purchase_date, total_minor,
                             file_url, file_kind, file_name, created_at, confirmed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '/api/uploads/receipts/x.png', 'png', 'x.png', ?, ?)`
    );
    const receipt = (key: string, status: string, store: string, age: number) =>
      add.run(
        `${id}-${key}`,
        id,
        household_id,
        status,
        store,
        daysAgo(age).slice(0, 10),
        8529,
        daysAgo(age),
        status === 'confirmed' ? daysAgo(age) : null
      );
    receipt('new', 'confirmed', 'Mercado Norte', 2);
    receipt('failed', 'failed', 'Frutería Sur', 5);
    receipt('old', 'confirmed', 'Panadería Sol', 90);
    receipt('pending', 'review', 'Droguería Luz', 120);
    db.prepare(
      `INSERT INTO receipt_items (id, receipt_id, name, quantity, category)
       VALUES (?, ?, 'Café molido', 1, 'pantry')`
    ).run(`${id}-coffee`, `${id}-new`);
  });
  await page.reload();
  const all = (await page.locator('[data-test="receipt-history-link"]').boundingBox())!;
  const first = (await page.locator('[data-test="ticket-history-item"]').first().boundingBox())!;
  expect(all.y + all.height).toBeLessThanOrEqual(first.y);
  expect(all.x + all.width).toBeCloseTo(first.x + first.width, 0);
  await capture(page, testInfo, 'tickets');
  await page.locator('[data-test="receipt-history-link"]').click();
  await expect(page).toHaveURL(/\/receipts\/history$/);

  const rows = page.locator('[data-test="ticket-history-item"]');
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toContainText('Mercado Norte');
  await expect(rows.first()).toContainText('85,29 €');
  await capture(page, testInfo, 'receipts');
  await fitsNarrowScreens(page);

  const search = page.getByLabel('Buscar', { exact: true });
  await search.fill('cafe');
  await expect(rows).toHaveCount(1);
  await rows.first().getByRole('link').click();
  await expect(page).toHaveURL(/-new$/);
  await backControl(page).click();
  await expect(search).toHaveValue('cafe');
  await expect(rows).toHaveCount(1);
  await search.fill('nada de nada');
  await expect(page.locator('[data-test="history-empty"]')).toBeVisible();
  await search.fill('');
  await expect(rows).toHaveCount(4);

  await page.getByRole('button', { name: 'Filtros' }).click();
  await page.getByRole('button', { name: /^Estado/ }).click();
  await page.getByRole('option', { name: 'Falló' }).click();
  await expect(page.getByRole('button', { name: 'Filtros (1)' })).toBeVisible();
  await expect(rows).toHaveCount(1);
  await page.getByRole('button', { name: /^Estado/ }).click();
  await page.getByRole('option', { name: 'Todos los estados' }).click();
  await page.getByLabel('Hasta', { exact: true }).fill(daysAgo(60).slice(0, 10));
  await expect(rows).toHaveCount(2);
  await page.getByLabel('Hasta', { exact: true }).fill('');

  const retention = page.locator('[data-test="history-retention"]');
  await expect(retention.locator('summary')).toContainText('Apagado');
  await retention.locator('summary').click();
  const toggle = retention.getByRole('switch');
  await toggle.click();
  await expect(retention.locator('summary')).toContainText('A los 30 días');
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: 'Droguería Luz' })).toHaveCount(1);
  await capture(page, testInfo, 'receipts-retention');
  await retention.getByRole('button', { name: /^Cuándo se borra/ }).click();
  await page.getByRole('option', { name: 'A los 180 días' }).click();
  await expect(rows).toHaveCount(4);
  await page.reload();
  await expect(retention.locator('summary')).toContainText('A los 180 días');
  await page.getByRole('button', { name: 'Filtros' }).click();
  await retention.locator('summary').click();
  await toggle.click();
  await expect(retention.locator('summary')).toContainText('Apagado');
});

test('the AI page tells what runs now from what it did', async ({ page }, testInfo) => {
  await registerAndGoto(page, '/dashboard');
  await seed(page, (db, { id, household_id }) => {
    const add = db.prepare(
      `INSERT INTO ai_jobs (id, user_id, household_id, kind, status, subject, error_code,
                            created_at, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const job = (key: string, kind: string, status: string, subject: string | null, age: number) =>
      add.run(
        `${id}-${key}`,
        id,
        household_id,
        kind,
        status,
        subject,
        status === 'failed' ? 'TIMEOUT' : null,
        daysAgo(age),
        daysAgo(age),
        status === 'running' ? null : new Date(Date.parse(daysAgo(age)) + 42_000).toISOString()
      );
    for (let index = 0; index < 53; index += 1)
      job(`photo-${index}`, 'photo_generation', 'done', `Producto ${index}`, 1 + index);
    job('plan', 'weekly_plan', 'failed', null, 0.5);
    db.prepare("UPDATE ai_jobs SET lease_until = datetime('now', '+1 hour')").run();
  });
  // The worker owns real running jobs, so what runs now is answered here.
  let working = true;
  await page.route('**/api/ai/activity/running', (route) =>
    route.fulfill({
      json: {
        data: working
          ? [
              {
                id: 'now',
                kind: 'photo_generation',
                status: 'running',
                about: 'Plátano de Canarias',
                errorCode: null,
                createdAt: daysAgo(0),
                startedAt: daysAgo(0),
                finishedAt: null,
                photoId: null,
                reviewsPhoto: 0
              }
            ]
          : []
      }
    })
  );
  await page.goto('/ai-activity');
  const now = page.locator('[data-test="ai-running"]');
  await expect(now).toContainText('Foto: Plátano de Canarias');
  const rows = page.locator('[data-test="history-list"] [data-test="ai-history-item"]');
  await expect(rows).toHaveCount(50);
  await expect(rows.first()).toContainText('Plan semanal');
  await expect(rows.first()).toContainText('Falló');
  await expect(rows.nth(1)).toContainText('42 s');
  await capture(page, testInfo, 'ai');
  await fitsNarrowScreens(page);
  const asked: string[] = [];
  let offline = true;
  await page.route('**/api/ai/activity?*', (route) => {
    asked.push(new URL(route.request().url()).searchParams.get('offset')!);
    return offline ? route.fulfill({ status: 500, json: {} }) : route.continue();
  });
  await rows.nth(20).scrollIntoViewIfNeeded();
  expect(asked).toEqual([]);
  await rows.nth(45).scrollIntoViewIfNeeded();
  const retry = page.locator('[data-test="history-list"]').getByRole('button', {
    name: 'Reintentar'
  });
  await expect(retry).toBeVisible();
  await rows.nth(20).scrollIntoViewIfNeeded();
  await rows.last().scrollIntoViewIfNeeded();
  expect(asked).toEqual(['50']);
  offline = false;
  await retry.click();
  await expect(rows).toHaveCount(54);
  await expect(page.locator('[data-test="load-more-history"]')).toHaveCount(0);
  await capture(page, testInfo, 'ai-end');

  await page.getByLabel('Buscar', { exact: true }).fill('producto 52');
  await expect(rows).toHaveCount(1);
  await page.getByLabel('Buscar', { exact: true }).fill('');
  await page.getByRole('button', { name: 'Filtros' }).click();
  await page.getByRole('button', { name: /^Tipo/ }).click();
  await page.getByRole('option', { name: 'Plan semanal' }).click();
  await expect(rows).toHaveCount(1);
  working = false;
  await expect(now).toContainText('La IA no está haciendo nada.');
});

test('each AI request opens with its photo, what was asked and the answer', async ({
  page
}, testInfo) => {
  await registerAndGoto(page, '/dashboard');
  const picture = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 600, height: 400 });
    const paint = canvas.getContext('2d')!;
    paint.fillStyle = '#f2c14e';
    paint.fillRect(0, 0, 600, 400);
    return canvas.toDataURL('image/webp').split(',')[1];
  });
  const photo = Buffer.from(picture, 'base64');
  await seed(page, (db, { id, household_id }) => {
    const photoId = randomBytes(12).toString('hex');
    db.prepare(
      `INSERT INTO recipe_image_assets
        (id, image_data, mime_type, alt_text, author, license_name, license_url, source_url)
       VALUES (?, ?, 'image/webp', 'Plátano', '', '', '', '')`
    ).run(photoId, photo);
    const add = (key: string, kind: string, status: string, subject: string | null) =>
      db
        .prepare(
          `INSERT INTO ai_jobs (id, user_id, household_id, kind, status, subject, error_code,
                                created_at, started_at, finished_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', '-1 hour'), datetime('now', '-1 hour'),
                   datetime('now', '-59 minutes'))`
        )
        .run(`${id}-${key}`, id, household_id, kind, status, subject, subject ? null : 'TIMEOUT');
    add('draw', 'photo_generation', 'done', 'Plátano');
    add('plan', 'weekly_plan', 'failed', null);
    db.prepare(
      `INSERT INTO ai_job_details (job_id, request_json, answer, photo_id) VALUES (?, ?, ?, ?)`
    ).run(
      `${id}-draw`,
      JSON.stringify([
        { role: 'system', text: 'Responde en JSON.', files: [] },
        { role: 'user', text: `Dibuja un plátano. ${'Detalle largo. '.repeat(120)}`, files: [] }
      ]),
      JSON.stringify({ quality: 9, problem: '' }),
      photoId
    );
  });
  await page.goto('/ai-activity');
  const row = page.locator('[data-test="ai-history-item"]', { hasText: 'Foto: Plátano' });
  await expect(row.locator('img')).toBeVisible();
  await row.getByRole('link').click();
  await expect(page.getByRole('heading', { name: 'Foto: Plátano' })).toBeVisible();
  const big = page.locator('[data-test="ai-detail-photo"]');
  await expect.poll(() => big.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(600);
  await expect(page.locator('[data-test="ai-answer"] pre')).toContainText('"quality": 9');
  await expect(page.locator('[data-test="ai-prompt"] pre')).toContainText('Dibuja un plátano.');
  await expect(page.locator('[data-test="ai-instructions"] pre')).toBeHidden();
  await capture(page, testInfo, 'ai-detail');
  await fitsNarrowScreens(page);
  await backControl(page).click();
  await page.locator('[data-test="ai-history-item"]', { hasText: 'Plan semanal' }).click();
  await expect(page.locator('.ai-detail')).toContainText('no se guardó el texto');
  await capture(page, testInfo, 'ai-detail-failed');
});
