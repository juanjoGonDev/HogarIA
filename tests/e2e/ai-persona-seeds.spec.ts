import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

import { expect, test } from './fixtures';
import { activateAiPersona, seedAiPersonaMatrix } from './helpers/ai-persona-seeds';
import { configureDemoAiProviders } from './helpers/demo-ai-provider-seeds';
import { logout, readAccessToken } from './helpers/auth';

const PERSONA_SCREENSHOT_DIR = resolve(process.cwd(), '.e2e-screenshots/ai-persona-seeds');
const DEMO_PROFILE_SCREENSHOT_DIR = resolve(process.cwd(), '.e2e-screenshots/demo-profiles');

async function captureHousehold(
  page: import('@playwright/test').Page,
  household: { name: string; members: Array<unknown> },
  viewport: { width: number; height: number },
  fileName: string
): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto('/household');
  await expect(page.locator('.household-info__name')).toHaveText(household.name, {
    timeout: 15000
  });
  await page.locator('[data-test="household-tab-members"]').click();
  await expect(page.locator('.members-list .member-card')).toHaveCount(household.members.length);
  await expect(page.locator('.members-list')).toContainText('Apenas cocino');
  await page.screenshot({
    path: resolve(PERSONA_SCREENSHOT_DIR, fileName),
    fullPage: true,
    animations: 'disabled'
  });
}

test('genera perfiles sintéticos solos y de hogar con la matriz completa', async ({
  page
}, testInfo) => {
  test.setTimeout(5 * 60 * 1000);
  test.skip(
    testInfo.project.name !== 'chromium',
    'La matriz escribe una vez por ejecución aislada; se captura UI desktop y mobile en Chromium.'
  );
  test.skip(
    process.env.HOGARIA_AI_SEED_GENERATION !== '1',
    'La creación opt-in de perfiles sintéticos requiere el stack E2E aislado.'
  );

  const runId = process.env.E2E_SEED;
  expect(runId).toBeTruthy();
  if (process.env.HOGARIA_AI_SEED_GENERATION_INJECT_FAILURE === 'after-first-account') {
    let registrations = 0;
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (request.method() === 'POST' && url.pathname === '/api/auth/register') {
        registrations += 1;
      }
    });

    let injectedFailure: unknown;
    try {
      await seedAiPersonaMatrix(page, runId!);
    } catch (error) {
      injectedFailure = error;
    }
    expect(registrations).toBe(1);
    if (injectedFailure === undefined) {
      throw new Error('Expected an injected failure after the first synthetic account.');
    }
    throw injectedFailure;
  }

  const seeded = await seedAiPersonaMatrix(page, runId!);
  if (process.env.HOGARIA_AI_SEED_GENERATION_INJECT_FAILURE === 'after-seed') {
    throw new Error('Injected failure after synthetic persona seeding.');
  }

  expect(Object.keys(seeded.accounts)).toHaveLength(10);
  expect(seeded.households['solo-one'].members).toHaveLength(1);
  expect(seeded.households['solo-two'].members).toHaveLength(1);
  expect(seeded.households.couple.members).toHaveLength(2);
  expect(seeded.households.family.members).toHaveLength(6);
  expect(seeded.households.family.members.map((member) => member.role).sort()).toEqual(
    ['admin', 'child', 'child', 'child', 'child', 'member'].sort()
  );

  await mkdir(PERSONA_SCREENSHOT_DIR, { recursive: true });
  const soloAccount = seeded.accounts['solo-beginner'];
  const soloHousehold = seeded.households['solo-one'];
  await activateAiPersona(page, soloAccount);
  await captureHousehold(page, soloHousehold, { width: 1440, height: 900 }, 'solo-desktop.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.locator('.household-info__name')).toHaveText(soloHousehold.name, {
    timeout: 15000
  });
  await page.locator('[data-test="household-tab-members"]').click();
  await expect(page.locator('.members-list .member-card')).toHaveCount(1);
  await page.screenshot({
    path: resolve(PERSONA_SCREENSHOT_DIR, 'solo-mobile.png'),
    fullPage: true,
    animations: 'disabled'
  });

  const familyOwner = seeded.accounts['family-owner'];
  const familyHousehold = seeded.households.family;
  await activateAiPersona(page, familyOwner);
  await captureHousehold(page, familyHousehold, { width: 1440, height: 900 }, 'family-desktop.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.locator('.household-info__name')).toHaveText(familyHousehold.name, {
    timeout: 15000
  });
  await page.locator('[data-test="household-tab-members"]').click();
  await expect(page.locator('.members-list .member-card')).toHaveCount(6);
  await page.screenshot({
    path: resolve(PERSONA_SCREENSHOT_DIR, 'family-mobile.png'),
    fullPage: true,
    animations: 'disabled'
  });

  test.skip(
    process.env.HOGARIA_DEMO_PROFILE_E2E !== '1',
    'El selector requiere su permiso específico y la base de datos E2E aislada.'
  );
  await mkdir(DEMO_PROFILE_SCREENSHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/auth/demo');
  const demoProfiles = page.locator('.demo-profiles__table tbody tr');
  await expect(demoProfiles).toHaveCount(10);
  await expect(page.locator(`app-button[data-profile-id="${familyOwner.userId}"]`)).toBeVisible();
  const ownerProfileRow = page.getByRole('row', { name: 'Perfil hogar administrador' });
  await expect(ownerProfileRow).toContainText(familyHousehold.name);
  await expect(ownerProfileRow).toContainText('Alergias');
  await expect(
    page.getByRole('button', { name: 'Perfil actual: Perfil hogar administrador' })
  ).toBeDisabled();
  await expect(page.locator('.demo-profiles__table')).not.toContainText('@hogaria.test');
  await page.keyboard.press('Tab');
  await expect(page.locator('.demo-profiles__table button').first()).toBeFocused();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.screenshot({
    path: resolve(DEMO_PROFILE_SCREENSHOT_DIR, 'profiles-desktop.png'),
    fullPage: true,
    animations: 'disabled'
  });

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
    if (width === 390) {
      await page.screenshot({
        path: resolve(DEMO_PROFILE_SCREENSHOT_DIR, 'profiles-mobile.png'),
        fullPage: true,
        animations: 'disabled'
      });
    }
  }

  await page.getByRole('button', { name: 'Entrar como Perfil solo principiante' }).click();
  await page.waitForURL(/.*dashboard/);
  await expect
    .poll(() =>
      page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key) ?? '{}').id,
        'hogar:v1:current_user'
      )
    )
    .toBe(soloAccount.userId);
  const switchedToken = await readAccessToken(page);
  const householdResponse = await page.request.get(
    new URL('/api/household', page.url()).toString(),
    {
      headers: { authorization: `Bearer ${switchedToken}` }
    }
  );
  expect(householdResponse.ok()).toBeTruthy();
  const switchedHousehold = await householdResponse.json();
  expect(switchedHousehold.data.id).toBe(seeded.households['solo-one'].id);

  await logout(page);
  await page.goto('/auth/demo');
  await expect(demoProfiles).toHaveCount(10);
  await page.getByRole('button', { name: 'Entrar como Perfil hogar administrador' }).click();
  await page.waitForURL(/.*dashboard/);
  await expect
    .poll(() =>
      page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key) ?? '{}').id,
        'hogar:v1:current_user'
      )
    )
    .toBe(familyOwner.userId);

  const syntheticProvider = {
    token: 'synthetic-demo-provider-old-token-000000000000',
    model: 'gpt-5',
    baseUrl: 'http://127.0.0.1:3001/v1'
  };
  const rotatedSyntheticProvider = {
    token: 'synthetic-demo-provider-new-token-000000000000',
    model: 'gpt-5',
    baseUrl: 'http://127.0.0.1:3001/v1'
  };
  await configureDemoAiProviders(page, syntheticProvider, runId!);
  await configureDemoAiProviders(page, rotatedSyntheticProvider, runId!);
  await configureDemoAiProviders(page, rotatedSyntheticProvider, runId!);

  testInfo.annotations.push({
    type: 'synthetic-seed-count',
    description:
      '10 users; 2 one-member homes; 1 couple (2 members); 1 family (6 members); all four demo homes accept an updated bearer without duplicate configs.'
  });
});
