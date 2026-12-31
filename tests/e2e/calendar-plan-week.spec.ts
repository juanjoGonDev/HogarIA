import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from './fixtures';
import {
  requestedPlanDates,
  responsesCompleted,
  userInputText,
  type ResponsesRequest
} from './helpers/ai-responses';
import { createHousehold, registerAndGoto } from './helpers/auth';

type ProviderRequest = ResponsesRequest;

test('los indicadores de pasos caben en móvil sin recorte horizontal', async ({ page }) => {
  await registerAndGoto(page, '/calendar', 'Indicadores responsive');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /Planificar IA/ }).click();
  const steps = page.locator('[data-test="weekly-planning-page"] .planning-steps li');
  await expect(steps).toHaveCount(3);
  const tabs = page.getByRole('tab');
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await tabs.nth(1).focus();
  await page.keyboard.press('Enter');
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel')).toHaveAttribute('id', 'planning-panel-list');
  await tabs.nth(0).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tabpanel')).toHaveAttribute('id', 'planning-panel-create');

  const overflows: Array<{
    viewport: string;
    label: string;
    labelRight: number;
    itemRight: number;
    fontSize: string;
    direction: string;
  }> = [];
  const viewports = [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 568, height: 320 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 }
  ];
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    overflows.push(
      ...(await steps.evaluateAll((items) =>
        items.map((item) => {
          const itemBounds = item.getBoundingClientRect();
          const element = item.children[1] as HTMLElement;
          const label = element.getBoundingClientRect();
          return {
            viewport: `${window.innerWidth}×${window.innerHeight}`,
            label: element.textContent?.trim() ?? '',
            labelRight: label.right,
            itemRight: itemBounds.right,
            fontSize: getComputedStyle(element).fontSize,
            direction: getComputedStyle(item).flexDirection
          };
        })
      ))
    );
    const plannerBounds = await page
      .locator('[data-test="weekly-planning-page"]')
      .evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return {
          left: bounds.left,
          right: bounds.right,
          clientWidth: element.clientWidth,
          scrollWidth: element.scrollWidth,
          viewportWidth: window.innerWidth
        };
      });
    expect(
      plannerBounds.scrollWidth,
      `contenido horizontal del planificador a ${viewport.width}×${viewport.height}`
    ).toBeLessThanOrEqual(plannerBounds.clientWidth + 1);
    expect(plannerBounds.left).toBeGreaterThanOrEqual(-1);
    expect(plannerBounds.right).toBeLessThanOrEqual(plannerBounds.viewportWidth + 1);
  }

  expect(overflows.filter((item) => item.labelRight > item.itemRight + 1)).toEqual([]);
});

test('la planificación semanal reintenta tras error y no duplica comidas', async ({ page }) => {
  const expectedStart = '2026-10-19';
  const expectedEnd = '2026-10-25';
  const providerRequests: ProviderRequest[] = [];
  const provider = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => (body += chunk));
    request.on('end', () => {
      if (request.method !== 'POST' || request.url !== '/v1/responses') {
        response.writeHead(404).end();
        return;
      }
      const providerRequest = JSON.parse(body) as ProviderRequest;
      providerRequests.push(providerRequest);

      const reply = () => {
        if (providerRequests.length === 1) {
          response.writeHead(503, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: { message: 'synthetic provider failure' } }));
          return;
        }

        const prompt = userInputText(providerRequest);
        const dates = requestedPlanDates(prompt);
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify(
            responsesCompleted(
              JSON.stringify({
                days: dates.map((date, index) => ({
                  date,
                  meals: {
                    lunch:
                      index === 0
                        ? {
                            name: 'Comida sintética sin duplicados',
                            ingredients: ['tomate'],
                            time: 0
                          }
                        : { name: '', ingredients: [], time: 0 }
                  },
                  totalCalories: 350
                })),
                shoppingList: ['tomate']
              })
            )
          )
        );
      };

      if (providerRequests.length === 1) {
        setTimeout(reply, 350);
      } else {
        reply();
      }
    });
  });
  await new Promise<void>((resolveListen) => provider.listen(0, '127.0.0.1', resolveListen));
  const providerPort = (provider.address() as AddressInfo).port;

  try {
    await registerAndGoto(page, '/household', 'Planificador semanal sintético');
    await createHousehold(page, 'Hogar plan semanal sintético');

    const token = await page.evaluate(() => localStorage.getItem('hogar:v1:auth_token'));
    expect(token).toBeTruthy();
    const headers = { authorization: `Bearer ${token}` };
    const householdResponse = await page.request.get('/api/household', { headers });
    expect(householdResponse.ok()).toBeTruthy();
    const household = (await householdResponse.json()) as {
      data: { members: Array<{ id: string; isActive: boolean }> };
    };
    const activeMemberIds = household.data.members
      .filter((member) => member.isActive)
      .map((member) => member.id);
    expect(activeMemberIds.length).toBeGreaterThan(0);

    const configResponse = await page.request.post('/api/ai/configs', {
      headers,
      data: {
        name: 'Proveedor local sintético',
        provider: 'custom',
        baseUrl: `http://127.0.0.1:${providerPort}/v1`,
        apiKey: 'synthetic-e2e-only',
        model: 'synthetic-test-model',
        retryAttempts: 0,
        concurrency: 0
      }
    });
    expect(configResponse.status(), await configResponse.text()).toBe(201);

    const openAndPreparePlan = async () => {
      await page.goto(`/calendar?view=week&date=2026-10-21`);
      await expect(page.locator('h1.calendar__title')).toBeVisible();
      await page.getByRole('button', { name: /Planificar IA/ }).click();
      const planner = page.locator('[data-test="weekly-planning-page"]');
      await expect(planner).toBeVisible();

      for (const meal of ['breakfast', 'snack', 'dinner']) {
        const checkbox = planner.locator(`[data-test="planning-meal-${meal}"]`);
        if (await checkbox.isChecked()) await checkbox.uncheck();
      }
      const lunch = planner.locator('[data-test="planning-meal-lunch"]');
      if (!(await lunch.isChecked())) await lunch.check();

      for (const goal of [
        'balanced',
        'weight-loss',
        'weight-gain',
        'muscle-gain',
        'maintenance',
        'variety',
        'custom'
      ]) {
        const button = planner.locator(`[data-test="planning-goal-${goal}"]`);
        const shouldSelect = ['weight-loss', 'custom'].includes(goal);
        if ((await button.getAttribute('aria-pressed')) !== String(shouldSelect)) {
          await button.click();
        }
      }
      await planner
        .locator('[name="planningGoalFeedback"]')
        .fill('Preferencia sintética: cenas sencillas.');
      await planner.getByTestId('planning-people').click();
      return { planner, submit: planner.getByTestId('planning-generate') };
    };

    const first = await openAndPreparePlan();
    const firstRequest = page.waitForRequest(
      (request) =>
        request.url().includes('/api/ai/plan-week/preview') && request.method() === 'POST'
    );
    const firstResponse = page.waitForResponse(
      (response) =>
        response.url().includes('/api/ai/plan-week/preview') &&
        response.request().method() === 'POST'
    );
    await first.submit.click();

    const sent = (await firstRequest).postDataJSON() as {
      startDate: string;
      endDate: string;
      mealTypes: string[];
      goals: { types: string[]; customInstructions?: string };
      householdMemberIds: string[];
    };
    expect(sent).toMatchObject({
      startDate: expectedStart,
      endDate: expectedEnd,
      mealTypes: ['lunch'],
      goals: {
        types: ['weight-loss', 'custom'],
        customInstructions: 'Preferencia sintética: cenas sencillas.'
      },
      householdMemberIds: activeMemberIds
    });

    await expect(first.submit).toBeDisabled();
    await expect(first.submit).toHaveAttribute('aria-busy', 'true');
    const failed = await firstResponse;
    expect(failed.ok()).toBe(false);
    await expect(page.getByText('No se pudo generar una propuesta')).toBeVisible();
    await expect(first.planner.locator('[data-test="planning-step-setup"]')).toBeVisible();
    await expect(first.submit).toBeEnabled();
    expect(providerRequests).toHaveLength(1);

    const rangeUrl = `/api/calendar/range?startDate=${expectedStart}&endDate=${expectedEnd}`;
    const afterFailure = await page.request.get(rangeUrl, { headers });
    expect(afterFailure.ok()).toBeTruthy();
    const failedRange = (await afterFailure.json()) as { data: { meals: unknown[] } };
    expect(failedRange.data.meals).toHaveLength(0);

    const retryRequest = page.waitForRequest(
      (request) =>
        request.url().includes('/api/ai/plan-week/preview') && request.method() === 'POST'
    );
    const retryResponse = page.waitForResponse(
      (response) =>
        response.url().includes('/api/ai/plan-week/preview') &&
        response.request().method() === 'POST'
    );
    await first.submit.click();
    const retryPayload = await retryResponse;
    expect(retryPayload.status()).toBe(200);
    await retryRequest;
    const retryResult = (await retryPayload.json()) as {
      data: { days: Array<{ meals: { lunch: { name: string } } }> };
    };
    expect(retryResult.data.days[0]?.meals.lunch?.name).toBe('Comida sintética sin duplicados');
    await expect(first.planner.locator('[data-test="planning-step-review"]')).toBeVisible();
    await first.planner.getByRole('button', { name: 'Continuar' }).click();
    const applyResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/calendar/weekly-plans/apply' &&
        response.request().method() === 'POST'
    );
    await page.getByTestId('planning-apply').click();
    const applied = await applyResponse;
    expect(applied.status(), await applied.text()).toBe(200);
    const appliedBody = (await applied.json()) as {
      data: { created: number; skipped: number };
    };
    expect(appliedBody.data).toMatchObject({ created: 1, skipped: 0 });
    await expect(page.getByText('Plan guardado')).toBeVisible();

    const successfulProviderRequest = providerRequests[1];
    expect(successfulProviderRequest?.background).toBe(true);
    expect(successfulProviderRequest?.store).toBe(true);
    expect(successfulProviderRequest?.text?.format).toMatchObject({
      type: 'json_schema',
      name: 'weekly_plan',
      strict: true
    });
    const schema = successfulProviderRequest?.text?.format?.schema;
    const properties = schema?.properties as Record<string, unknown>;
    const days = properties.days as { items: { properties: Record<string, unknown> } };
    const meals = days.items.properties.meals as { properties: Record<string, unknown> };
    expect(Object.keys(meals.properties)).toEqual(['lunch']);
    expect(userInputText(successfulProviderRequest!)).toContain(
      'Preferencia sintética: cenas sencillas.'
    );

    const afterSuccess = await page.request.get(rangeUrl, { headers });
    expect(afterSuccess.ok()).toBeTruthy();
    const successfulRange = (await afterSuccess.json()) as {
      data: { meals: Array<{ date: string; meal_type: string; custom_meal: string }> };
    };
    expect(successfulRange.data.meals).toMatchObject([
      {
        date: expectedStart,
        meal_type: 'lunch',
        custom_meal: 'Comida sintética sin duplicados'
      }
    ]);
    expect(successfulRange.data.meals).toHaveLength(1);

    const repeated = await openAndPreparePlan();
    const repeatedResponse = page.waitForResponse(
      (response) =>
        response.url().includes('/api/ai/plan-week/preview') &&
        response.request().method() === 'POST'
    );
    await repeated.submit.click();
    const repeatedPlan = await repeatedResponse;
    expect(repeatedPlan.status()).toBe(200);
    const repeatedResult = (await repeatedPlan.json()) as {
      data: { days: Array<{ meals: { lunch: { name: string } } }> };
    };
    expect(repeatedResult.data.days[0]?.meals.lunch?.name).toBe('Comida sintética sin duplicados');
    await expect(repeated.planner.locator('[data-test="planning-step-review"]')).toBeVisible();
    await repeated.planner.getByRole('button', { name: 'Continuar' }).click();
    const repeatApplyResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/calendar/weekly-plans/apply' &&
        response.request().method() === 'POST'
    );
    await page.getByTestId('planning-apply').click();
    const repeatedApply = await repeatApplyResponse;
    expect(repeatedApply.status(), await repeatedApply.text()).toBe(200);
    const repeatedApplyBody = (await repeatedApply.json()) as {
      data: { created: number; skipped: number };
    };
    expect(repeatedApplyBody.data).toMatchObject({ created: 0, skipped: 1 });
    expect(providerRequests).toHaveLength(3);

    const afterRepeat = await page.request.get(rangeUrl, { headers });
    expect(afterRepeat.ok()).toBeTruthy();
    const repeatedRange = (await afterRepeat.json()) as {
      data: { meals: Array<{ date: string; meal_type: string; custom_meal: string }> };
    };
    expect(repeatedRange.data.meals).toEqual(successfulRange.data.meals);
  } finally {
    await new Promise<void>((resolveClose, rejectClose) =>
      provider.close((error) => (error ? rejectClose(error) : resolveClose()))
    );
  }
});
