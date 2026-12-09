import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from './fixtures';
import { registerWithHousehold } from './helpers/auth';
import { createSyntheticRecipe, deleteSyntheticRecipe } from './helpers/recipe-fixtures';
import { mockRecipeStepPhotos } from './helpers/recipe-step-photos';

const timedStep = (stepNumber: number, instruction: string, timer: boolean) => ({
  stepNumber,
  instruction,
  duration: 2,
  timerRequired: timer,
  timerDuration: timer ? 2 : null,
  tips: null,
  warning: null
});

const steps = [
  timedStep(1, 'Lava las lentejas QA y escúrrelas.', false),
  timedStep(2, 'Cuece las lentejas QA a fuego suave.', true),
  timedStep(3, 'Sirve las lentejas QA calientes.', false)
];

const recipe = {
  name: 'Lentejas QA modo cocina',
  servings: 2,
  ingredients: [
    { name: 'Lentejas QA', quantity: 200, unit: 'g', isOptional: false, substitutes: [] }
  ],
  instructionsByLevel: { basic: steps, intermediate: steps, expert: steps }
};

function screenshotDirectory(): string {
  const configured = process.env.E2E_SCREENSHOT_DIR;
  return configured
    ? resolve(configured, 'recipe-view-a')
    : resolve('.e2e-screenshots/recipe-view-a');
}

test('modo cocina móvil: barra del pulgar, pestañas arriba y píldora del temporizador', async ({
  page
}, testInfo) => {
  const desktop = testInfo.project.name === 'chromium';
  await page.setViewportSize(desktop ? { width: 1440, height: 900 } : { width: 390, height: 844 });
  await mockRecipeStepPhotos(page);
  await registerWithHousehold(page, '/recipes', 'recipe-cooking-thumb-bar');
  const created = await createSyntheticRecipe(page, recipe);

  try {
    await page.goto(`/recipes?collection=all&page=1&recipe=${created.id}`);
    await page.getByRole('button', { name: 'Empezar a cocinar' }).first().click();
    const view = page.locator('[data-test="recipe-cooking-view"]');
    const progress = view.locator('[data-test="cooking-step-progress"]');
    await expect(progress).toHaveText('Paso 1 de 3');

    const done = view.locator('[data-test="cooking-thumb-done"]');
    if (desktop) {
      // En escritorio no cambia nada: sin botón principal extra ni píldora.
      await expect(done).toBeHidden();
      await expect(view.locator('[data-test="cooking-active-timer-pill"]')).toHaveCount(0);
      return;
    }

    const bar = view.locator('[data-test="cooking-thumb-bar"]');
    await expect(bar).toBeVisible();
    await expect(bar).toHaveCSS('position', 'fixed');
    const viewportHeight = page.viewportSize()!.height;
    const barBox = await bar.boundingBox();
    expect(Math.round(barBox!.y + barBox!.height)).toBe(viewportHeight);
    for (const control of [
      bar.getByRole('button', { name: 'Paso anterior' }),
      done.locator('button'),
      bar.getByRole('button', { name: 'Siguiente paso' })
    ]) {
      const box = await control.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    // Las pestañas Paso / Temporizadores ya no ocupan la zona del pulgar.
    const tabs = view.locator('[data-test="cooking-mobile-tabs"]');
    await expect(tabs).not.toHaveCSS('position', 'fixed');
    const tabsBox = await tabs.boundingBox();
    expect(tabsBox!.y).toBeLessThan(barBox!.y);
    await tabs.getByRole('tab', { name: 'Paso' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(tabs.getByRole('tab', { name: 'Temporizadores' })).toBeFocused();
    await page.keyboard.press('ArrowLeft');

    // «Paso listo» marca y avanza.
    await done.click();
    await expect(progress).toHaveText('Paso 2 de 3');
    await expect(view.locator('[data-test="cooking-completion-status"]')).toHaveText(
      '1 de 3 pasos completados'
    );

    // Temporizador en marcha → píldora; al pulsarla se abren los temporizadores.
    const start = new Date('2026-01-01T00:00:00.000Z');
    await page.clock.install({ time: start });
    await page.clock.pauseAt(start);
    await view
      .getByRole('timer', { name: 'Temporizador del paso 2' })
      .getByRole('button', { name: 'Iniciar' })
      .click();
    const pill = view.locator('[data-test="cooking-active-timer-pill"]');
    await expect(pill).toBeVisible();
    await expect(pill).toContainText('Paso 2');
    await expect(pill).toContainText('02:00');
    await expect(pill).toHaveAccessibleName(/Abrir los temporizadores/);

    const directory = screenshotDirectory();
    mkdirSync(directory, { recursive: true });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow, `sin scroll horizontal a ${width}px`).toBeLessThanOrEqual(0);
      await page.screenshot({
        path: resolve(directory, `cocina-${testInfo.project.name}-${width}.png`)
      });
    }

    await pill.click();
    await expect(tabs.getByRole('tab', { name: 'Temporizadores' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await expect(view.locator('[data-test="cooking-active-timers"]')).toBeVisible();
    await expect(pill).toBeHidden();
  } finally {
    await deleteSyntheticRecipe(page, created);
  }
});
