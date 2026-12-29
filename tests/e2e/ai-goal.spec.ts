import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from './fixtures';
import { mockAiFunctionAvailable } from './helpers/ai';
import { registerAndGoto } from './helpers/auth';
import { backControl } from './helpers/app-bar';

const syntheticProposal = (date: string) => ({
  days: [
    {
      date,
      meals: {
        lunch: { name: 'Lentejas sintéticas', ingredients: ['lentejas', 'zanahoria'], time: 30 }
      },
      totalCalories: 520
    }
  ],
  shoppingList: ['lentejas', 'zanahoria']
});

async function openPlanner(page: import('./fixtures').Page): Promise<void> {
  await page.getByRole('button', { name: /Planificar IA/ }).click();
  await expect(page).toHaveURL(/\/calendar\/planning/, { timeout: 15000 });
  await expect(page.locator('[data-test="weekly-planning-page"]')).toBeVisible();
}

test.describe('Planificación IA — flujo de pantalla completa', () => {
  test.beforeEach(async ({ page }) => {
    await mockAiFunctionAvailable(page, 'planning');
    await registerAndGoto(page, '/calendar');
    await expect(page.locator('h1.calendar__title')).toBeVisible();
  });

  test('las preferencias guardadas siguen siendo el punto de partida del planificador', async ({
    page
  }) => {
    await page.goto('/preferences?tab=goal');
    await page.locator('.preferences__goal', { hasText: 'Ganar músculo' }).click();
    await page.getByRole('button', { name: 'Guardar preferencias' }).click();
    await expect(page.locator('.toast--success').filter({ hasText: 'Guardado' })).toBeVisible();

    await page.goto('/calendar');
    await openPlanner(page);
    await expect(page.locator('[data-test="planning-goal-muscle-gain"]')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  test('valida el objetivo personalizado y sus instrucciones antes de generar', async ({
    page
  }) => {
    await openPlanner(page);
    const balanced = page.locator('[data-test="planning-goal-balanced"]');
    if ((await balanced.getAttribute('aria-pressed')) === 'true') await balanced.click();
    const custom = page.locator('[data-test="planning-goal-custom"]');
    await custom.click();

    const next = page.getByTestId('planning-people');
    const text = page.locator('[name="planningGoalFeedback"]');
    await expect(text).toBeVisible();
    await expect(next).toBeDisabled();
    await text.fill('Más legumbres y cenas sencillas.');
    await expect(next).toBeEnabled();
  });

  test('los objetivos mantienen geometría legible a 320 px y no crean overflow', async ({
    page
  }) => {
    await openPlanner(page);
    await page.setViewportSize({ width: 320, height: 568 });
    const options = page.locator('.planning-choice');
    await expect(options).toHaveCount(7);
    await expect(page.locator('.planning-choice app-icon svg')).toHaveCount(7);
    const sizes = await options.evaluateAll((buttons) =>
      buttons.map((button) => {
        const rect = button.getBoundingClientRect();
        const icon = button.querySelector('app-icon')?.getBoundingClientRect();
        return { width: rect.width, right: rect.right, iconRight: icon?.right ?? Infinity };
      })
    );
    expect(
      Math.max(...sizes.map((item) => item.width)) - Math.min(...sizes.map((item) => item.width))
    ).toBeLessThanOrEqual(1);
    for (const option of sizes) expect(option.iconRight).toBeLessThan(option.right);
    const overflow = await page.evaluate(() => {
      const viewportWidth = window.innerWidth;
      return Array.from(document.querySelectorAll<HTMLElement>('body *'))
        .map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            selector: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${
              element.className && typeof element.className === 'string'
                ? `.${element.className.trim().split(/\s+/).join('.')}`
                : ''
            }`,
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            width: Math.round(rect.width),
            scrollWidth: element.scrollWidth
          };
        })
        .filter((element) => element.right > viewportWidth + 1 || element.left < -1)
        .slice(0, 12);
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `horizontal overflow at 320px: ${JSON.stringify(overflow)}`
    ).toBeLessThanOrEqual(320);
  });

  test('envía objetivos, guarda el borrador por pasos y lo restaura al volver', async ({
    page
  }) => {
    await page.goto('/calendar?view=week&date=2026-11-30');
    await expect(page.locator('h1.calendar__title')).toBeVisible();
    await openPlanner(page);
    const dateField = page.getByTestId('planning-range-start');
    await expect(dateField).toHaveValue('2026-11-30');
    await page.getByTestId('planning-range-end').fill('2026-12-13');

    const balanced = page.locator('[data-test="planning-goal-balanced"]');
    if ((await balanced.getAttribute('aria-pressed')) === 'true') await balanced.click();
    for (const goal of ['weight-loss', 'muscle-gain', 'custom']) {
      const button = page.locator(`[data-test="planning-goal-${goal}"]`);
      if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
    }
    await page.locator('[name="planningGoalFeedback"]').fill('Más legumbres y cenas sencillas.');

    let payload: Record<string, unknown> | undefined;
    await page.route('**/api/ai/plan-week/preview', async (route) => {
      payload = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: syntheticProposal('2026-11-30') })
      });
    });
    await page.getByTestId('planning-people').click();
    await page.getByTestId('planning-generate').click();
    await expect(page.locator('[data-test="planning-step-review"]')).toBeVisible();
    expect(payload?.goals).toMatchObject({
      types: ['weight-loss', 'muscle-gain', 'custom'],
      customInstructions: 'Más legumbres y cenas sencillas.'
    });
    expect(payload?.startDate).toBe('2026-11-30');
    expect(payload?.endDate).toBe('2026-12-13');
    const review = page.locator('[data-test="planning-step-review"]');
    await expect(review.locator('[data-test="planning-proposal-name"]')).toContainText(
      'Lentejas sintéticas'
    );
    await expect(review.getByTestId('proposal-meal-open')).toBeVisible();
    await expect(review.locator('input:not([type="checkbox"]), textarea')).toHaveCount(0);

    await page.reload();
    await expect(page.locator('[data-test="planning-step-review"]')).toBeVisible();
    await expect(page.locator('[data-test="planning-proposal-name"]')).toContainText(
      'Lentejas sintéticas'
    );
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(page.locator('[data-test="planning-step-confirm"]')).toBeVisible();
    await page.reload();
    await expect(page.locator('[data-test="planning-step-confirm"]')).toBeVisible();
  });

  test('muestra la pantalla de plan y la pestaña de planificaciones sin desbordamiento', async ({
    page
  }, testInfo) => {
    const screenshotDirectory = resolve(
      process.env.E2E_SCREENSHOT_DIR ?? '.e2e-screenshots/weekly-planning'
    );
    mkdirSync(screenshotDirectory, { recursive: true });
    await openPlanner(page);

    for (const viewport of [
      { width: 320, height: 700 },
      { width: 390, height: 844 },
      { width: 768, height: 900 },
      { width: 1440, height: 960 }
    ]) {
      await page.setViewportSize(viewport);
      await expect(page.locator('[data-test="planning-step-setup"]')).toBeVisible();
      const documentWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      const diagnostics =
        documentWidth > viewport.width
          ? await page.evaluate(() =>
              (() => {
                const metrics = (element: Element | null) => {
                  if (!element) return null;
                  const rect = element.getBoundingClientRect();
                  return { left: rect.left, right: rect.right, width: rect.width };
                };
                const overflowsRight = Array.from(document.querySelectorAll<HTMLElement>('body *'))
                  .map((element) => {
                    const rect = element.getBoundingClientRect();
                    return {
                      selector: `${element.tagName.toLowerCase()}${
                        element.id ? `#${element.id}` : ''
                      }${
                        element.className && typeof element.className === 'string'
                          ? `.${element.className.trim().split(/\s+/).join('.')}`
                          : ''
                      }`,
                      left: Math.round(rect.left),
                      right: Math.round(rect.right),
                      width: Math.round(rect.width)
                    };
                  })
                  .filter((element) => element.right > document.documentElement.clientWidth + 1)
                  .sort((left, right) => right.right - left.right)
                  .slice(0, 12);
                return {
                  viewport: window.innerWidth,
                  document: {
                    clientWidth: document.documentElement.clientWidth,
                    scrollWidth: document.documentElement.scrollWidth,
                    bounds: metrics(document.documentElement)
                  },
                  body: {
                    clientWidth: document.body.clientWidth,
                    scrollWidth: document.body.scrollWidth,
                    bounds: metrics(document.body)
                  },
                  layout: metrics(document.querySelector('app-main-layout .layout')),
                  main: metrics(document.querySelector('app-main-layout .main')),
                  overflowsRight
                };
              })()
            )
          : null;
      expect(
        documentWidth,
        `overflow at ${viewport.width}px in ${testInfo.project.name}: ${JSON.stringify(
          diagnostics
        )}`
      ).toBeLessThanOrEqual(viewport.width);
    }

    if (testInfo.project.name === 'chromium') {
      await page.setViewportSize({ width: 1440, height: 960 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: resolve(screenshotDirectory, 'desktop.png'), fullPage: true });
    }
    if (testInfo.project.name === 'mobile-chrome') {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: resolve(screenshotDirectory, 'mobile.png'), fullPage: true });
    }

    await page.getByRole('tab', { name: /Planificaciones/ }).click();
    await expect(page.locator('[data-test="planning-list"]')).toBeVisible();
    await expect(page.locator('[data-test="planning-list"]')).toContainText(
      'No hay comidas planificadas'
    );
  });

  test('salir del formulario no llama a IA ni guarda platos', async ({ page }) => {
    let planningRequests = 0;
    await page.route('**/api/ai/plan-week/preview', async (route) => {
      planningRequests += 1;
      await route.fulfill({ status: 500, body: 'unexpected request' });
    });

    await openPlanner(page);
    await backControl(page).click();
    await expect(page.locator('h1.calendar__title')).toBeVisible();
    expect(planningRequests).toBe(0);
  });
});
