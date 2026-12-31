import { mkdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { registerWithHousehold } from './helpers/auth';
import { responsesCompleted, type ResponsesRequest } from './helpers/ai-responses';
import { createSyntheticRecipe } from './helpers/recipe-fixtures';

const PHOTO = readFileSync(resolve('tests/e2e/fixtures/ai-photo.webp')).toString('base64');
const SHOTS = resolve('.e2e-screenshots/ai-photos');
const GENERATED = /\/api\/recipe-images\/[a-f0-9]{24}$/;

/** Local provider that announces image output; it never calls or stores external data. */
class DrawingProvider {
  private server?: Server;
  baseUrl = '';
  imageRequests = 0;
  reviewRequests = 0;
  approve = true;
  outputs = ['text', 'image'];
  private release: () => void = () => undefined;
  private gate = Promise.resolve();

  hold(): void {
    this.gate = new Promise((done) => (this.release = done));
  }

  finish(): void {
    this.release();
  }

  async start(): Promise<void> {
    this.server = createServer(async (request, response) => {
      let text = '';
      for await (const chunk of request) text += Buffer.from(chunk).toString('utf8');
      const send = (body: unknown) =>
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (request.url === '/v1/models') {
        return send({ data: [{ id: 'drawing-model', modalities: { output: this.outputs } }] });
      }
      const body = JSON.parse(text) as ResponsesRequest & { tools?: unknown[] };
      if (body.tools) {
        this.imageRequests += 1;
        await this.gate;
        return send({
          id: 'resp_image',
          status: 'completed',
          output: [{ type: 'image_generation_call', status: 'completed', result: PHOTO }]
        });
      }
      this.reviewRequests += 1;
      return send(
        responsesCompleted(
          JSON.stringify({
            showsSubject: this.approve,
            photorealistic: true,
            hasTextOrLogos: false,
            hasDefects: false,
            quality: 9,
            problem: this.approve ? '' : 'It shows something else.'
          })
        )
      );
    });
    await new Promise<void>((listening) => this.server!.listen(0, '127.0.0.1', listening));
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
  }

  async close(): Promise<void> {
    this.finish();
    await new Promise<void>((closed) => {
      this.server!.close(() => closed());
      this.server!.closeAllConnections();
    });
  }
}

async function authorization(page: Page): Promise<{ authorization: string }> {
  const token = await page.evaluate(() => localStorage.getItem('hogar:v1:auth_token'));
  expect(token).toBeTruthy();
  return { authorization: `Bearer ${token}` };
}

async function useProvider(page: Page, provider: DrawingProvider): Promise<void> {
  const response = await page.request.post('/api/ai/configs', {
    headers: await authorization(page),
    data: {
      name: 'IA que dibuja',
      provider: 'custom',
      baseUrl: provider.baseUrl,
      apiKey: 'synthetic-photo-key',
      model: 'drawing-model',
      concurrency: 1,
      retryAttempts: 0,
      timeout: 120_000
    }
  });
  expect(response.status()).toBe(201);
}

async function openProductPhoto(page: Page, name: string): Promise<string> {
  const created = await page.request.post('/api/pantry/ingredients', {
    headers: await authorization(page),
    data: { name, category: 'dairy', quantity: 1, unit: 'unit', location: 'fridge' }
  });
  expect(created.status()).toBe(201);
  const { data } = (await created.json()) as { data: { id: string } };
  await page.goto(`/pantry/inventario/${data.id}`);
  await page.locator('[data-test="item-tab-imagen"]').click();
  return data.id;
}

async function capture(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`), animations: 'disabled' });
}

test.describe('fotos creadas con IA', () => {
  test.use({ serviceWorkers: 'block' });
  let provider: DrawingProvider;

  test.beforeEach(async () => {
    provider = new DrawingProvider();
    await provider.start();
  });

  test.afterEach(async () => {
    await provider.close();
  });

  test('crea la foto de un producto, la revisa y la comparte con otro igual', async ({
    page
  }, testInfo) => {
    const project = testInfo.project.name;
    await registerWithHousehold(page, '/pantry', 'fotos-ia-producto');
    await useProvider(page, provider);
    const name = `Yogur casero ${project} ${Date.now()}`;
    await openProductPhoto(page, name);

    const section = page.locator('[data-test="item-imagen"]');
    const create = section.getByRole('button', { name: 'Crear foto con IA' });
    await expect(create).toBeEnabled();
    expect((await create.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    provider.hold();
    await create.focus();
    await page.keyboard.press('Enter');
    await expect(section.locator('[data-test="ai-photo-status"]')).toContainText('Creando la foto');
    await expect(create).toBeDisabled();
    await section.scrollIntoViewIfNeeded();
    await capture(page, `${project}-product-pending`);
    provider.finish();

    const photo = section.locator('.item__imagen-actual');
    await expect(photo).toHaveAttribute('src', GENERATED, { timeout: 15_000 });
    await expect(section.locator('[data-test="ai-photo-label"]')).toHaveText(
      'Imagen generada con IA'
    );
    await expect(section.getByRole('button', { name: 'Crear otra con IA' })).toBeEnabled();
    expect(provider.imageRequests).toBe(1);
    expect(provider.reviewRequests).toBe(1);
    await capture(page, `${project}-product-ready`);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);

    const first = await photo.getAttribute('src');
    await openProductPhoto(page, `${name} 500 g`);
    await section.getByRole('button', { name: 'Crear foto con IA' }).click();
    await expect(photo).toHaveAttribute('src', first!);
    expect(provider.imageRequests).toBe(1);
  });

  test('explica el rechazo de la revisión y permite intentarlo de nuevo', async ({
    page
  }, testInfo) => {
    await registerWithHousehold(page, '/pantry', 'fotos-ia-rechazo');
    await useProvider(page, provider);
    provider.approve = false;
    await openProductPhoto(page, `Requesón ${testInfo.project.name} ${Date.now()}`);

    const section = page.locator('[data-test="item-imagen"]');
    const create = section.getByRole('button', { name: 'Crear foto con IA' });
    await create.click();
    await expect(section.locator('[data-test="ai-photo-status"]')).toContainText(
      'no consiguió una foto buena',
      { timeout: 15_000 }
    );
    expect(provider.imageRequests).toBe(2);
    await expect(section.locator('.item__imagen-actual')).toHaveCount(0);

    provider.approve = true;
    await create.click();
    await expect(section.locator('.item__imagen-actual')).toHaveAttribute('src', GENERATED, {
      timeout: 15_000
    });
  });

  test('crea la portada desde el editor y la enseña en la receta', async ({ page }, testInfo) => {
    const project = testInfo.project.name;
    await registerWithHousehold(page, '/recipes', 'fotos-ia-receta');
    await useProvider(page, provider);
    const recipe = await createSyntheticRecipe(page, {
      name: `Crema de calabaza ${project} ${Date.now()}`
    });
    const ready = await page.request.patch(`/api/recipes/${recipe.id}`, {
      headers: await authorization(page),
      data: { mealType: ['dinner'] }
    });
    expect(ready.status()).toBe(200);
    await page.goto(`/recipes/${recipe.id}/edit`);
    await page.getByRole('tab', { name: 'Multimedia', exact: true }).click();
    await page.getByRole('button', { name: 'Crear foto con IA' }).click();

    const form = page.locator('[data-test="recipe-editor-form"]');
    await expect(form.locator('.editor-cover-preview img').first()).toHaveAttribute(
      'src',
      GENERATED,
      { timeout: 15_000 }
    );
    await form.locator('app-ai-photo-button').scrollIntoViewIfNeeded();
    await capture(page, `${project}-recipe-editor`);
    await page
      .getByRole('button', { name: /^Guardar/ })
      .first()
      .click();
    await expect(page).not.toHaveURL(/\/edit$/);

    await page.goto(`/recipes?recipe=${encodeURIComponent(recipe.id)}`);
    await expect(page.locator('.recipe-detail__cover img')).toHaveAttribute('src', GENERATED);
    await expect(page.locator('.recipe-detail__image-credit')).toHaveText(/Imagen generada con IA/);
    await expect(page.locator('.recipe-detail__image-credit a')).toHaveCount(0);
    for (const width of [320, 393, 800, 1100, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      const { cover, credit } = await page.locator('.recipe-detail__cover').evaluate((element) => ({
        cover: element.getBoundingClientRect().bottom,
        credit: element.querySelector('.recipe-detail__image-credit')!.getBoundingClientRect()
          .bottom
      }));
      expect(credit, `el pie de foto se corta a ${width}px`).toBeLessThanOrEqual(cover + 1);
    }
    if (project === 'mobile-chrome') await page.setViewportSize({ width: 393, height: 851 });
    await capture(page, `${project}-recipe-detail`);
  });

  test('avisa cuando la IA configurada no crea fotos', async ({ page }) => {
    provider.outputs = ['text'];
    await registerWithHousehold(page, '/pantry', 'fotos-ia-sin-soporte');
    await useProvider(page, provider);
    await openProductPhoto(page, `Cuajada ${Date.now()}`);
    await expect(page.locator('[data-test="ai-photo-unavailable"]')).toHaveText(
      'Tu IA configurada no puede crear fotos de esto.'
    );
    await expect(page.locator('[data-test="ai-photo-create"]')).toHaveCount(0);
    expect(provider.imageRequests).toBe(0);
  });
});
