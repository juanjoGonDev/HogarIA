import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { test } from './fixtures';
import { registerWithHousehold } from './helpers/auth';

const DIR = process.env.E2E_SCREENSHOT_DIR ?? '.e2e-screenshots/photos-on-cards';
const PHOTO = '/api/recipe-images/0123456789abcdef01234567';

async function capture(page: Page, testInfo: TestInfo, name: string) {
  mkdirSync(DIR, { recursive: true });
  await page.screenshot({
    path: join(DIR, `${name}-${testInfo.project.name}.png`),
    animations: 'disabled'
  });
}

test('the home page and the members list show the photos they receive', async ({
  page
}, testInfo) => {
  await registerWithHousehold(page, '/dashboard', 'Ada Sintética');
  const picture = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 600, height: 900 });
    const paint = canvas.getContext('2d')!;
    paint.fillStyle = '#f2c14e';
    paint.fillRect(0, 0, 600, 900);
    paint.fillStyle = '#b5541c';
    paint.arc(300, 450, 200, 0, 7);
    paint.fill();
    return canvas.toDataURL('image/png');
  });
  await page.route(`**${PHOTO}`, (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(picture.split(',')[1], 'base64')
    })
  );
  await page.route(/\/api\/recipes(\?|$)/, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.data.recipes.forEach((recipe: { image: string | null }, index: number) => {
      recipe.image = index === 1 ? null : PHOTO;
    });
    await route.fulfill({ response, json });
  });
  await page.route(/\/api\/household$/, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    for (const member of json.data.members) member.avatar = picture;
    await route.fulfill({ response, json });
  });

  await page.goto('/dashboard');
  const covers = page.locator('.recipes-grid .recipe-card__image');
  await expect(covers).toHaveCount(6);
  await covers.first().scrollIntoViewIfNeeded();
  const photo = covers.first().locator('img');
  await expect
    .poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(600);
  const sizes = await covers.evaluateAll((items) =>
    items.map((item) => {
      const box = item.getBoundingClientRect();
      const image = item.querySelector('img')?.getBoundingClientRect();
      return [box.height, image?.width ?? box.width, image?.height ?? box.height, box.width];
    })
  );
  for (const [height, imageWidth, imageHeight, width] of sizes) {
    expect(Math.abs(height - sizes[0][0])).toBeLessThanOrEqual(1);
    expect(Math.abs(imageHeight - height)).toBeLessThanOrEqual(1);
    expect(Math.abs(imageWidth - width)).toBeLessThanOrEqual(1);
  }
  await expect(covers.nth(1).locator('app-icon')).toBeVisible();
  await capture(page, testInfo, 'home');

  await page.goto('/household?tab=members');
  const face = page.locator('.member-card app-avatar img').first();
  await expect(face).toBeVisible();
  await expect.poll(() => face.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(600);
  await capture(page, testInfo, 'members');
});

test('the inventory shows a small photo of each product beside its name', async ({
  page
}, testInfo) => {
  await registerWithHousehold(page, '/pantry', 'Ada Sintética');
  const names = ['Plátano de Canarias muy maduro', 'Sal', 'Yogur', 'Arroz'];
  const headers = {
    authorization: `Bearer ${await page.evaluate(() => localStorage.getItem('hogar:v1:auth_token'))}`
  };
  for (const name of names) {
    const response = await page.request.post('/api/pantry/ingredients', {
      headers,
      data: { name, category: 'other', quantity: 1, unit: 'unit', location: 'pantry' }
    });
    expect(response.ok()).toBeTruthy();
  }
  const broken = '/api/recipe-images/ffffffffffffffffffffffff';
  const picture = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 600, height: 300 });
    const paint = canvas.getContext('2d')!;
    paint.fillStyle = '#f2c14e';
    paint.fillRect(0, 0, 600, 300);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.route(`**${PHOTO}`, (route) =>
    route.fulfill({ contentType: 'image/png', body: Buffer.from(picture, 'base64') })
  );
  await page.route(/\/api\/pantry\/ingredients(\?|$)/, async (route) => {
    const response = await route.fetch();
    const text = (await response.text()).replace(/"name":"(Plátano[^"]*|Yogur|Arroz)"/g, (found) =>
      found.includes('Arroz') ? `${found},"image":"${broken}"` : `${found},"image":"${PHOTO}"`
    );
    await route.fulfill({ response, body: text.replace(/"image":null,?/g, '') });
  });
  await page.reload();
  const links = page.locator('[data-test^="pantry-item-"]');
  await expect(links).toHaveCount(4);
  const link = (name: string) => links.filter({ hasText: name });
  const shown = link('Yogur').locator('img');
  await expect
    .poll(() => shown.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(600);
  await expect(link('Arroz').locator('img')).toBeHidden();
  await expect(link('Sal').locator('img')).toHaveCount(0);

  const size = page.viewportSize()!;
  for (const width of [320, 393, 719, 720, 1280, 1440, size.width]) {
    await page.setViewportSize({ width, height: size.height });
    await expect(links).toHaveCount(4);
    await expect(async () => {
      const tiles = await links
        .locator('.celda-nombre__foto')
        .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
      for (const tile of tiles) {
        expect([tile.width, tile.height]).toEqual([40, 40]);
        expect(Math.abs(tile.x - tiles[0].x)).toBeLessThanOrEqual(1);
      }
    }).toPass({ timeout: 5_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width
    );
    const extra = await page
      .locator('.tabla__lienzo')
      .evaluate(
        (box) =>
          box.scrollWidth -
          Math.max(box.clientWidth, box.querySelector<HTMLElement>('table')!.offsetWidth)
      );
    expect(extra).toBeLessThanOrEqual(1);
    const remove = page.locator('[data-test^="pantry-eliminar-"]').first();
    await remove.scrollIntoViewIfNeeded();
    await page.locator('.tabla__lienzo').evaluate((box) => (box.scrollLeft = 0));
    await expect(remove).toBeInViewport({ ratio: 1 });
    await remove.click({ trial: true });
    if (width === 320) {
      await links.first().scrollIntoViewIfNeeded();
      await capture(page, testInfo, 'inventory-320');
    }
  }
  await links.first().scrollIntoViewIfNeeded();
  await capture(page, testInfo, 'inventory');
  await link('Yogur').locator('.celda-nombre__foto').click();
  await expect(page).toHaveURL(/\/pantry\/inventario\//);
});
