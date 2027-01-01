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
    'Queso fresco',
    ...Array.from({ length: 24 }, (_, index) => `Producto ${index + 1}`)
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
  for (const name of [
    'Tomates',
    'Leche',
    'Pan de molde',
    'Pollo',
    'Aceite de oliva',
    'Manzanas',
    ...Array.from({ length: 14 }, (_, index) => `Artículo ${index + 1}`)
  ])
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

function appRoutes(data: Awaited<ReturnType<typeof seed>>): Array<[string, string]> {
  return [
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
    ['receipt-history', '/receipts/history'],
    ['ai-activity', '/ai-activity'],
    ['account', '/account'],
    ['account-security', '/account?tab=security'],
    ['preferences', '/preferences'],
    ['settings', '/settings'],
    ['settings-modules', '/settings?tab=modules'],
    ['ai-config', '/ai-config'],
    ['ai-queue', `/ai-config/${data.config.id}/queue`],
    ['logs', '/logs']
  ];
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
    await page.screenshot({
      path: join(OUTPUT, `${name}-${width}-fold.png`),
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
  const routes = appRoutes(data);
  for (const [name, path] of routes) await capture(name, path, 390, 844);
  for (const [name, path] of routes) await capture(name, path, 1440, 900);

  writeFileSync(join(OUTPUT, 'metrics.json'), JSON.stringify(shots, null, 1));
  expect(shots.filter((shot) => (shot['overflow'] as number) > 1)).toEqual([]);
});

test('cada pantalla cabe y se toca bien en movil y tableta, en claro y oscuro', async ({
  page
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chrome', 'Necesita puntero tactil.');
  test.setTimeout(600_000);
  mkdirSync(OUTPUT, { recursive: true });
  await registerWithHousehold(page, '/dashboard', 'Marta');
  const routes = appRoutes(await seed(page));
  const problems: string[] = [];

  for (const [width, height, scheme] of [
    [320, 568, 'light'],
    [390, 844, 'dark'],
    [768, 1024, 'light']
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate((theme) => localStorage.setItem('hogar:v1:theme', theme), scheme);
    for (const [name, path] of routes) {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle', { timeout: 4_000 }).catch(() => undefined);
      await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
      const found = await page.evaluate((phone) => {
        const size = (element: Element) => {
          const box = element.getBoundingClientRect();
          const area = getComputedStyle(element, '::before');
          const expanded = area.content !== 'none' && area.position === 'absolute';
          return {
            width: Math.max(box.width, expanded ? parseFloat(area.width) || 0 : 0),
            height: Math.max(box.height, expanded ? parseFloat(area.height) || 0 : 0)
          };
        };
        // La tableta usa las tablas densas de escritorio: alli solo se comprueba que nada desborde.
        const small = Array.from(
          document.querySelectorAll('main button, main [role="tab"], main [role="switch"]')
        )
          .filter((element) => element.getBoundingClientRect().width > 1)
          .filter((element) => getComputedStyle(element).visibility !== 'hidden')
          // Seven days share 320 px: numbers and blocks keep the height but not the width.
          .filter(
            (element) =>
              size(element).height < 43.5 ||
              size(element).width < (element.matches('.tl__daynum, .tl__block') ? 38.5 : 43.5)
          )
          .map((element) => {
            const { width: w, height: h } = size(element);
            const label = element.getAttribute('aria-label') ?? element.textContent ?? '';
            return `${element.className} «${label.trim().slice(0, 24)}» ${Math.round(w)}x${Math.round(h)}`;
          });
        const context = document.createElement('canvas').getContext('2d', {
          willReadFrequently: true
        });
        const rgba = (color: string): number[] => {
          if (!context) return [0, 0, 0, 0];
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = color;
          context.fillRect(0, 0, 1, 1);
          return Array.from(context.getImageData(0, 0, 1, 1).data);
        };
        const luminance = (color: number[]) =>
          color.slice(0, 3).reduce((sum, value, index) => {
            const channel = value / 255;
            const linear =
              channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
            return sum + linear * [0.2126, 0.7152, 0.0722][index];
          }, 0);
        const contrast = (element: Element) => {
          const text = rgba(getComputedStyle(element).color);
          let parent: Element | null = element;
          while (parent && rgba(getComputedStyle(parent).backgroundColor)[3] < 200) {
            parent = parent.parentElement;
          }
          const back = rgba(getComputedStyle(parent ?? document.body).backgroundColor);
          const [high, low] = [luminance(text), luminance(back)].sort((a, b) => b - a);
          return (high + 0.05) / (low + 0.05);
        };
        const faint = Array.from(document.querySelectorAll('main *'))
          .filter((element) =>
            Array.from(element.childNodes).some(
              (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()
            )
          )
          .filter((element) => element.getBoundingClientRect().width > 1)
          .filter((element) => !element.closest(':disabled, [aria-hidden="true"], option'))
          .filter((element) => contrast(element) < 3)
          .map(
            (element) =>
              `contraste ${contrast(element).toFixed(1)} ${element.className} «${element.textContent?.trim().slice(0, 24)}»`
          );
        const inScroller = (element: Element) => {
          for (let node = element.parentElement; node; node = node.parentElement) {
            if (/auto|scroll/.test(getComputedStyle(node).overflowX)) return true;
          }
          return false;
        };
        const clipped = Array.from(document.querySelectorAll('main button, main a'))
          .filter((element) => element.getBoundingClientRect().right > innerWidth + 1)
          .filter((element) => !inScroller(element))
          .map((element) => `cortado «${element.textContent?.trim().slice(0, 24)}»`);
        const overlapping = Array.from(document.querySelectorAll('main button'))
          .filter((element) => element.nextElementSibling === null && !inScroller(element))
          .flatMap((element) => {
            const host = element.parentElement?.closest('app-button');
            const next = host?.nextElementSibling?.querySelector('button');
            if (!next) return [];
            const box = element.getBoundingClientRect();
            const other = next.getBoundingClientRect();
            return box.right > other.left + 1 &&
              box.top < other.top + 1 &&
              box.bottom > other.top + 1
              ? [`solapado «${element.textContent?.trim().slice(0, 24)}»`]
              : [];
          });
        const overflow = document.documentElement.scrollWidth - innerWidth;
        return [
          ...new Set([...clipped, ...overlapping]),
          ...new Set(faint),
          ...new Set(phone ? small : []),
          ...(overflow > 1 ? [`desborda ${overflow}px`] : [])
        ];
      }, width < 768);
      problems.push(...found.map((problem) => `${name}@${width}: ${problem}`));
      await page.screenshot({
        path: join(OUTPUT, `${name}-${width}-${scheme}.png`),
        animations: 'disabled'
      });
    }
  }
  expect(problems).toEqual([]);
});

test('las tablas dejan a la vista buscar, filtrar y paginar mientras se recorren', async ({
  page
}) => {
  await registerWithHousehold(page, '/dashboard', 'Marta');
  await seed(page);
  const phone = page.viewportSize()!.width < 720;
  for (const path of ['/pantry', '/pantry/catalogo', '/pantry/categories', '/pantry/products']) {
    await page.goto(path);
    const table = page.locator('app-data-table');
    const rows = table.locator('.tabla__fila');
    await expect(rows.nth(12)).toBeAttached();
    const first = await rows.first().boundingBox();
    if (phone)
      expect(first!.y, `${path}: primera fila`).toBeLessThan(page.viewportSize()!.height * 0.55);
    await rows.nth(12).evaluate((row) => row.scrollIntoView({ block: 'center' }));
    for (const control of [
      table.locator('input[type="search"]'),
      table.locator('[data-test="tabla-siguiente"]'),
      table.locator('[data-test="tabla-rango"]'),
      table.locator('[data-test="tabla-tamano"]'),
      (await table.locator('[data-test="tabla-hoja-abrir"]').isVisible())
        ? table.locator('[data-test="tabla-hoja-abrir"]')
        : table.locator('[data-test^="tabla-filtro-"]').first()
    ]) {
      const reachable = await control.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return element.contains(top) || !!top?.contains(element);
      });
      expect(reachable, `${path}: ${control}`).toBe(true);
    }
  }
});

test('ninguna tabla deja un boton de fila fuera de alcance en escritorio', async ({
  page
}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Mide anchos de escritorio.');
  await registerWithHousehold(page, '/dashboard', 'Marta');
  await seed(page);
  const hidden: string[] = [];
  for (const width of [1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ['/pantry', '/pantry/catalogo', '/pantry/categories', '/pantry/products']) {
      await page.goto(path);
      const last = page.locator('.tabla__fila').nth(2).locator('button').last();
      // The page transition covers everything for a moment.
      const reachable = await expect
        .poll(
          () =>
            last.evaluate((element) => {
              element.scrollIntoView({ block: 'center', inline: 'nearest' });
              const box = element.getBoundingClientRect();
              return element.contains(
                document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
              );
            }),
          { timeout: 3_000 }
        )
        .toBe(true)
        .then(
          () => true,
          () => false
        );
      if (!reachable) hidden.push(`${path}@${width}`);
    }
  }
  expect(hidden).toEqual([]);
});

test('en tactil la interfaz no se selecciona y lo que se lee o escribe si', async ({
  page
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chrome', 'Necesita puntero tactil.');
  await registerWithHousehold(page, '/receipts', 'Marta');
  const selection = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((element) => getComputedStyle(element).userSelect);
  expect(await selection('main h2')).not.toBe('text');
  expect(await selection('button span')).not.toBe('text');
  expect(await selection('main p')).toBe('text');
  await page.goto('/receipts/history');
  expect(await selection('input[type="search"]')).toBe('text');
  const heading = page.locator('button', { hasText: 'Filtros' });
  await heading.dblclick();
  expect(await page.evaluate(() => getSelection()?.toString() ?? '')).toBe('');
});

test('el tabulador sigue el orden de lectura', async ({ page }) => {
  test.setTimeout(180_000);
  await registerWithHousehold(page, '/dashboard', 'Marta');
  const problems: string[] = [];
  for (const [name, path] of appRoutes(await seed(page))) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 2_000 }).catch(() => undefined);
    const jumps = await page.evaluate(() => {
      // A bar pinned to the screen is read where it was written, not where it floats.
      const pinned = (element: Element | null): boolean =>
        !!element &&
        (['fixed', 'sticky'].includes(getComputedStyle(element).position) ||
          pinned(element.parentElement));
      const stops = Array.from(
        document.querySelectorAll<HTMLElement>(
          'main button, main a[href], main input, main select, main textarea, main summary, main [tabindex]'
        )
      ).filter(
        (element) =>
          element.tabIndex >= 0 &&
          !element.matches(':disabled') &&
          element.getClientRects().length > 0 &&
          !element.closest('.tl') &&
          !pinned(element)
      );
      const found = stops.filter(({ tabIndex }) => tabIndex > 0).map(() => 'tabindex positivo');
      for (let index = 1; index < stops.length; index++) {
        const before = stops[index - 1].getBoundingClientRect();
        const next = stops[index].getBoundingClientRect();
        // Going up is only right when the next stop starts another column.
        if (next.bottom <= before.top && next.left < before.right) {
          const label = (element: HTMLElement) =>
            (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 24) ||
            element.id ||
            element.className;
          found.push(`${label(stops[index - 1])} -> ${label(stops[index])}`);
        }
      }
      return found;
    });
    problems.push(...jumps.map((jump) => `${name}: ${jump}`));
  }
  expect(problems).toEqual([]);
});

test('los margenes coinciden y los controles vecinos miden lo mismo', async ({ page }) => {
  test.setTimeout(240_000);
  await registerWithHousehold(page, '/dashboard', 'Marta');
  const routes = appRoutes(await seed(page));
  const problems: string[] = [];
  const edges: string[] = [];
  const phone = page.viewportSize()!.width < 720;

  for (const [name, path] of routes) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 2_000 }).catch(() => undefined);
    const found = await page.evaluate(() => {
      const main = document.querySelector('main')!;
      const pinnedBar = (element: Element | null): Element | null =>
        !element || ['fixed', 'sticky'].includes(getComputedStyle(element).position)
          ? element
          : pinnedBar(element.parentElement);
      const painted = (element: Element) => {
        const style = getComputedStyle(element);
        return (
          parseFloat(style.borderTopWidth) > 0 || !/, 0\)$|transparent/.test(style.backgroundColor)
        );
      };
      const shown = (element: Element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return (
          box.width > 2 &&
          box.height > 2 &&
          style.visibility !== 'hidden' &&
          style.opacity !== '0' &&
          style.clipPath === 'none' &&
          !element.closest('.tl')
        );
      };
      const name = (element: Element) =>
        (
          element.getAttribute('data-test') ??
          element.getAttribute('aria-label') ??
          (element.textContent?.trim() || element.id || element.className)
        ).slice(0, 30);
      const controls = Array.from(
        main.querySelectorAll('button, a, select, input:not([type="checkbox"], [type="radio"])')
      ).filter((element) => shown(element) && painted(element));
      const problems: string[] = [];
      for (const [index, left] of controls.entries()) {
        for (const right of controls.slice(index + 1)) {
          if (left.contains(right) || right.contains(left)) continue;
          // A pinned bar passes over what scrolls: they are not neighbours.
          if (pinnedBar(left) !== pinnedBar(right)) continue;
          const a = left.getBoundingClientRect();
          const b = right.getBoundingClientRect();
          const gap = Math.max(b.left - a.right, a.left - b.right);
          const shared = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (gap < 0 || gap > 24 || shared < Math.min(a.height, b.height) / 2) continue;
          const radius = [left, right].map((element) =>
            Math.min(
              parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0,
              element.getBoundingClientRect().height / 2
            )
          );
          const differences = [
            Math.abs(a.height - b.height) > 1 &&
              `alto ${a.height.toFixed(1)}/${b.height.toFixed(1)}`,
            Math.abs(a.top + a.bottom - b.top - b.bottom) > 2 &&
              `centro ${((a.top + a.bottom - b.top - b.bottom) / 2).toFixed(1)}`,
            Math.abs(radius[0] - radius[1]) > 1 && `radio ${radius.join('/')}`
          ].filter(Boolean);
          if (differences.length)
            problems.push(`${name(left)} | ${name(right)}: ${differences.join(', ')}`);
        }
      }
      // Ordinary content scrolls away from under the floating assistant; a pinned bar never does.
      const assistant = document
        .querySelector('[data-test="ai-assistant-open"]')
        ?.getBoundingClientRect();
      for (const control of controls) {
        const box = control.getBoundingClientRect();
        if (
          assistant &&
          pinnedBar(control) &&
          box.right > assistant.left &&
          box.bottom > assistant.top &&
          box.top < assistant.bottom &&
          box.left < assistant.right
        )
          problems.push(`${name(control)}: tapado por el asistente`);
      }
      // What is drawn: the outer edge of each screen, whatever its blocks are called.
      const drawn: DOMRect[] = [];
      const visit = (element: Element) => {
        if (!shown(element) && getComputedStyle(element).display !== 'contents') {
          if (getComputedStyle(element).clipPath !== 'none') return;
        }
        const text = Array.from(element.childNodes).some(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim()
        );
        if (
          shown(element) &&
          getComputedStyle(element).position !== 'fixed' &&
          (text || painted(element) || element.matches('svg, img, input'))
        ) {
          drawn.push(element.getBoundingClientRect());
          return;
        }
        for (const child of Array.from(element.children)) visit(child);
      };
      for (const child of Array.from(main.children)) visit(child);
      const bar = innerWidth < 1024 ? 56 : 0;
      return {
        problems: [...new Set(problems)],
        left: Math.round(Math.min(...drawn.map((box) => box.left))),
        right: Math.round(innerWidth - Math.max(...drawn.map((box) => box.right))),
        top: Math.round(Math.min(...drawn.map((box) => box.top)) + scrollY - bar)
      };
    });
    problems.push(...found.problems.map((problem) => `${name}: ${problem}`));
    // The phone calendar fills the screen edge to edge on purpose.
    if (phone && name !== 'calendar' && found.top !== 16)
      problems.push(`${name}: empieza a ${found.top} px de la barra, no a 16`);
    edges.push(`${name}: ${found.left}/${found.right}/${found.top}`);
  }
  mkdirSync(OUTPUT, { recursive: true });
  writeFileSync(
    join(OUTPUT, `geometry-${phone ? 'phone' : 'desktop'}.txt`),
    [...problems, '', ...edges].join('\n')
  );
  expect(problems).toEqual([]);
});
