import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

import { expect, test } from './fixtures';
import { createAiPersonaSeedPlan } from '../../scripts/ai-persona-seeds.mjs';
import {
  applyDemoMealPlanSeed,
  createDemoMealPlanSeed,
  DEMO_PLAN_DAYS,
  isDemoPlanningActive
} from '../../scripts/demo-meal-plan-seed.mjs';
import type { DemoPlanMeal } from '../../scripts/demo-meal-plan-seed.mjs';
import { loginUser } from './helpers/auth';
import { selectCalendarView } from './helpers/calendar-ui';

const AUTH_TOKEN_KEY = 'hogar:v1:auth_token';
const SCREENSHOT_DIR = resolve(process.cwd(), '.e2e-screenshots/demo-meal-plan');

type SeedCatalogRecipe = {
  id: string;
  name: string;
  mealType: string[];
};

type PersistedMeal = {
  id: string;
  date: string;
  meal_type: string;
  recipe_id: string | null;
};

async function bearerToken(page: import('@playwright/test').Page): Promise<string> {
  const token = await page.evaluate((key) => localStorage.getItem(key), AUTH_TOKEN_KEY);
  if (!token) throw new Error('La cuenta sintética demo no inició sesión.');
  return token;
}

async function seedPersonaPlan(
  page: import('@playwright/test').Page,
  email: string,
  anchorDate: string
): Promise<DemoPlanMeal[]> {
  await loginUser(page, email);
  const headers = { authorization: `Bearer ${await bearerToken(page)}` };
  const catalogResponse = await page.request.get(
    '/api/recipes?catalogOnly=true&page=1&pageSize=100&sortBy=name&sortOrder=asc',
    { headers }
  );
  expect(catalogResponse.status()).toBe(200);
  const catalogPayload = (await catalogResponse.json()) as {
    success: boolean;
    data?: { recipes: SeedCatalogRecipe[] };
  };
  expect(catalogPayload.success).toBe(true);
  const recipes = catalogPayload.data?.recipes ?? [];
  expect(recipes.length).toBeGreaterThan(0);

  const plan = createDemoMealPlanSeed(anchorDate, recipes);
  expect(plan).toHaveLength(DEMO_PLAN_DAYS * 2);
  const firstDate = plan[0].date;
  const lastDate = plan.at(-1)!.date;
  const rangePath = `/api/calendar/range?startDate=${firstDate}&endDate=${lastDate}`;
  const initialResponse = await page.request.get(rangePath, { headers });
  expect(initialResponse.status()).toBe(200);
  const initialPayload = (await initialResponse.json()) as {
    success: boolean;
    data?: { meals: PersistedMeal[] };
  };
  expect(initialPayload.success).toBe(true);
  const initialMeals = initialPayload.data?.meals ?? [];

  await applyDemoMealPlanSeed(
    plan,
    initialMeals.map(({ date, meal_type }) => ({ date, mealType: meal_type })),
    async (meal) => {
      const response = await page.request.post('/api/calendar/meals', {
        headers,
        data: {
          date: meal.date,
          mealType: meal.mealType,
          recipeId: meal.recipe.id,
          servings: 1
        }
      });
      expect(response.status(), `No se pudo guardar la comida demo ${meal.date}.`).toBe(201);
    }
  );

  const finalResponse = await page.request.get(rangePath, { headers });
  expect(finalResponse.status()).toBe(200);
  const finalPayload = (await finalResponse.json()) as {
    success: boolean;
    data?: { meals: PersistedMeal[] };
  };
  expect(finalPayload.success).toBe(true);
  const finalMeals = finalPayload.data?.meals ?? [];

  for (const existing of initialMeals) {
    expect(finalMeals.filter(({ id }) => id === existing.id)).toHaveLength(1);
  }
  for (const planned of plan) {
    const slotMeals = finalMeals.filter(
      ({ date, meal_type }) => date === planned.date && meal_type === planned.mealType
    );
    expect(slotMeals, `El hueco ${planned.date} ${planned.mealType} debe ser único.`).toHaveLength(
      1
    );
    const preexisting = initialMeals.find(
      ({ date, meal_type }) => date === planned.date && meal_type === planned.mealType
    );
    if (preexisting) {
      expect(slotMeals[0]).toMatchObject({ id: preexisting.id, recipe_id: preexisting.recipe_id });
    } else {
      expect(slotMeals[0].recipe_id).toBe(planned.recipe.id);
    }
  }
  return plan;
}

test('siembra y muestra planificación demo enlazada a recetas de catálogo', async ({
  page
}, testInfo) => {
  test.setTimeout(240_000);
  test.skip(
    process.env.HOGARIA_DEMO_PLAN_SEED !== '1',
    'El fixture persistente solo se escribe mediante el comando explícito demo:seed.'
  );
  test.skip(
    testInfo.project.name !== 'chromium',
    'Las escrituras se hacen una vez; la misma sesión captura escritorio y móvil.'
  );

  const anchorDate = process.env.HOGARIA_DEMO_PLAN_ANCHOR;
  expect(anchorDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const generationRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (request.method() === 'POST' && url.pathname.startsWith('/api/ai/')) {
      generationRequests.push(url.pathname);
    }
  });
  const personas = createAiPersonaSeedPlan('demo').users.filter(({ modules }) =>
    isDemoPlanningActive(modules)
  );
  if (personas.length === 0) throw new Error('No hay personas demo con planificación activa.');

  // Los calendarios son por usuario: cada persona con planificación activa recibe su propio plan.
  const plans: DemoPlanMeal[][] = [];
  for (const persona of personas) {
    await page.goto('/');
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    await page.context().clearCookies();
    plans.push(await seedPersonaPlan(page, persona.email, anchorDate!));
  }
  expect(generationRequests).toEqual([]);

  // La sesión queda en la última persona: se vuelve a la primera para la revisión visual.
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.context().clearCookies();
  await loginUser(page, personas[0].email);
  const plan = plans[0];

  await page.goto('/calendar');
  await expect(page.locator('h1.calendar__title')).toBeVisible();
  await selectCalendarView(page, 'month', 'Mes');
  await expect(
    page.locator('.cal-cell').filter({ hasText: plan[0].recipe.name }).first()
  ).toBeVisible();

  await mkdir(SCREENSHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: resolve(SCREENSHOT_DIR, 'calendar-desktop.png'),
    fullPage: true,
    animations: 'disabled'
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
  await expect(
    page.locator('.cal-cell').filter({ hasText: plan[0].recipe.name }).first()
  ).toBeVisible();
  await page.screenshot({
    path: resolve(SCREENSHOT_DIR, 'calendar-mobile.png'),
    fullPage: true,
    animations: 'disabled'
  });

  testInfo.annotations.push({
    type: 'demo-plan-seed',
    description: `${DEMO_PLAN_DAYS} días, ${DEMO_PLAN_DAYS * 2} huecos por persona con planificación (${personas.length}); recetas de catálogo y fechas Europe/Madrid.`
  });
});
