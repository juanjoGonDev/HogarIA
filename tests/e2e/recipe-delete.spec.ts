import { mkdirSync } from 'node:fs';
import { expect, test } from './fixtures';
import { readAccessToken, registerAndGoto } from './helpers/auth';

test('a planned recipe is deleted from its page and the meal stays in the calendar', async ({
  page
}, testInfo) => {
  test.setTimeout(90_000);
  await registerAndGoto(page, '/recipes', 'recipe-delete');
  const headers = { authorization: `Bearer ${await readAccessToken(page)}` };
  const created = await page.request.post('/api/recipes', {
    headers,
    data: {
      name: 'Guiso de verduras con arroz integral QA',
      description: 'Receta sintética.',
      servings: 2,
      ingredients: [{ name: 'Tomate', quantity: 100, unit: 'g' }],
      steps: [{ stepNumber: 1, instruction: 'Cortar el tomate.' }]
    }
  });
  expect(created.status(), await created.text()).toBe(201);
  const recipe = ((await created.json()) as { data: { id: string; name: string } }).data;
  const date = new Date().toISOString().slice(0, 10);
  const meal = await page.request.post('/api/calendar/meals', {
    headers,
    data: { date, mealType: 'lunch', recipeId: recipe.id }
  });
  expect(meal.ok(), await meal.text()).toBeTruthy();

  const directory = `.e2e-screenshots/recipe-delete/${testInfo.project.name}`;
  mkdirSync(directory, { recursive: true });
  const capture = (name: string) =>
    page.screenshot({ path: `${directory}/${name}.png`, animations: 'disabled' });
  const remove = page.getByRole('button', { name: 'Borrar receta', exact: true });
  await page.goto(`/recipes?recipe=${recipe.id}`);
  await expect(remove).toBeVisible();
  await capture('page');

  const original = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 740 });
  const favorite = await page.locator('[data-test="recipe-favorite-toggle"] button').boundingBox();
  const target = await remove.boundingBox();
  expect(Math.abs(target!.width - favorite!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(target!.height - favorite!.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(target!.y - favorite!.y)).toBeLessThanOrEqual(1);
  expect(target!.x + target!.width).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await capture('page-320');
  await page.setViewportSize(original);

  await remove.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await expect(dialog).toContainText(recipe.name);
  await capture('confirm');
  await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(remove).toBeVisible();

  await remove.click();
  await dialog.getByRole('button', { name: 'Borrar receta', exact: true }).click();
  await expect(page.locator('.toast--success')).toContainText('Receta borrada');
  await expect(page).not.toHaveURL(/recipe=/);
  await expect(page.locator('[data-test="recipe-list-heading"]').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: recipe.name })).toHaveCount(0);
  await capture('list');

  const range = await page.request.get(`/api/calendar/range?startDate=${date}&endDate=${date}`, {
    headers
  });
  expect(await range.text()).toContain(recipe.name);
  expect((await page.request.get(`/api/recipes/${recipe.id}`, { headers })).status()).toBe(404);
});
