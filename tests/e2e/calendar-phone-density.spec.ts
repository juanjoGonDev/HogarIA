import { mkdirSync } from 'node:fs';
import { expect, test } from './fixtures';
import { readAccessToken, registerAndGoto } from './helpers/auth';

test('week and month fit a phone without scrolling sideways', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chrome', 'Phone layout.');
  test.setTimeout(90_000);
  await registerAndGoto(page, '/calendar', 'calendar-density');
  const headers = { authorization: `Bearer ${await readAccessToken(page)}` };
  const today = await page.evaluate(() => new Date().toLocaleDateString('sv-SE'));
  const names = ['Tostadas con tomate', 'Lentejas estofadas', 'Fruta', 'Crema de calabaza'];
  for (const [index, mealType] of ['breakfast', 'lunch', 'snack', 'dinner'].entries()) {
    const response = await page.request.post('/api/calendar/meals', {
      headers,
      data: { date: today, mealType, customMeal: names[index] }
    });
    expect(response.status(), await response.text()).toBe(201);
  }
  for (let index = 0; index < 4; index++) {
    const response = await page.request.post('/api/calendar/events', {
      headers,
      data: { title: `Cita ${index + 1}`, date: today, allDay: index === 0, kind: 'personal' }
    });
    expect(response.ok(), await response.text()).toBeTruthy();
  }
  const directory = '.e2e-screenshots/calendar-density';
  mkdirSync(directory, { recursive: true });
  const original = page.viewportSize()!;

  for (const size of [original, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(size);
    await page.goto('/calendar?view=week');
    const viewport = page.locator('.tl__viewport');
    await expect(page.locator('.tl__block').first()).toBeAttached();
    const [scrollWidth, clientWidth] = await viewport.evaluate((element) => [
      element.scrollWidth,
      element.clientWidth
    ]);
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    for (const day of await page.locator('.tl__daynum').all()) {
      const box = (await day.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(size.width + 1);
      expect(box.width).toBeGreaterThanOrEqual(39.5);
      expect(box.height).toBeGreaterThanOrEqual(43.5);
    }
    const grid = (await viewport.boundingBox())!;
    if (size.height > 600) {
      expect(Math.abs(grid.y + grid.height - size.height)).toBeLessThanOrEqual(12);
    }
    await page.screenshot({ path: `${directory}/week-${size.width}.png`, animations: 'disabled' });
  }

  await page.setViewportSize(original);
  await page.goto('/calendar?view=month');
  const cell = page.locator('.cal-cell.is-today');
  await expect(cell).toBeVisible();
  const month = (await page.locator('.cal-month').boundingBox())!;
  expect(month.y + month.height).toBeLessThanOrEqual(original.height + 1);
  const shown = await cell.locator('.cal-evt, .cal-event__open').count();
  expect(shown).toBeGreaterThanOrEqual(3);
  await expect(cell.locator('.cal-cell__more')).toContainText(String(8 - shown));
  const more = (await cell.locator('.cal-cell__more').boundingBox())!;
  const bounds = (await cell.boundingBox())!;
  expect(more.y + more.height).toBeLessThanOrEqual(bounds.y + bounds.height + 1);
  await page.screenshot({ path: `${directory}/month.png`, animations: 'disabled' });

  await page.locator('[data-test="calendar-more"]').click();
  const meals = page.locator('[data-test="layer-meals"]');
  await expect(meals).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: `${directory}/options.png`, animations: 'disabled' });
  await meals.click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /hay categorías ocultas/ })).toBeVisible();
  await expect(cell.locator('.cal-event__open')).toHaveCount(0);

  await cell.click();
  await expect(page).toHaveURL(/view=day/);
  await expect(page.locator('[data-test="timeline-add-meal"]')).toBeVisible();
});
