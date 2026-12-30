import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from './fixtures';
import { registerWithHousehold } from './helpers/auth';

const TOKEN_KEY = 'hogar:v1:auth_token';

async function saveAllergy(page: Page): Promise<void> {
  const token = await page.evaluate((key) => window.localStorage.getItem(key), TOKEN_KEY);
  const saved = await page.request.patch('/api/auth/taste', {
    headers: { authorization: `Bearer ${token}` },
    data: { taste: { allergies: ['cacahuete'] }, onboardingStatus: 'done' }
  });
  expect(saved.ok()).toBeTruthy();
}

async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const folder = resolve('.e2e-screenshots', 'profile-session');
  mkdirSync(folder, { recursive: true });
  await page.screenshot({
    path: join(folder, `${testInfo.project.name}-${name}.png`),
    animations: 'disabled'
  });
}

test('changing the recipe view keeps the saved allergies', async ({ page }, testInfo) => {
  await registerWithHousehold(page, '/recipes', `keep-allergy-${testInfo.project.name}`);
  await saveAllergy(page);
  await page.goto('/recipes');

  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/auth/profile') && response.request().method() === 'PATCH'
  );
  const list = page.locator('[data-test="recipe-view-list"]');
  const target =
    (await list.getAttribute('aria-pressed')) === 'true'
      ? page.locator('[data-test="recipe-view-grid"]')
      : list;
  await target.click();
  expect((await saved).ok()).toBeTruthy();

  await page.goto('/preferences?tab=allergies');
  await expect(page.locator('[data-test="preferences-tab-allergies"] .tab__count')).toHaveText('1');
});

test('a profile that fails to load offers a retry and is never overwritten', async ({
  page
}, testInfo) => {
  await registerWithHousehold(page, '/recipes', `profile-retry-${testInfo.project.name}`);
  await saveAllergy(page);
  let failing = true;
  await page.route('**/api/auth/taste', (route) =>
    failing ? route.fulfill({ status: 503, json: {} }) : route.continue()
  );

  await page.goto('/preferences?tab=allergies');
  const retry = page.locator('[data-test="load-retry"]').getByRole('button');
  await expect(retry).toBeVisible();
  await expect(page.locator('[data-form-bar]')).toHaveCount(0);
  expect((await retry.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await capture(page, testInfo, 'preferences-retry');

  failing = false;
  await retry.click();
  await expect(page.locator('[data-test="preferences-tab-allergies"] .tab__count')).toHaveText('1');
  await expect(page.locator('[data-form-bar]')).toBeVisible();
});

test('an expired access token is renewed without closing the session or warning', async ({
  page
}, testInfo) => {
  await registerWithHousehold(page, '/pantry', `renew-${testInfo.project.name}`);
  await page.evaluate((key) => {
    const [header, payload, signature] = (window.localStorage.getItem(key) ?? '').split('.');
    const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    const expired = btoa(JSON.stringify({ ...claims, exp: 1 })).replace(/=+$/, '');
    window.localStorage.setItem(key, `${header}.${expired}.${signature}`);
  }, TOKEN_KEY);
  const renewed = page.waitForResponse((response) => response.url().endsWith('/api/auth/refresh'));

  await page.goto('/pantry');
  expect((await renewed).ok()).toBeTruthy();
  await expect(page).toHaveURL(/\/pantry/);
  await expect(page.locator('.pantry__header')).toBeVisible();
  await expect(page.getByText('Sesión caducada')).toHaveCount(0);
});

test('a receipt that cannot be loaded offers a retry instead of loading forever', async ({
  page
}, testInfo) => {
  await registerWithHousehold(page, '/receipts', `receipt-retry-${testInfo.project.name}`);
  await page.route('**/api/receipts/synthetic-receipt', (route) =>
    route.fulfill({ status: 503, json: {} })
  );
  await page.goto('/receipts/synthetic-receipt');

  await expect(page.getByRole('alert').filter({ hasText: 'No se ha podido cargar' })).toBeVisible();
  await expect(page.locator('[data-test="load-retry"]').getByRole('button')).toBeVisible();
  await capture(page, testInfo, 'receipt-retry');
});
