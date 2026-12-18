import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from './fixtures';
import { mockAiFunctionAvailable } from './helpers/ai';
import { readAccessToken, registerWithHousehold } from './helpers/auth';
import type { AIRecipeResponse } from '../../frontend/src/app/shared/models/ai-config.model';

const WEEK_START = '2026-11-30';
const SYNTHETIC_INGREDIENT = {
  name: 'Calabacín sintético',
  quantity: 120,
  unit: 'g' as const,
  preparation: null,
  isOptional: false,
  substitutes: [],
  notes: null
};
const RESPONSIVE_VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 568, height: 320 }
];

async function expectNoHorizontalOverflow(
  page: import('./fixtures').Page,
  viewportWidth: number
): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    viewportWidth
  );
}

function recipeCandidate(
  name: string,
  description = 'Propuesta sintética completa de prueba.'
): AIRecipeResponse {
  const step = (instruction: string) => ({
    stepNumber: 1,
    instruction,
    duration: 12,
    temperature: null,
    timerRequired: true,
    timerDuration: 12,
    tips: 'Prueba la textura antes de servir.',
    warning: null,
    illustration: null
  });
  return {
    name,
    description,
    difficulty: 'easy',
    cuisine: 'Mediterránea',
    totalTime: 20,
    prepTime: 8,
    cookTime: 12,
    restTime: null,
    baseServings: 1,
    calories: 280,
    ingredients: [{ ...SYNTHETIC_INGREDIENT }],
    utensils: ['Cazuela'],
    guidance: {
      appliances: ['Fogón'],
      parallelTasks: [],
      tipsAndVariations: ['Añade hierbas al final.'],
      batchCookingWarning: null
    },
    instructionsByLevel: {
      basic: [step('Calienta la cazuela y prepara el calabacín.')],
      intermediate: [step('Saltea el calabacín hasta que esté tierno.')],
      expert: [step('Dora el calabacín sin perder su estructura.')]
    },
    nutrition: { calories: 280, protein: 8, carbs: 32, fat: 10, fiber: 6 },
    storage: {
      method: 'Refrigerar',
      duration: '2 días',
      reheatingInstructions: 'Calentar a fuego suave.',
      container: 'Recipiente cerrado',
      freezingPossible: false,
      freezingDuration: null
    },
    tags: ['vegetariana']
  };
}

test.beforeEach(async ({ page }) => {
  await mockAiFunctionAvailable(page, 'recipes');
});

async function seedCalendarMeals(
  page: import('./fixtures').Page,
  meals: Array<{ title: string; type: string; date?: string; recipeSnapshot?: AIRecipeResponse }>
): Promise<Array<{ id: string; title: string }>> {
  await registerWithHousehold(page, `/calendar?view=week&date=${WEEK_START}`, 'Planificación E2E');
  const token = await readAccessToken(page);
  const headers = { authorization: `Bearer ${token}` };
  const created: Array<{ id: string; title: string }> = [];
  for (const meal of meals) {
    const response = await page.request.post('/api/calendar/meals', {
      headers,
      data: {
        date: meal.date ?? WEEK_START,
        mealType: meal.type,
        customMeal: meal.title,
        servings: 2,
        time: '19:30'
      }
    });
    expect(response.status(), await response.text()).toBe(201);
    const body = (await response.json()) as { data: { id: string } };
    created.push({ id: body.data.id, title: meal.title });
    if (meal.recipeSnapshot) {
      const snapshotResponse = await page.request.patch(`/api/calendar/meals/${body.data.id}`, {
        headers,
        data: { recipeSnapshot: meal.recipeSnapshot }
      });
      expect(snapshotResponse.status(), await snapshotResponse.text()).toBe(200);
    }
  }
  return created;
}

async function openPlanningList(page: import('./fixtures').Page): Promise<void> {
  await page.locator('[data-test="calendar-replan-open"]').click();
  await expect(page).toHaveURL(/\/calendar\/planning\?tab=list/);
  await expect(page.locator('[data-test="planning-list"]')).toBeVisible();
}

test('replanifica varias comidas con feedback y aplica solo las seleccionadas', async ({
  page
}) => {
  const meals = await seedCalendarMeals(page, [
    { title: 'Plato original uno', type: 'lunch' },
    { title: 'Plato original dos', type: 'dinner', date: '2026-12-01' },
    { title: 'Plato intacto', type: 'snack', date: '2026-12-02' }
  ]);
  await openPlanningList(page);
  const originalViewport = page.viewportSize();
  for (const viewport of RESPONSIVE_VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expect(page.locator('[data-test="planning-list"]')).toBeVisible();
    await expectNoHorizontalOverflow(page, viewport.width);
  }
  if (originalViewport) await page.setViewportSize(originalViewport);

  for (const meal of meals.slice(0, 2)) {
    await page
      .locator(`[data-test="planning-list-item-${meal.id}"] input[type="checkbox"]`)
      .check();
  }
  await page.getByTestId('planning-replan-selected').click();
  await expect(page).toHaveURL(/\/calendar\/planning\?tab=list/);
  const replan = page.locator('[data-test="calendar-replan-modal"]');
  await expect(replan).toBeVisible();
  await replan.getByTestId('replan-feedback').fill('Más verduras y menos tiempo.');
  await expect(replan.getByTestId('replan-feedback')).toHaveValue('Más verduras y menos tiempo.');
  await expect(replan.locator('[data-test^="replan-meal-"]:checked')).toHaveCount(2);

  const requests: Array<Record<string, unknown>> = [];
  await page.route('**/api/ai/replace-meal', async (route) => {
    requests.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          ...recipeCandidate(`Alternativa sintética ${requests.length}`)
        }
      })
    });
  });
  await replan.getByTestId('replan-generate').click();
  await expect(replan.locator('[data-test^="replan-draft-"]')).toHaveCount(2);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toMatchObject({ feedback: 'Más verduras y menos tiempo.' });
  expect(requests[1]).toMatchObject({ feedback: 'Más verduras y menos tiempo.' });

  const applyResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/calendar/meals/bulk/replace-selected' &&
      response.request().method() === 'PATCH'
  );
  await replan.getByTestId('replan-apply').click();
  const applied = await applyResponse;
  expect(applied.status(), await applied.text()).toBe(200);
  await expect(page).toHaveURL(/\/calendar\/planning\?tab=list/);
  const list = page.locator('[data-test="planning-list"]');
  await expect(list).toContainText('Alternativa sintética 1');
  await expect(list).toContainText('Alternativa sintética 2');
  await expect(list).toContainText('Plato intacto');
  await expect(list).not.toContainText('Plato original uno');
  await expect(list).not.toContainText('Plato original dos');
});

test('el detalle edita la receta en el mismo sitio y replanifica en un chat modal', async ({
  page
}, testInfo) => {
  const [meal] = await seedCalendarMeals(page, [
    {
      title: 'Pasta original',
      type: 'dinner',
      recipeSnapshot: recipeCandidate('Pasta original', 'Pasta con verduras y hierbas.')
    }
  ]);
  await openPlanningList(page);
  await page
    .locator(`[data-test="planning-list-item-${meal!.id}"]`)
    .getByRole('button', { name: 'Ver detalle' })
    .click();
  await expect(page).toHaveURL(new RegExp(`/calendar/planning/meals/${meal!.id}`));
  const detail = page.locator('[data-test="planning-meal-detail"]');
  await expect(detail.locator('h1')).toHaveText('Pasta original');
  await expect(detail.locator('.planning-detail__facts')).toContainText('19:30');
  await expect(detail.locator('.planning-detail__facts')).toContainText('2');
  await expect(detail.locator('app-recipe-detail-view')).toBeVisible();
  await expect(detail.getByTestId('recipe-detail-level-basic')).toHaveText('Principiante');
  await expect(detail.getByTestId('recipe-detail-level-intermediate')).toHaveText('Intermedio');
  await expect(detail.getByTestId('recipe-detail-level-expert')).toHaveText('Experto');

  const originalViewport = page.viewportSize();
  for (const viewport of RESPONSIVE_VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expect(detail.locator('app-recipe-detail-view')).toBeVisible();
    await expectNoHorizontalOverflow(page, viewport.width);
  }
  if (originalViewport) await page.setViewportSize(originalViewport);

  await detail.getByRole('button', { name: 'Editar manualmente' }).click();
  await expect(detail.locator('app-recipe-detail-view')).toBeVisible();
  await expect(detail.locator('h1')).toHaveCount(0);
  await detail.getByTestId('planning-meal-name').fill('Pasta revisada a mano');
  await detail.locator('[name="mealNotes"]').fill('Añadir albahaca fresca.');
  await detail.getByTestId('recipe-difficulty-input').getByRole('button').click();
  await page.getByRole('option', { name: 'Difícil' }).click();
  await detail.getByTestId('recipe-description-input').fill('Pasta revisada con verduras frescas.');
  await detail
    .getByTestId('recipe-step-instruction-0')
    .fill('Saltea la pasta con verduras frescas.');
  await detail.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(detail.locator('app-recipe-detail-view')).toBeVisible();
  await expect(detail.locator('h1')).toHaveText('Pasta revisada a mano');
  await expect(detail).toContainText('Añadir albahaca fresca.');
  await expect(detail).toContainText('Pasta revisada con verduras frescas.');
  await expect(detail).toContainText('Saltea la pasta con verduras frescas.');
  const savedMealResponse = await page.request.get(`/api/calendar/meals/${meal!.id}`, {
    headers: { authorization: `Bearer ${await readAccessToken(page)}` }
  });
  expect(savedMealResponse.status(), await savedMealResponse.text()).toBe(200);
  const savedMeal = (await savedMealResponse.json()) as {
    data: { recipe_snapshot: string | null };
  };
  expect(
    JSON.parse(savedMeal.data.recipe_snapshot ?? 'null') as AIRecipeResponse | null
  ).toMatchObject({
    difficulty: 'hard',
    description: 'Pasta revisada con verduras frescas.',
    instructionsByLevel: {
      intermediate: [
        expect.objectContaining({ instruction: 'Saltea la pasta con verduras frescas.' })
      ]
    }
  });

  const detailUrl = page.url();
  const requests: Array<Record<string, unknown>> = [];
  await page.route('**/api/ai/replace-meal', async (route) => {
    requests.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          ...recipeCandidate('Cuscús vegetal sintético', 'Alternativa completa de prueba.')
        }
      })
    });
  });
  await detail.getByTestId('planning-detail-replan').click();
  const replan = page.locator('[data-test="calendar-replan-modal"]');
  await expect(replan).toBeVisible();
  await expect(page).toHaveURL(detailUrl);
  await expect(replan.locator('[data-test^="replan-meal-"]:checked')).toHaveCount(1);
  for (const viewport of RESPONSIVE_VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expect(replan).toBeVisible();
    await expect(replan.getByTestId('replan-feedback')).toBeVisible();
    await expectNoHorizontalOverflow(page, viewport.width);
  }
  if (originalViewport) await page.setViewportSize(originalViewport);
  await replan.getByTestId('replan-feedback').fill('Más verdura de temporada.');
  await replan.getByTestId('replan-generate').click();
  await expect(replan.locator('[data-test^="replan-draft-"]')).toHaveCount(1);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ feedback: 'Más verdura de temporada.' });

  await replan.getByTestId('replan-apply').click();
  await expect(page).toHaveURL(new RegExp(`/calendar/planning/meals/${meal!.id}`));
  await expect(page.locator('[data-test="calendar-replan-modal"]')).toHaveCount(0);
  await expect(detail).toBeVisible();
  await expect(detail.locator('h1')).toHaveText('Cuscús vegetal sintético');
  if (testInfo.project.name === 'chromium' || testInfo.project.name === 'mobile-chrome') {
    const dismissButtons = page.locator('.toast__close');
    while (await dismissButtons.count()) await dismissButtons.first().click();
    const directory = resolve('.e2e-screenshots/weekly-planning');
    mkdirSync(directory, { recursive: true });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: resolve(
        directory,
        testInfo.project.name === 'chromium' ? 'detail-desktop.png' : 'detail-mobile.png'
      ),
      fullPage: true
    });
  }
});

test('mantiene la pantalla de replanificación montada mientras espera a la IA', async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'chromium',
    'La navegación de escritorio basta para este guard E2E.'
  );
  const [meal] = await seedCalendarMeals(page, [{ title: 'Guiso original', type: 'dinner' }]);
  await openPlanningList(page);
  await page
    .locator(`[data-test="planning-list-item-${meal!.id}"]`)
    .getByRole('button', { name: 'Ver detalle' })
    .click();
  await page.locator('[data-test="planning-detail-replan"]').click();
  const replan = page.locator('[data-test="calendar-replan-modal"]');
  await expect(replan).toBeVisible();

  let releaseResponse: (() => void) | undefined;
  const responseHeld = new Promise<void>((resolveResponse) => {
    releaseResponse = resolveResponse;
  });
  await page.route('**/api/ai/replace-meal', async (route) => {
    await responseHeld;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          ...recipeCandidate('Sopa sintética')
        }
      })
    });
  });
  try {
    const request = page.waitForRequest(
      (candidate) =>
        new URL(candidate.url()).pathname === '/api/ai/replace-meal' &&
        candidate.method() === 'POST'
    );
    await replan.getByTestId('replan-generate').click();
    await request;
    await page.evaluate(() => history.back());
    await expect(page).toHaveURL(new RegExp(`/calendar/planning/meals/${meal!.id}`));
    await expect(replan).toBeVisible();
  } finally {
    releaseResponse?.();
  }
  await expect(replan.locator('[data-test^="replan-draft-"]')).toHaveCount(1);
});

test('al recargar durante la IA vuelve al detalle afectado y avisa que la petición se interrumpió', async ({
  page
}) => {
  const [meal] = await seedCalendarMeals(page, [{ title: 'Estofado pendiente', type: 'dinner' }]);
  await openPlanningList(page);
  await page
    .locator(`[data-test="planning-list-item-${meal!.id}"]`)
    .getByRole('button', { name: 'Ver detalle' })
    .click();
  await page.locator('[data-test="planning-detail-replan-missing"]').click();

  let releaseResponse: (() => void) | undefined;
  const responseHeld = new Promise<void>((resolveResponse) => {
    releaseResponse = resolveResponse;
  });
  await page.route('**/api/ai/replace-meal', async (route) => {
    await responseHeld;
    await route
      .fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            ...recipeCandidate('Alternativa sintética')
          }
        })
      })
      .catch(() => undefined);
  });

  const request = page.waitForRequest(
    (candidate) => new URL(candidate.url()).pathname === '/api/ai/replace-meal'
  );
  await page.locator('[data-test="calendar-replan-modal"]').getByTestId('replan-generate').click();
  await request;
  const pendingOperation = await page.evaluate(() =>
    sessionStorage.getItem('hogaria.pending-planning.v1')
  );
  expect(pendingOperation).toContain(`/calendar/planning/meals/${meal!.id}`);
  expect(new URL(page.url()).searchParams.get('planningPending')).toBe('1');
  await expect(page).toHaveURL(new RegExp(`/calendar/planning/meals/${meal!.id}`));
  try {
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`/calendar/planning/meals/${meal!.id}`));
    await expect(page.locator('[data-test="planning-meal-detail"]')).toContainText(
      'La generación anterior se interrumpió'
    );
    expect(
      await page.evaluate(() => sessionStorage.getItem('hogaria.pending-planning.v1')),
      'La operación interrumpida debe consumirse al restaurar la ruta'
    ).toBeNull();
    expect(new URL(page.url()).searchParams.has('planningPending')).toBe(false);
  } finally {
    releaseResponse?.();
  }
});
