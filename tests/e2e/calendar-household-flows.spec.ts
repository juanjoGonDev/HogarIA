import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Browser } from '@playwright/test';
import { expect, test, type Page } from './fixtures';
import { createHousehold, readAccessToken, registerAndGoto } from './helpers/auth';
import { recipeCandidate } from './helpers/ai-recipe-candidate';

async function capture(page: Page, name: string): Promise<void> {
  const directory = join(
    process.env.E2E_SCREENSHOT_DIR ?? '.e2e-screenshots',
    'calendar-household-flows'
  );
  await mkdir(directory, { recursive: true });
  await page.screenshot({
    path: join(directory, `${test.info().project.name}-${name}.png`),
    animations: 'disabled'
  });
}

/** La segunda persona pega el enlace que copia la app, no el codigo suelto. */
async function joinWithLink(browser: Browser, inviteLink: string): Promise<Page> {
  const viewport = test.info().project.use.viewport ?? undefined;
  const context = await browser.newContext({ locale: 'es-ES', viewport });
  const page = await context.newPage();
  await registerAndGoto(page, '/household', 'Bea sintética');
  await page.getByRole('button', { name: /Unirse con código/i }).click();
  await page.locator('.join-form input').fill(` ${inviteLink} `);
  await page.getByRole('button', { name: 'Unirse', exact: true }).click();
  await expect(page.locator('.household-info')).toBeVisible();
  return page;
}

test('sharing an event, reading it as a guest and the last administrator leaving', async ({
  page,
  browser
}) => {
  await registerAndGoto(page, '/household', 'Ana sintética');
  await createHousehold(page, 'Hogar de prueba');
  const inviteLink = (await page.locator('.invite-card__code').innerText()).trim();
  const bea = await joinWithLink(browser, inviteLink);

  await page.goto('/calendar');
  await page.locator('[data-test="event-add"]').click();
  await page.fill('#event-title', 'Cena sorpresa');
  await page.locator('[data-test="event-more-options"]').click();
  await page.fill('#event-notes', 'Traer postre');
  await page.locator('[data-test="event-save"]').click();
  await expect(page.locator('.modal-overlay')).toHaveCount(0);

  await bea.goto('/calendar');
  await bea.locator('[data-test="household-event"]').first().click();
  const details = bea.locator('[data-test="event-details"]');
  await expect(details).toContainText('Traer postre');
  await expect(details).toContainText('Ana sintética');
  await expect(details.locator('[data-test="event-leave"]')).toHaveCount(0);
  await capture(bea, 'event-details');

  await page.locator('[data-test="household-event"]').first().click();
  const shared = page.getByRole('checkbox', { name: /mi casa/i });
  await expect(shared).toBeChecked();
  await shared.click();
  await expect(shared).not.toBeChecked();
  await page.locator('[data-test="event-save"]').click();
  await expect(page.locator('.modal-overlay')).toHaveCount(0);
  await bea.reload();
  await expect(bea.locator('h1.calendar__title')).toBeVisible();
  await expect(bea.locator('[data-test="household-event"]')).toHaveCount(0);
  await page.locator('[data-test="household-event"]').first().click();
  await expect(page.getByRole('checkbox', { name: /mi casa/i })).not.toBeChecked();

  await page.goto('/household');
  await page.getByRole('tab', { name: 'Ajustes', exact: true }).click();
  await page.getByRole('button', { name: /Salir del hogar/i }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Salir', exact: true }).click();
  await expect(page.getByText(/Haz administrador a otro miembro/)).toBeVisible();
  await capture(page, 'last-admin');
  await page.goto('/household');
  await expect(page.locator('.household-info')).toBeVisible();
  await bea.context().close();
});

test('unsaved household tasks survive changing tabs and ask before changing week', async ({
  page
}) => {
  await registerAndGoto(page, '/household', 'Ana sintética');
  await createHousehold(page, 'Hogar de prueba');
  await page.goto('/household?tab=tasks');
  const newTask = page.locator('.tasks-create__title input');
  await newTask.fill('Regar las plantas');
  await page.locator('[data-test="tasks-add"]').click();
  const week = page.locator('[data-test="tasks-week"]');
  await expect(week).toContainText('Regar las plantas');

  await page.locator('[data-test="household-planning-tab-settings"]').click();
  await page.locator('[data-test="household-planning-tab-tasks"]').click();
  await expect(week).toContainText('Regar las plantas');

  const range = page.locator('.tasks-weekbar__range h3');
  const before = (await range.textContent())!.trim();
  const nextWeek = page.getByRole('button', { name: 'Semana siguiente' });
  await nextWeek.click();
  const dialog = page.getByRole('dialog', { name: 'Tienes tareas sin guardar' });
  await expect(dialog).toBeVisible();
  await capture(page, 'unsaved-tasks');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(range).toHaveText(before);
  await expect(week).toContainText('Regar las plantas');

  await nextWeek.click();
  await dialog.getByRole('button', { name: 'Seguir sin guardar' }).click();
  await expect(range).not.toHaveText(before);
  await expect(week).not.toContainText('Regar las plantas');
});

test('changing a recipe meal into a custom dish and opening the asked planning week', async ({
  page
}) => {
  await registerAndGoto(page, '/calendar', 'Ana sintética');
  const headers = { authorization: `Bearer ${await readAccessToken(page)}` };
  const today = await page.evaluate(() => {
    const now = new Date();
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map((part) => String(part).padStart(2, '0'))
      .join('-');
  });
  const created = await page.request.post('/api/calendar/meals', {
    headers,
    data: { date: today, mealType: 'lunch', customMeal: 'Lentejas' }
  });
  expect(created.status()).toBe(201);
  const mealId = (await created.json()).data.id as string;
  const withRecipe = await page.request.patch(`/api/calendar/meals/${mealId}`, {
    headers,
    data: { recipeSnapshot: recipeCandidate('Lentejas') }
  });
  expect(withRecipe.status()).toBe(200);
  const changed = await page.request.patch(`/api/calendar/meals/${mealId}`, {
    headers,
    data: { recipeId: null, customMeal: 'Bocadillo' }
  });
  expect((await changed.json()).data).toMatchObject({
    custom_meal: 'Bocadillo',
    recipe_snapshot: null
  });

  await page.goto('/calendar/planning?tab=list&startDate=2027-03-01');
  const week = page.locator('[data-test="planning-list"] input[type="date"]');
  await expect(week).toHaveValue('2027-03-01');
  await expect(page).not.toHaveURL(/startDate/);
  await page.getByRole('button', { name: 'Semana siguiente' }).click();
  await expect(week).toHaveValue('2027-03-08');
  await page.reload();
  await expect(week).toHaveValue('2027-03-08');
  await page.goto('/calendar/planning?tab=list&startDate=2027-04-05');
  await expect(week).toHaveValue('2027-04-05');
});
