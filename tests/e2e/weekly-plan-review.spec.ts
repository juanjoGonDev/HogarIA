import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from './fixtures';
import { mockAiFunctionAvailable } from './helpers/ai';
import { recipeCandidate } from './helpers/ai-recipe-candidate';
import { registerAndGoto } from './helpers/auth';

const FIRST_DAY = '2026-11-30';
const SECOND_WEEK_DAY = '2026-12-07';

const day = (date: string, name: string) => ({
  date,
  meals: Object.fromEntries(
    ['breakfast', 'lunch', 'snack', 'dinner'].map((type) => [
      type,
      type === 'lunch'
        ? { name, ingredients: ['lentejas'], time: 30 }
        : { name: '', ingredients: [], time: 0 }
    ])
  ),
  totalCalories: 520
});

test('revisa, ajusta con IA y aplica un plan de dos semanas', async ({ page }) => {
  const shots = resolve(process.env.E2E_SCREENSHOT_DIR ?? '.e2e-screenshots/weekly-planning');
  mkdirSync(shots, { recursive: true });
  await mockAiFunctionAvailable(page, ['planning', 'recipes']);
  await registerAndGoto(page, `/calendar/planning?startDate=${FIRST_DAY}`);

  await page.route('**/api/ai/plan-week/preview', (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          days: [
            day(FIRST_DAY, 'Lentejas sintéticas'),
            day('2026-12-01', 'Arroz sintético'),
            day(SECOND_WEEK_DAY, 'Sopa sintética')
          ],
          shoppingList: ['lentejas']
        }
      }
    })
  );
  await page.route('**/api/ai/generate-recipe', (route) => {
    const { recipeName } = route.request().postDataJSON() as { recipeName: string };
    return route.fulfill({
      json: { success: true, data: recipeCandidate(recipeName, 'Receta sintética completa.') }
    });
  });
  let failImprove = true;
  await page.route('**/api/ai/improve-recipe', (route) => {
    if (failImprove) {
      failImprove = false;
      return route.fulfill({ status: 502, json: { success: false } });
    }
    const { recipe } = route.request().postDataJSON() as { recipe: { name: string } };
    return route.fulfill({
      json: {
        success: true,
        data: {
          proposal: recipeCandidate(`${recipe.name} ligera`, 'Versión sintética ajustada.'),
          patch: {},
          scopes: ['details']
        }
      }
    });
  });

  await page.getByTestId('planning-range-end').fill('2026-12-13');
  await page.getByTestId('planning-people').click();
  await page.getByTestId('planning-generate').click();
  const review = page.getByTestId('planning-step-review');
  const names = review.getByTestId('planning-proposal-name');
  await expect(names).toHaveText(['Lentejas sintéticas', 'Arroz sintético', 'Sopa sintética']);

  await review.getByTestId('proposal-meal-move-later').first().getByRole('button').click();
  await expect(names).toHaveText(['Arroz sintético', 'Lentejas sintéticas', 'Sopa sintética']);

  await review.getByTestId('proposal-meal-open').first().getByRole('button').click();
  await expect(review.getByTestId('recipe-full-detail')).toBeVisible();
  await review.getByTestId('proposal-meal-edit').getByRole('button').click();
  await page.setViewportSize({ width: 1440, height: 960 });
  const nameField = await review.getByTestId('recipe-name-input').boundingBox();
  const recipeBody = await review.getByTestId('recipe-full-detail').boundingBox();
  expect(nameField!.y + nameField!.height).toBeLessThanOrEqual(recipeBody!.y);
  const batchWarning = await review.getByTestId('recipe-batch-warning').boundingBox();
  expect(Math.abs(batchWarning!.x - recipeBody!.x)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: resolve(shots, 'edit-1440.png'), fullPage: true });
  await review.getByTestId('proposal-meal-cancel').getByRole('button').click();

  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 568, height: 320 },
    { width: 768, height: 1024 },
    { width: 1440, height: 960 }
  ]) {
    await page.setViewportSize(viewport);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `overflow at ${viewport.width}px`
    ).toBeLessThanOrEqual(viewport.width);
    for (const control of await review
      .locator('.proposal-meal__actions button, .proposal-meal__select')
      .all()) {
      const box = await control.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
    }
    await page.screenshot({ path: resolve(shots, `review-${viewport.width}.png`), fullPage: true });
  }

  await review.getByTestId('proposal-meal-select').nth(0).check();
  await review.getByTestId('proposal-meal-select').nth(1).check();
  await review.getByTestId('proposal-chat-selected').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('proposal-chat-target')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(review.getByTestId('proposal-chat-selected')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByTestId('proposal-chat-target')).toHaveCount(2);
  await dialog.getByTestId('proposal-chat-feedback').fill('Hazlas más ligeras.');
  const send = dialog.getByTestId('proposal-chat-send').getByRole('button');
  await send.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(names.first()).toHaveText('Arroz sintético');
  await send.click();
  await expect(dialog.getByTestId('proposal-chat-target')).toHaveText([
    'Arroz sintético ligera',
    'Lentejas sintéticas ligera'
  ]);
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 568, height: 320 },
    { width: 1440, height: 960 }
  ]) {
    await page.setViewportSize(viewport);
    const apply = dialog.getByTestId('proposal-chat-apply').getByRole('button');
    await apply.scrollIntoViewIfNeeded();
    await expect(apply).toBeInViewport();
    const overflow = await dialog
      .locator('.modal__body')
      .evaluate((body) => body.scrollWidth - body.clientWidth);
    expect(overflow, `dialog overflow at ${viewport.width}px`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: resolve(shots, `chat-${viewport.width}.png`) });
  }
  await expect(names.first()).toHaveText('Arroz sintético');
  await dialog.getByTestId('proposal-chat-apply').getByRole('button').click();
  await expect(dialog).toHaveCount(0);
  await expect(names).toHaveText([
    'Arroz sintético ligera',
    'Lentejas sintéticas ligera',
    'Sopa sintética'
  ]);

  await page.reload();
  await expect(names.first()).toHaveText('Arroz sintético ligera');
  await page.getByRole('button', { name: 'Continuar' }).click();
  const saved = page.waitForResponse('**/api/calendar/weekly-plans/apply');
  await page.getByTestId('planning-apply').click();
  expect(await (await saved).json()).toMatchObject({ data: { created: 3, skipped: 0 } });

  await page.getByRole('button', { name: 'Semana siguiente' }).click();
  await expect(page.getByTestId('planning-list')).toContainText('Sopa sintética');
});
