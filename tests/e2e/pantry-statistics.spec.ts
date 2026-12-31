import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import Database from 'better-sqlite3';
import { expect, test } from './fixtures';
import { readAccessToken, registerAndGoto } from './helpers/auth';

test('the statistics tab shows where the money goes and what is at home', async ({
  page
}, testInfo) => {
  await registerAndGoto(page, '/pantry?tab=statistics', 'pantry-statistics');
  await expect(page.locator('[data-test="statistics-empty"]')).toBeVisible();

  const headers = { authorization: `Bearer ${await readAccessToken(page)}` };
  const created = await page.request.post('/api/pantry/ingredients', {
    headers,
    data: {
      name: 'Yogur sintético',
      category: 'dairy',
      quantity: 4,
      unit: 'unit',
      location: 'fridge'
    }
  });
  const { id } = (await created.json()).data;
  const database = new Database(process.env.DATABASE_PATH!);
  try {
    const owner = database
      .prepare('SELECT user_id, household_id FROM ingredients WHERE id = ?')
      .get(id) as { user_id: string; household_id: string | null };
    for (const [monthsAgo, store, total] of [
      [0, 'Mercado Azul', 4250],
      [1, 'Mercado Azul', 8900],
      [1, 'Tienda Verde de la Avenida Principal', 3120],
      [3, 'Tienda Verde de la Avenida Principal', 6075]
    ] as const) {
      const receipt = randomUUID();
      database
        .prepare(
          `INSERT INTO receipts (id, user_id, household_id, status, store, purchase_date, total_minor,
                                 file_url, file_kind, confirmed_at)
           VALUES (?, ?, ?, 'confirmed', ?, date('now', 'start of month', ?), ?, 'synthetic.png', 'png', CURRENT_TIMESTAMP)`
        )
        .run(receipt, owner.user_id, owner.household_id, store, `-${monthsAgo} months`, total);
      for (const [name, category, share] of [
        ['Leche entera', 'dairy', 0.2],
        ['Pechuga de pollo de corral en bandeja familiar', 'meat', 0.5],
        ['Manzanas', 'fruits', 0.3]
      ] as const) {
        database
          .prepare(
            'INSERT INTO receipt_items (id, receipt_id, name, category, price_minor) VALUES (?, ?, ?, ?, ?)'
          )
          .run(randomUUID(), receipt, name, category, Math.round(total * share));
      }
    }
  } finally {
    database.close();
  }

  await page.reload();
  const statistics = page.locator('[data-test="pantry-statistics"]');
  const reading = page.locator('[data-test="statistics-month"]');
  await expect(reading).toContainText('42,50');
  await expect(statistics).toContainText('Pechuga de pollo');
  await expect(statistics.locator('.stats__column')).toHaveCount(6);
  await statistics.locator('.stats__column').nth(4).focus();
  await expect(reading).toContainText('120,20');
  await expect(reading).toContainText('2 tickets');

  const directory = '.e2e-screenshots/pantry-statistics';
  mkdirSync(directory, { recursive: true });
  const original = page.viewportSize()!;
  const capture = async (name: string) => {
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, name).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: `${directory}/${testInfo.project.name}-${name}.png`,
      animations: 'disabled',
      fullPage: true
    });
  };
  await capture('spending');
  await page.getByRole('button', { name: '12 meses' }).click();
  await expect(statistics.locator('.stats__column')).toHaveCount(12);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await capture('spending-320-dark');
  await page.setViewportSize(original);

  await page.locator('[data-test="statistics-stock"]').click();
  await expect(statistics).toContainText('Nevera');
  await capture('stock');
});
