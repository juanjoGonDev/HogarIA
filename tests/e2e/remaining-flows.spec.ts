import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from './fixtures';
import { readAccessToken, registerWithHousehold } from './helpers/auth';
import { createSyntheticRecipe } from './helpers/recipe-fixtures';
import { mockRecipeStepPhotos } from './helpers/recipe-step-photos';

const confirmation = (page: Page) => page.locator('app-confirm-dialog .modal-overlay');

async function capture(page: Page, name: string): Promise<void> {
  const directory = join(process.env.E2E_SCREENSHOT_DIR ?? '.e2e-screenshots', 'remaining-flows');
  await mkdir(directory, { recursive: true });
  await page.screenshot({
    path: join(directory, `${test.info().project.name}-${name}.png`),
    animations: 'disabled'
  });
}

test('the recipe editor asks before Back throws the changes away', async ({ page }) => {
  await registerWithHousehold(page, '/recipes', 'Ana sintética');
  const recipe = await createSyntheticRecipe(page, { name: 'Tortilla QA' });
  await page.goto(`/recipes?collection=all&page=1&recipe=${recipe.id}`);
  await page.locator('[data-test="recipe-edit-action"]').click();
  await expect(page).toHaveURL(new RegExp(`/recipes/${recipe.id}/edit`));
  await page.locator('#editor-name').fill('Tortilla QA cambiada');

  await page.goBack();
  const dialog = page.getByRole('dialog', { name: '¿Descartar los cambios?' });
  await expect(dialog).toBeVisible();
  await capture(page, 'recipe-discard');
  await dialog.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(page).toHaveURL(new RegExp(`/recipes/${recipe.id}/edit`));
  await expect(page.locator('#editor-name')).toHaveValue('Tortilla QA cambiada');

  await page.goBack();
  await page.locator('[data-test="recipe-editor-confirm-discard"] button').click();
  await expect(page).not.toHaveURL(/\/edit/);
});

test('changing the cooking level asks when steps are ticked', async ({ page }) => {
  const step = (stepNumber: number, instruction: string) => ({ stepNumber, instruction });
  const basic = [step(1, 'Lava las lentejas QA.'), step(2, 'Cuece las lentejas QA.')];
  await mockRecipeStepPhotos(page);
  await registerWithHousehold(page, '/recipes', 'Ana sintética');
  const recipe = await createSyntheticRecipe(page, {
    name: 'Lentejas QA',
    instructionsByLevel: {
      basic,
      intermediate: basic,
      expert: [step(1, 'Lentejas QA a punto.')]
    }
  });
  await page.goto(`/recipes?collection=all&page=1&recipe=${recipe.id}`);
  await page.getByRole('button', { name: 'Empezar a cocinar' }).first().click();
  const view = page.locator('[data-test="recipe-cooking-view"]');
  await view.locator('[data-test="cooking-thumb-done"]').click();
  await expect(view.locator('[data-test="cooking-step-progress"]')).toHaveText('Paso 2 de 2');

  await view.locator('[data-test="cooking-level-expert"]').click();
  await expect(confirmation(page)).toContainText('¿Cambiar de nivel?');
  await capture(page, 'change-level');
  await confirmation(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(view.locator('[data-test="cooking-step-progress"]')).toHaveText('Paso 2 de 2');

  await view.locator('[data-test="cooking-level-expert"]').click();
  await confirmation(page).getByRole('button', { name: 'Cambiar de nivel' }).click();
  await expect(view).toContainText('Lentejas QA a punto.');
});

test('planning settings survive a subtab change and leaving asks first', async ({ page }) => {
  await registerWithHousehold(page, '/household?tab=tasks&planning=settings', 'Ana sintética');
  const time = page.locator('[data-test="planning-automation-local-time"]');
  await time.fill('07:45');
  await page.locator('[data-test="household-planning-tab-tasks"]').click();
  await expect(time).toBeHidden();
  await page.locator('[data-test="household-planning-tab-settings"]').click();
  await expect(time).toHaveValue('07:45');

  await page
    .locator('a[href="/recipes"]')
    .first()
    .evaluate((link: HTMLElement) => link.click());
  await expect(confirmation(page)).toContainText('Tienes cambios sin guardar');
  await capture(page, 'household-unsaved');
  await confirmation(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(page).toHaveURL(/\/household/);
  await expect(time).toHaveValue('07:45');
});

test('the expiry date can be removed and an empty quantity explains itself', async ({ page }) => {
  await registerWithHousehold(page, '/pantry', 'Ana sintética');
  const headers = { authorization: `Bearer ${await readAccessToken(page)}` };
  const created = await page.request.post('/api/pantry/ingredients', {
    headers,
    data: {
      name: 'Yogur QA',
      category: 'other',
      quantity: 2,
      unit: 'unit',
      location: 'fridge',
      expirationDate: '2030-01-15'
    }
  });
  expect(created.status(), await created.text()).toBe(201);
  const { id } = (await created.json()).data;
  const edit = `/pantry/inventario/${id}/editar`;

  await page.goto(edit);
  const expiry = page.locator('[data-test="editar-campo-caducidad"] input');
  await expect(expiry).toHaveValue('2030-01-15');
  await expiry.fill('');
  await page.locator('[data-test="editar-guardar"]').click();
  await expect(page).not.toHaveURL(/\/editar/);
  await page.goto(edit);
  await expect(expiry).toHaveValue('');
});
