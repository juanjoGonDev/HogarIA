import { expect, test } from './fixtures';
import { registerAndGoto } from './helpers/auth';

test.use({ viewport: { width: 390, height: 844 } });

test.describe('Estructura móvil de la app', () => {
  test('la barra superior da título, vuelve un nivel y devuelve el menú en la raíz', async ({
    page
  }) => {
    await registerAndGoto(page, '/pantry/catalogo', 'app-bar');
    await expect(page.locator('[data-test="app-bar-title"]')).toHaveText('Catálogo');

    const back = page.locator('[data-test="app-bar-back"]');
    const box = await back.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
    await back.click();

    await expect(page).toHaveURL(/\/pantry$/);
    await expect(page.locator('[data-test="app-bar-title"]')).toHaveText('Inventario');
    await expect(back).toHaveCount(0);
    await expect(page.locator('.header__menu')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('heading', { level: 1, name: /Inventario/ })).toHaveCount(1);
  });

  test('las tablas son filas compactas y no desbordan', async ({ page }) => {
    await registerAndGoto(page, '/pantry/catalogo', 'compact-rows');
    const rows = page.locator('[data-test^="tabla-fila-"]');
    await expect(rows.first()).toBeVisible();
    const heights = await rows.evaluateAll((list) =>
      list.map((row) => row.getBoundingClientRect().height)
    );
    expect(Math.max(...heights)).toBeLessThanOrEqual(96);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    ).toBeLessThanOrEqual(0);
  });

  test('un diálogo es una hoja inferior que se cierra arrastrando', async ({ page }) => {
    await registerAndGoto(page, '/pantry', 'sheet-drag');
    await page.getByRole('button', { name: '+ Agregar', exact: true }).click();
    const sheet = page.locator('.modal-overlay [role="dialog"]');
    await expect(sheet).toBeVisible();
    await expect
      .poll(async () => {
        const box = await sheet.boundingBox();
        return Math.round((box?.y ?? 0) + (box?.height ?? 0));
      })
      .toBe(844);

    const box = await sheet.boundingBox();
    if (!box) throw new Error('Missing sheet geometry');
    const drag = async (distance: number, steps: number) => {
      await page.mouse.move(box.x + 60, box.y + 20);
      await page.mouse.down();
      await page.mouse.move(box.x + 60, box.y + 20 + distance, { steps });
      await page.mouse.up();
    };
    await drag(20, 4);
    await expect(sheet).toBeVisible();
    await drag(box.height * 0.6, 8);
    await expect(sheet).toHaveCount(0);
  });

  test('el calendario cabe en una barra, cambia de semana deslizando y guarda lo secundario en una hoja', async ({
    page
  }) => {
    await registerAndGoto(page, '/calendar?view=month&date=2026-10-15', 'calendar-swipe');
    await expect(page.locator('app-calendar-mini-month')).toBeHidden();
    const header = await page.locator('.cal-top').boundingBox();
    expect(header?.height).toBeLessThanOrEqual(130);

    const swipe = (deltaX: number) =>
      page.locator('.cal-body').evaluate((element, distance) => {
        const target = element.querySelector('app-calendar-month') ?? element;
        const touch = (clientX: number) =>
          new Touch({ identifier: 1, target, clientX, clientY: 400 });
        target.dispatchEvent(
          new TouchEvent('touchstart', { bubbles: true, touches: [touch(200)] })
        );
        target.dispatchEvent(
          new TouchEvent('touchend', { bubbles: true, changedTouches: [touch(200 + distance)] })
        );
      }, deltaX);
    const title = page.locator('h1.calendar__title');
    await swipe(-120);
    await expect(title).toHaveText(/noviembre de 2026/i);
    await swipe(120);
    await expect(title).toHaveText(/octubre de 2026/i);

    await page.locator('[data-test="calendar-more"]').click();
    const options = page.getByRole('dialog', { name: 'Más opciones' });
    await options.getByRole('button', { name: /Objetivo/ }).click();
    await expect(page.getByRole('dialog', { name: 'Objetivos Nutricionales' })).toBeVisible();
  });

  test('planificar separa qué se cocina de quién come', async ({ page }) => {
    await registerAndGoto(page, '/calendar/planning', 'planning-parts');
    await expect(page.locator('[data-test="planning-goal-balanced"]')).toBeVisible();
    await expect(page.locator('[data-test="ai-participants"]')).toHaveCount(0);
    const next = page.locator('[data-test="planning-people"]');
    await expect(next).toBeInViewport();
    await next.click();
    await expect(page.locator('[data-test="ai-participants"]')).toBeVisible();
    await expect(page.locator('[data-test="planning-goal-balanced"]')).toHaveCount(0);
    await page.locator('[data-test="planning-people-back"]').click();
    await expect(page.locator('[data-test="planning-goal-balanced"]')).toBeVisible();
  });
});
