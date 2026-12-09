import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from './fixtures';
import { registerWithHousehold } from './helpers/auth';
import { createSyntheticRecipe, deleteSyntheticRecipe } from './helpers/recipe-fixtures';

const screenshotDir = join(process.cwd(), '.e2e-screenshots', 'qa-recipe-manual-timers');

test('temporizadores manuales admiten varios relojes, confirmaciones y lista desplazable', async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name === 'mobile-safari',
    'Esta unidad compara Chromium de escritorio y móvil.'
  );
  const viewport =
    testInfo.project.name === 'chromium'
      ? { width: 1440, height: 900 }
      : { width: 393, height: 851 };
  await page.setViewportSize(viewport);
  await registerWithHousehold(page, '/recipes', 'qa-recipe-manual-timers');
  const recipe = await createSyntheticRecipe(page, {
    name: 'Receta QA temporizadores manuales',
    instructionsByLevel: {
      basic: [{ stepNumber: 1, instruction: 'Deja reposar la preparación.' }],
      intermediate: [{ stepNumber: 1, instruction: 'Deja reposar la preparación.' }],
      expert: [{ stepNumber: 1, instruction: 'Deja reposar la preparación.' }]
    }
  });

  try {
    await page.goto(`/recipes?collection=all&page=1&recipe=${recipe.id}`);
    await page.getByRole('button', { name: 'Empezar a cocinar' }).click();
    const cookingView = page.locator('[data-test="recipe-cooking-view"]');
    const timerTab = cookingView.getByRole('tab', { name: 'Temporizadores' });
    if (testInfo.project.name === 'mobile-chrome') {
      const stepsTab = cookingView.getByRole('tab', { name: 'Paso' });
      await stepsTab.focus();
      await page.keyboard.press('ArrowRight');
      await expect(timerTab).toBeFocused();
      await expect(timerTab).toHaveAttribute('aria-selected', 'true');
      await timerTab.click();
    }

    const timerPanel = cookingView.locator('[data-test="cooking-timer-panel"]');
    const addTimer = cookingView.getByRole('button', { name: 'Añadir temporizador' });
    const createTimer = async (name: string, seconds: number) => {
      await addTimer.click();
      const form = cookingView.locator('[data-test="cooking-new-timer-form"]');
      await form.getByRole('textbox', { name: 'Nombre' }).fill(name);
      await form
        .getByRole('spinbutton', { name: 'Minutos' })
        .fill(String(Math.floor(seconds / 60)));
      await form.getByRole('spinbutton', { name: 'Segundos' }).fill(String(seconds % 60));
      await form.getByRole('button', { name: 'Crear temporizador' }).click();
      await expect(form).toHaveCount(0);
    };

    await createTimer('Reposo', 180);
    await createTimer('Infusión', 3);
    const restTimerRow = cookingView
      .locator('[data-test="cooking-manual-timer"]')
      .filter({ hasText: 'Reposo' });
    const restTimer = restTimerRow.getByRole('timer', { name: 'Reposo' });
    const clockStart = new Date('2026-01-01T00:00:00.000Z');
    await page.clock.install({ time: clockStart });
    await page.clock.pauseAt(clockStart);
    await restTimer.getByRole('button', { name: 'Iniciar' }).click();
    await expect(restTimer).toHaveClass(/timer--running/);

    await restTimer.getByRole('button', { name: 'Pausar' }).click();
    const pauseDialog = page.getByRole('dialog', { name: '¿Pausar «Reposo»?' });
    await expect(pauseDialog).toBeVisible();
    await pauseDialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(restTimer).toHaveClass(/timer--running/);
    await restTimer.getByRole('button', { name: 'Pausar' }).click();
    await page
      .getByRole('dialog', { name: '¿Pausar «Reposo»?' })
      .getByRole('button', { name: 'Pausar' })
      .click();
    await expect(restTimer).toHaveClass(/timer--paused/);
    await restTimer.getByRole('button', { name: 'Reanudar' }).click();

    const infusionRow = cookingView
      .locator('[data-test="cooking-manual-timer"]')
      .filter({ hasText: 'Infusión' });
    const infusionTimer = infusionRow.getByRole('timer', { name: 'Infusión' });
    await infusionTimer.getByRole('button', { name: 'Iniciar' }).click();
    await page.clock.fastForward(3_000);
    const timerAlert = page.getByRole('status').filter({ hasText: 'Ha terminado Infusión.' });
    await expect(timerAlert).toBeVisible();
    await expect(timerAlert).toHaveAttribute('aria-live', 'polite');
    await expect(infusionTimer).toHaveClass(/timer--finished/);

    for (let index = 1; index <= 12; index += 1) {
      await createTimer(`Temporizador ${index}`, 60);
    }
    await createTimer('L'.repeat(80), 60);
    const timerList = cookingView.locator('[data-test="cooking-timer-list"]');
    const listDimensions = await timerList.evaluate((element) => ({
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      overflowY: getComputedStyle(element).overflowY
    }));
    expect(listDimensions.scrollHeight).toBeGreaterThan(listDimensions.clientHeight);
    expect(listDimensions.overflowY).toBe('auto');

    await page.evaluate(() => window.scrollTo(0, 0));
    const stickyHeader = cookingView.locator('[data-test="cooking-sticky-header"]');
    await page.evaluate(() => window.scrollTo(0, 600));
    await expect
      .poll(() =>
        stickyHeader.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return bounds.top >= 0 && bounds.bottom <= window.innerHeight;
        })
      )
      .toBe(true);

    await page.setViewportSize({ width: 320, height: 568 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(320);
    await page.setViewportSize({ width: 360, height: 800 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(360);
    await page.setViewportSize({ width: 760, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(760);
    await expect(cookingView.getByRole('tab', { name: 'Temporizadores' })).toBeVisible();
    await page.setViewportSize({ width: 761, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(761);
    await expect(cookingView.getByRole('tab', { name: 'Temporizadores' })).toBeHidden();
    await page.setViewportSize({ width: 1024, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(1024);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(1440);

    await timerList.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const lastTimerRow = cookingView
      .locator('[data-test="cooking-manual-timer"]')
      .filter({ hasText: 'Temporizador 12' });
    const deleteTimer = lastTimerRow.getByRole('button', {
      name: 'Eliminar temporizador Temporizador 12'
    });
    await deleteTimer.scrollIntoViewIfNeeded();
    await deleteTimer.click();
    const deleteDialog = page.getByRole('dialog', { name: '¿Eliminar «Temporizador 12»?' });
    await expect(deleteDialog).toBeVisible();
    await deleteDialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(lastTimerRow).toHaveCount(1);

    await deleteTimer.click();
    await page
      .getByRole('dialog', { name: '¿Eliminar «Temporizador 12»?' })
      .getByRole('button', { name: 'Eliminar' })
      .click();
    await expect(lastTimerRow).toHaveCount(0);
    expect(await timerPanel.getByRole('timer').count()).toBe(14);

    mkdirSync(screenshotDir, { recursive: true });
    await page.screenshot({
      path: join(screenshotDir, `${testInfo.project.name}-timers.png`),
      fullPage: false,
      animations: 'disabled'
    });
  } finally {
    await deleteSyntheticRecipe(page, recipe);
  }
});
