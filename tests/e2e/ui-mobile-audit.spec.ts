import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { expect, test, type Page } from './fixtures';
import { registerWithHousehold } from './helpers/auth';
import { createSyntheticRecipe } from './helpers/recipe-fixtures';

const OUTPUT = resolve(
  process.cwd(),
  '.e2e-screenshots/mobile-audit',
  process.env.UI_AUDIT_LABEL ?? 'current'
);

async function seed(page: Page) {
  const token = await page.evaluate(() => localStorage.getItem('hogar:v1:auth_token'));
  const headers = { authorization: `Bearer ${token}` };
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(path, { headers, data });
    expect(response.ok(), `${path}: ${response.status()}`).toBe(true);
    return (await response.json()).data;
  };
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  const category = await post('/api/pantry/categories', {
    name: 'Conservas',
    description: 'Botes y latas'
  });
  const products = [];
  for (const name of ['Leche entera', 'Tomate triturado', 'Garbanzos cocidos', 'Arroz redondo'])
    products.push(
      await post('/api/pantry/products', { name, category: category.key, quantity: 1 })
    );
  const items = [];
  for (const [index, name] of [
    'Yogur natural',
    'Pechuga de pollo',
    'Calabacín',
    'Huevos',
    'Pan integral',
    'Queso fresco'
  ].entries())
    items.push(
      await post('/api/pantry/ingredients', {
        name,
        category: 'dairy',
        quantity: index + 1,
        unit: 'unit',
        location: index % 2 ? 'fridge' : 'pantry',
        expiryDate: day(index * 2 - 1)
      })
    );
  const list = await post('/api/shopping/lists', { name: 'Compra semanal', store: 'Mercado' });
  for (const name of ['Tomates', 'Leche', 'Pan de molde', 'Pollo', 'Aceite de oliva', 'Manzanas'])
    await post(`/api/shopping/lists/${list.id}/items`, { name, quantity: 2, unit: 'unit' });
  await post('/api/shopping/lists', { name: 'Fiesta de cumpleaños' });
  const recipes = [];
  for (const name of ['Crema de calabacín', 'Pollo al horno con patatas', 'Lentejas de la abuela'])
    recipes.push(
      await createSyntheticRecipe(page, {
        name,
        calories: 420,
        totalTime: 35,
        ingredients: [
          { name: 'Calabacín', quantity: 2, unit: 'unit' },
          { name: 'Cebolla', quantity: 1, unit: 'unit' },
          { name: 'Aceite de oliva', quantity: 20, unit: 'ml' }
        ]
      })
    );
  for (const [offset, recipe] of recipes.entries())
    await post('/api/calendar/meals', {
      date: day(offset),
      mealType: 'lunch',
      recipeId: recipe.id,
      customMeal: recipe.name,
      servings: 2
    });
  const config = await post('/api/ai/configs', {
    name: 'Proveedor sintético',
    provider: 'custom',
    baseUrl: 'https://ui-audit.invalid/v1',
    apiKey: 'synthetic-ui-audit-only',
    model: 'synthetic-model'
  });
  return { category, product: products[0], item: items[0], list, recipe: recipes[0], config };
}

test('captura y mide todas las pantallas', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Un solo recorrido basta para la matriz visual.');
  test.setTimeout(300_000);
  mkdirSync(OUTPUT, { recursive: true });
  const shots: Array<Record<string, unknown>> = [];

  const capture = async (name: string, path: string, width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 4_000 }).catch(() => undefined);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const metrics = await page.evaluate(() => {
      const visible = (element: Element) => {
        const box = element.getBoundingClientRect();
        return box.width > 1 && box.height > 1 && getComputedStyle(element).visibility !== 'hidden';
      };
      const root = document.querySelector('main') ?? document.body;
      const controls = Array.from(
        root.querySelectorAll('button, a[href], input, select, textarea, [role="tab"]')
      ).filter(visible);
      return {
        screens: +(document.documentElement.scrollHeight / innerHeight).toFixed(1),
        overflow: document.documentElement.scrollWidth - innerWidth,
        fields: controls.filter((element) => element.matches('input, select, textarea')).length,
        actions: controls.length,
        small: controls
          .filter((element) => element.matches('button, a[href], [role="tab"]'))
          .filter((element) => {
            const box = element.getBoundingClientRect();
            return box.height < 44 || box.width < 44;
          })
          .map((element) => {
            const box = element.getBoundingClientRect();
            const label = element.getAttribute('aria-label') ?? element.textContent ?? '';
            return `${label.trim().slice(0, 28)} ${Math.round(box.width)}x${Math.round(box.height)}`;
          })
      };
    });
    await page.screenshot({
      path: join(OUTPUT, `${name}-${width}.png`),
      fullPage: true,
      animations: 'disabled'
    });
    shots.push({ name, width, ...metrics });
  };

  for (const [name, path] of [
    ['login', '/auth/login'],
    ['register', '/auth/register'],
    ['forgot', '/auth/forgot-password']
  ]) {
    await capture(name, path, 390, 844);
    await capture(name, path, 1440, 900);
  }
  await registerWithHousehold(page, '/dashboard', 'Marta');
  const data = await seed(page);
  const routes: Array<[string, string]> = [
    ['dashboard', '/dashboard'],
    ['calendar', '/calendar'],
    ['planning', '/calendar/planning'],
    ['household', '/household'],
    ['recipes', '/recipes'],
    ['recipe-new', '/recipes/new'],
    ['recipe-edit', `/recipes/${data.recipe.id}/edit`],
    ['pantry', '/pantry'],
    ['pantry-manage', '/pantry?tab=manage'],
    ['expiry', '/pantry/caducidades'],
    ['item', `/pantry/inventario/${data.item.id}`],
    ['item-edit', `/pantry/inventario/${data.item.id}/editar`],
    ['catalog', '/pantry/catalogo'],
    ['categories', '/pantry/categories'],
    ['category', `/pantry/categories/${data.category.id}`],
    ['products', '/pantry/products'],
    ['product', `/pantry/products/${data.product.id}`],
    ['shopping', '/shopping'],
    ['shopping-list', `/shopping/${data.list.id}`],
    ['receipts', '/receipts'],
    ['account', '/account'],
    ['preferences', '/preferences'],
    ['settings', '/settings'],
    ['ai-config', '/ai-config'],
    ['ai-queue', `/ai-config/${data.config.id}/queue`],
    ['logs', '/logs']
  ];
  for (const [name, path] of routes) await capture(name, path, 390, 844);
  for (const [name, path] of routes) await capture(name, path, 1440, 900);

  writeFileSync(join(OUTPUT, 'metrics.json'), JSON.stringify(shots, null, 1));
  expect(shots.filter((shot) => (shot['overflow'] as number) > 1)).toEqual([]);
});
