import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from './fixtures';
import { registerWithHousehold } from './helpers/auth';
import { createSyntheticRecipe, deleteSyntheticRecipe } from './helpers/recipe-fixtures';

const leveledStep = (instruction: string, stepNumber: number) => ({
  stepNumber,
  instruction,
  duration: 5,
  tips: null,
  warning: null
});

const recipeWithLevels = {
  name: 'Lentejas QA con ajustes',
  servings: 2,
  ingredients: [
    { name: 'Lentejas QA', quantity: 200, unit: 'g', isOptional: false, substitutes: [] },
    { name: 'Zanahoria QA', quantity: 1, unit: 'unit', isOptional: false, substitutes: [] }
  ],
  instructionsByLevel: {
    basic: [
      leveledStep('Lava las lentejas con agua fría y escúrrelas.', 1),
      leveledStep('Cuece a fuego suave hasta que estén tiernas.', 2)
    ],
    intermediate: [
      leveledStep('Lava las lentejas.', 1),
      leveledStep('Cuece hasta que estén tiernas.', 2)
    ],
    expert: [leveledStep('Lentejas lavadas.', 1), leveledStep('Cocción suave.', 2)]
  }
};

function screenshotDirectory(): string {
  const configured = process.env.E2E_SCREENSHOT_DIR;
  return configured
    ? resolve(configured, 'recipe-view-a')
    : resolve('.e2e-screenshots/recipe-view-a');
}

test('la tarjeta de ajustes reúne raciones y nivel, accesible desde cualquier tab', async ({
  page
}, testInfo) => {
  const desktop = testInfo.project.name === 'chromium';
  await page.setViewportSize(desktop ? { width: 1440, height: 980 } : { width: 390, height: 844 });
  await registerWithHousehold(page, '/recipes', 'recipe-detail-controls');
  const recipe = await createSyntheticRecipe(page, recipeWithLevels);

  try {
    await page.goto(`/recipes?collection=all&page=1&recipe=${recipe.id}`);
    const detail = page.locator('[data-test="recipe-full-detail"]');
    await expect(detail).toBeVisible();

    const controls = detail.locator('[data-test="recipe-detail-controls"]');
    await expect(controls).toBeVisible();
    await expect(controls).toHaveAccessibleName('Ajustes de la receta');

    const servings = controls.locator('[data-test="recipe-serving-count"]');
    const decrease = controls.getByRole('button', { name: 'Quitar una porción' });
    const increase = controls.getByRole('button', { name: 'Añadir una porción' });
    const initial = Number(await servings.inputValue());
    expect(initial).toBeGreaterThanOrEqual(1);

    await increase.click();
    await expect(servings).toHaveValue(String(initial + 1));
    const firstIngredient = detail.locator('[data-test="recipe-ingredients"] li').first();
    await decrease.click();
    await expect(servings).toHaveValue(String(initial));
    while (Number(await servings.inputValue()) > 1) {
      await decrease.click();
    }
    await expect(decrease).toBeDisabled();

    for (const button of [decrease, increase]) {
      const box = await button.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    }

    // El nivel ya no vive dentro de Preparación: se cambia también desde Ingredientes.
    await detail.locator('[data-test="recipe-detail-tab-ingredients"]').click();
    await expect(firstIngredient).toBeVisible();
    const expert = controls.locator('[data-test="recipe-detail-level-expert"]');
    await expect(expert).toBeVisible();
    await expert.click();
    await expect(expert).toHaveAttribute('aria-pressed', 'true');
    await detail.locator('[data-test="recipe-detail-tab-preparation"]').click();
    await expect(detail.locator('[data-test="recipe-preparation"]')).toContainText(
      'Lentejas lavadas.'
    );

    // Contraste AA del nivel activo: nunca el naranja 500 sobre blanco.
    await expect(expert).not.toHaveCSS('color', 'rgb(249, 115, 22)');

    const widths = desktop ? [1440, 1024, 761] : [390, 360, 320];
    const directory = screenshotDirectory();
    mkdirSync(directory, { recursive: true });
    for (const width of widths) {
      await page.setViewportSize({ width, height: desktop ? 980 : 844 });
      await expect(controls).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow, `sin scroll horizontal a ${width}px`).toBeLessThanOrEqual(0);
      const controlsBox = await controls.boundingBox();
      const tabsBox = await detail.locator('[data-test="recipe-detail-tabs"]').boundingBox();
      expect(
        controlsBox!.y + controlsBox!.height,
        `ajustes antes de los tabs a ${width}px`
      ).toBeLessThanOrEqual(tabsBox!.y + 1);
      await controls.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: resolve(directory, `${testInfo.project.name}-${width}.png`)
      });
    }
  } finally {
    await deleteSyntheticRecipe(page, recipe);
  }
});
