import { test, expect } from './fixtures';
import { registerAndGoto } from './helpers/auth';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

test.describe('AI Config', () => {
  test.use({ serviceWorkers: 'block' });

  test.beforeEach(async ({ page }) => {
    await registerAndGoto(page, '/ai-config');
    await expect(page.locator('h1.ai-config__title')).toBeVisible();
  });

  test('should display AI config page', async ({ page }) => {
    await expect(page.locator('h1.ai-config__title')).toContainText('Configuración IA');
  });

  test('keeps the unconfigured state focused on one add action', async ({ page }) => {
    await expect(page.locator('.ai-config__info')).toHaveCount(0);
    await expect(page.locator('.function-provider-settings')).toHaveCount(0);
    await expect(page.locator('.ai-config__header app-button')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Agregar configuración/ })).toHaveCount(1);
  });

  test('should show empty state with the add button', async ({ page }) => {
    await expect(page.locator('.empty-state__title')).toContainText('Sin configuraciones');
    await expect(page.getByRole('button', { name: /Agregar configuración/ })).toHaveCount(1);
  });

  test('uses SVG decorations and clean text in the empty state', async ({ page }, testInfo) => {
    const copy = await page.locator('.ai-config__title, .empty-state').allTextContents();
    expect(copy.join(' ')).not.toMatch(/\p{Extended_Pictographic}/u);
    await expect(page.locator('.empty-state__icon app-icon svg')).toBeVisible();

    const screenshotDirectory = process.env.E2E_SCREENSHOT_DIR;
    if (screenshotDirectory) {
      const isMobile = testInfo.project.name === 'mobile-chrome';
      mkdirSync(screenshotDirectory, { recursive: true });
      await page.setViewportSize(
        isMobile ? { width: 393, height: 852 } : { width: 1440, height: 900 }
      );
      await page.screenshot({
        path: join(screenshotDirectory, `ai-config-empty-${isMobile ? 'mobile' : 'desktop'}.png`),
        animations: 'disabled'
      });
    }
  });

  test('does not confuse loading or request failure with an empty configuration list', async ({
    page
  }) => {
    let signalLoadedResponse!: () => void;
    let releaseLoadedResponse!: () => void;
    const loadedResponse = new Promise<void>((resolve) => {
      signalLoadedResponse = resolve;
    });
    const responseGate = new Promise<void>((resolve) => {
      releaseLoadedResponse = resolve;
    });

    await page.route('**/api/ai/configs', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      signalLoadedResponse();
      await responseGate;
      await route.fulfill({ response });
    });

    const reload = page.reload();
    await loadedResponse;
    await expect(page.locator('.ai-config__loading')).toBeVisible();
    await expect(page.locator('.empty-state')).toHaveCount(0);
    releaseLoadedResponse();
    await reload;
    await expect(page.locator('.empty-state__title')).toContainText('Sin configuraciones');

    await page.unroute('**/api/ai/configs');
    await page.route('**/api/ai/configs', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, message: 'Synthetic load failure' })
        });
        return;
      }
      await route.continue();
    });
    await page.reload();
    await expect(page.locator('.ai-config__load-error')).toHaveAttribute('role', 'alert');
    await expect(page.locator('.empty-state')).toHaveCount(0);
    await expect(page.locator('.toast--error')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Reintentar' })).toBeEnabled();

    await page.unroute('**/api/ai/configs');
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await expect(page.locator('.empty-state__title')).toContainText('Sin configuraciones');
  });

  test('AI form actions stay inside the modal and remain touchable across breakpoints', async ({
    page
  }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.reload();
    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await expect
      .poll(() =>
        page
          .locator('.modal')
          .evaluate((modal) =>
            modal.getAnimations().some((animation) => animation.playState === 'running')
          )
      )
      .toBe(false);

    for (const viewport of [
      { width: 320, height: 568 },
      { width: 393, height: 852 },
      { width: 480, height: 852 },
      { width: 481, height: 852 },
      { width: 600, height: 852 },
      { width: 601, height: 852 },
      { width: 767, height: 900 },
      { width: 768, height: 900 },
      { width: 769, height: 900 },
      { width: 844, height: 390 },
      { width: 1440, height: 900 }
    ]) {
      await page.setViewportSize(viewport);
      const modal = await page.locator('.modal--lg').boundingBox();
      expect(modal, `modal visible en ${viewport.width}×${viewport.height}`).not.toBeNull();
      expect(modal!.y, `modal dentro del viewport en ${viewport.height}px`).toBeGreaterThanOrEqual(
        0
      );
      expect(
        modal!.y + modal!.height,
        `modal dentro del viewport en ${viewport.height}px`
      ).toBeLessThanOrEqual(viewport.height);

      const documentBounds = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth
      }));
      expect(
        documentBounds.scrollWidth,
        `documento sin overflow en ${viewport.width}px`
      ).toBeLessThanOrEqual(documentBounds.viewportWidth);

      for (const button of await page.locator('.form-actions button').all()) {
        const box = await button.boundingBox();
        expect(box, `acción visible en ${viewport.width}×${viewport.height}`).not.toBeNull();
        expect(
          box!.x,
          `acción no sobresale a la izquierda en ${viewport.width}px`
        ).toBeGreaterThanOrEqual(modal!.x);
        expect(
          box!.x + box!.width,
          `acción no sobresale a la derecha en ${viewport.width}px`
        ).toBeLessThanOrEqual(modal!.x + modal!.width);
        if (viewport.width <= 600) {
          expect(
            box!.height,
            `objetivo táctil mínimo a ${viewport.width}px`
          ).toBeGreaterThanOrEqual(44);
        }
      }

      if (viewport.width <= 600) {
        const closeTarget = await page.locator('.modal__close').boundingBox();
        expect(closeTarget, `cerrar modal visible en ${viewport.width}px`).not.toBeNull();
        expect(
          closeTarget!.width,
          `ancho táctil del cierre en ${viewport.width}px`
        ).toBeGreaterThanOrEqual(44);
        expect(
          closeTarget!.height,
          `alto táctil del cierre en ${viewport.width}px`
        ).toBeGreaterThanOrEqual(44);
      }

      const screenshotDirectory = process.env.E2E_SCREENSHOT_DIR;
      const shouldCapture =
        (testInfo.project.name === 'mobile-chrome' && viewport.width === 393) ||
        (testInfo.project.name === 'chromium' && viewport.width === 1440);
      if (screenshotDirectory && shouldCapture) {
        mkdirSync(screenshotDirectory, { recursive: true });
        await page.screenshot({
          path: join(
            screenshotDirectory,
            `ai-config-form-${testInfo.project.name === 'mobile-chrome' ? 'mobile' : 'desktop'}.png`
          ),
          animations: 'disabled'
        });
      }

      if (testInfo.project.name === 'mobile-chrome' && viewport.width === 393) {
        const modalBody = page.locator('.modal__body');
        const scrollMetrics = await modalBody.evaluate((body) => ({
          clientHeight: body.clientHeight,
          scrollHeight: body.scrollHeight
        }));
        expect(scrollMetrics.scrollHeight).toBeGreaterThan(scrollMetrics.clientHeight);
        await modalBody.evaluate((body) => {
          body.scrollTop = body.scrollHeight;
        });
        await expect(page.getByRole('button', { name: 'Crear' })).toBeInViewport();

        if (screenshotDirectory) {
          await page.screenshot({
            path: join(screenshotDirectory, 'ai-config-form-actions-mobile.png'),
            animations: 'disabled'
          });
        }

        await modalBody.evaluate((body) => {
          body.scrollTop = 0;
        });
      }
    }
  });

  test('should open add config modal with its fields', async ({ page }) => {
    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();

    const modal = page.locator('.modal-overlay');
    await expect(modal).toBeVisible();
    await expect(modal.locator('.modal__title')).toContainText('Nueva Configuración');
    await expect(page.locator('input#maxTokens')).toHaveValue('4096');
    await expect(page.locator('input#name')).toBeVisible();
    await expect(page.locator('input#model')).toBeVisible();
    await expect(page.locator('input#baseUrl')).toBeVisible();
    await expect(page.locator('input#apiKey')).toBeVisible();
  });

  test('toggles the API key visibility accessibly without saving or testing the config', async ({
    page
  }) => {
    let saveRequests = 0;
    let testRequests = 0;
    await page.route('**/api/ai/configs', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      saveRequests += 1;
      await route.fulfill({ status: 500, json: { success: false } });
    });
    await page.route('**/api/ai/test-connection', async (route) => {
      testRequests += 1;
      await route.fulfill({ status: 500, json: { success: false } });
    });

    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    const apiKey = page.locator('input#apiKey');
    const syntheticKey = 'synthetic-ai-key-for-ui-test';
    await apiKey.fill(syntheticKey);
    await expect(apiKey).toHaveAttribute('type', 'password');

    const showButton = page.getByRole('button', { name: 'Mostrar contraseña' });
    await expect(showButton).toBeVisible();
    await showButton.focus();
    await page.keyboard.press('Enter');
    await expect(apiKey).toHaveAttribute('type', 'text');
    await expect(apiKey).toHaveValue(syntheticKey);

    const hideButton = page.getByRole('button', { name: 'Ocultar contraseña' });
    await expect(hideButton).toBeVisible();
    await hideButton.focus();
    await page.keyboard.press('Space');
    await expect(apiKey).toHaveAttribute('type', 'password');
    await expect(apiKey).toHaveValue(syntheticKey);
    await expect(page.getByRole('dialog', { name: 'Nueva Configuración' })).toBeVisible();
    await expect(page.locator('.test-result__title')).toHaveCount(0);
    expect(saveRequests).toBe(0);
    expect(testRequests).toBe(0);
  });

  test('moves, traps and restores keyboard focus for the configuration dialog', async ({
    page
  }) => {
    const addButton = page.getByRole('button', { name: /Agregar configuración/ }).first();
    await addButton.focus();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('dialog', { name: 'Nueva Configuración' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    const closeButton = dialog.locator('.modal__close');
    await expect(closeButton).toBeFocused();

    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Crear' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(closeButton).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('input#name')).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(addButton).toBeFocused();
  });

  test('keeps the form open and does not submit missing required fields', async ({ page }) => {
    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await page.locator('app-modal button[type="submit"]').click();

    await expect(page.locator('.modal-overlay')).toBeVisible();
    expect(
      await page.locator('input#name').evaluate((input: HTMLInputElement) => input.validity.valid)
    ).toBe(false);
    expect(
      await page.locator('input#model').evaluate((input: HTMLInputElement) => input.validity.valid)
    ).toBe(false);
    await expect(page.locator('.config-card')).toHaveCount(0);
  });

  test('should show provider options and temperature', async ({ page }) => {
    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();

    const provider = page.locator('select[name="provider"]');
    await expect(provider).toBeVisible();
    await expect(provider.locator('option')).toContainText(['OpenAI', 'Custom (OpenAI-like)']);

    await expect(page.locator('.form-label', { hasText: 'Temperatura' })).toBeVisible();
    await expect(page.locator('input#maxTokens')).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Proveedor' })).toBeVisible();
    await expect(page.getByRole('slider', { name: /Temperatura/ })).toBeVisible();
  });

  test('should create a new config', async ({ page }) => {
    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();

    await page.fill('input#name', 'Mi Proveedor');
    await page.fill('input#model', 'gpt-4o-mini');
    await page.fill('input#baseUrl', 'https://api.openai.com/v1');
    await page.fill('input#apiKey', 'sk-test-key');
    await page.locator('app-modal button[type="submit"]').click();

    // El modal se cierra y la configuracion aparece en el listado
    await expect(page.locator('.modal-overlay')).toHaveCount(0);
    await expect(page.locator('.config-card__name')).toContainText('Mi Proveedor');
    await expect(page.locator('.config-detail__label', { hasText: 'Temperatura' })).toBeVisible();
    const actionText = await page.locator('.config-card__actions').allTextContents();
    expect(actionText.join(' ')).not.toMatch(/\p{Extended_Pictographic}/u);
    await expect(page.locator('.config-card__actions app-icon svg')).toHaveCount(4);

    await page.setViewportSize({ width: 320, height: 568 });
    for (const action of await page.locator('.config-card__actions button').all()) {
      await action.scrollIntoViewIfNeeded();
      const bounds = await action.boundingBox();
      expect(bounds, 'cada acción de la tarjeta debe ser visible').not.toBeNull();
      expect(bounds!.width, 'ancho táctil mínimo de 44px').toBeGreaterThanOrEqual(44);
      expect(bounds!.height, 'alto táctil mínimo de 44px').toBeGreaterThanOrEqual(44);
    }
  });

  test('keeps the newest configuration after an older overlapping reload completes last', async ({
    page
  }) => {
    await expect(page.locator('.empty-state__title')).toContainText('Sin configuraciones');

    let signalStaleRead!: () => void;
    let releaseStaleRead!: () => void;
    let signalStaleReadFinished!: () => void;
    const staleReadStarted = new Promise<void>((resolve) => {
      signalStaleRead = resolve;
    });
    const staleReadGate = new Promise<void>((resolve) => {
      releaseStaleRead = resolve;
    });
    const staleReadFinished = new Promise<void>((resolve) => {
      signalStaleReadFinished = resolve;
    });
    let configReads = 0;

    await page.route('**/api/ai/configs', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      configReads += 1;
      const response = await route.fetch();
      if (configReads === 1) {
        const staleSnapshot = await response.text();
        signalStaleRead();
        await staleReadGate;
        await route.fulfill({
          status: response.status(),
          contentType: 'application/json',
          body: staleSnapshot
        });
        signalStaleReadFinished();
        return;
      }
      await route.fulfill({ response });
    });

    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await page.fill('input#name', 'Synthetic provider before edit');
    await page.fill('input#model', 'gpt-test');
    await page.fill('input#baseUrl', 'http://localhost:8000/v1');
    await page.fill('input#apiKey', 'sk-synthetic-only');
    await page.locator('app-modal button[type="submit"]').click();
    await staleReadStarted;

    const card = page.locator('.config-card').filter({
      hasText: 'Synthetic provider before edit'
    });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: /Editar/ }).click();
    await page.fill('input#name', 'Synthetic provider after edit');

    const newestReload = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname.endsWith('/api/ai/configs')
    );
    await page.locator('app-modal button[type="submit"]').click();
    await newestReload;
    await expect(page.locator('.config-card__name')).toContainText('Synthetic provider after edit');

    releaseStaleRead();
    await staleReadFinished;
    await expect(page.locator('.config-card__name')).toContainText('Synthetic provider after edit');
    expect(configReads).toBe(2);
  });

  test('does not restore a configuration deleted while an older reload is pending', async ({
    page
  }) => {
    await expect(page.locator('.empty-state__title')).toContainText('Sin configuraciones');
    const name = 'Synthetic provider deleted during reload';

    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await page.fill('input#name', name);
    await page.fill('input#model', 'gpt-test');
    await page.fill('input#baseUrl', 'http://localhost:8000/v1');
    await page.fill('input#apiKey', 'sk-synthetic-only');
    const createReload = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname.endsWith('/api/ai/configs')
    );
    await page.locator('app-modal button[type="submit"]').click();
    await createReload;

    const card = page.locator('.config-card').filter({ hasText: name });
    await expect(card).toBeVisible();

    await page.route('**/api/ai/test-connection', async (route) => {
      await route.fulfill({
        json: {
          success: true,
          data: { success: true, model: 'gpt-test', latency: 12, message: 'Synthetic success' }
        }
      });
    });

    let signalStaleRead!: () => void;
    let releaseStaleRead!: () => void;
    let signalStaleReadFinished!: () => void;
    const staleReadStarted = new Promise<void>((resolve) => {
      signalStaleRead = resolve;
    });
    const staleReadGate = new Promise<void>((resolve) => {
      releaseStaleRead = resolve;
    });
    const staleReadFinished = new Promise<void>((resolve) => {
      signalStaleReadFinished = resolve;
    });

    await page.route('**/api/ai/configs', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const staleSnapshot = await response.text();
      signalStaleRead();
      await staleReadGate;
      await route.fulfill({
        status: response.status(),
        contentType: 'application/json',
        body: staleSnapshot
      });
      signalStaleReadFinished();
    });

    await card.getByRole('button', { name: /Probar/ }).click();
    await expect(page.locator('.test-result__title')).toContainText('Conexión exitosa');
    await staleReadStarted;
    await page
      .getByRole('dialog', { name: 'Resultado del Test' })
      .getByRole('button', { name: 'Cerrar' })
      .click();

    await card.getByRole('button', { name: /Eliminar/ }).click();
    const confirmation = page.locator('app-confirm-dialog .modal-overlay');
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole('button', { name: 'Eliminar' }).click();
    await expect(card).toHaveCount(0);

    releaseStaleRead();
    await staleReadFinished;
    await expect(page.locator('.config-card')).toHaveCount(0);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('keeps the last load error visible after deleting a cached config', async ({ page }) => {
    await expect(page.locator('.empty-state__title')).toContainText('Sin configuraciones');
    const name = 'Synthetic provider with a stale load warning';

    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await page.fill('input#name', name);
    await page.fill('input#model', 'gpt-test');
    await page.fill('input#baseUrl', 'http://localhost:8000/v1');
    await page.fill('input#apiKey', 'sk-synthetic-only');
    const createReload = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname.endsWith('/api/ai/configs')
    );
    await page.locator('app-modal button[type="submit"]').click();
    await createReload;

    const card = page.locator('.config-card').filter({ hasText: name });
    await expect(card).toBeVisible();
    await page.route('**/api/ai/test-connection', async (route) => {
      await route.fulfill({
        json: {
          success: true,
          data: { success: true, model: 'gpt-test', latency: 12, message: 'Synthetic success' }
        }
      });
    });
    await page.route('**/api/ai/configs', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Synthetic load failure' })
      });
    });

    await card.getByRole('button', { name: /Probar/ }).click();
    await expect(page.locator('.test-result__title')).toContainText('Conexión exitosa');
    await expect(page.locator('.ai-config__load-error')).toBeVisible();
    await page
      .getByRole('dialog', { name: 'Resultado del Test' })
      .getByRole('button', { name: 'Cerrar' })
      .click();

    await card.getByRole('button', { name: /Eliminar/ }).click();
    const confirmation = page.locator('app-confirm-dialog .modal-overlay');
    await confirmation.getByRole('button', { name: 'Eliminar' }).click();

    await expect(card).toHaveCount(0);
    await expect(page.locator('.ai-config__load-error')).toBeVisible();
  });

  test('does not reveal or resend the saved API key when editing other fields', async ({
    page
  }, testInfo) => {
    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await page.fill('input#name', 'Editable provider');
    await page.fill('input#model', 'gpt-test');
    await page.fill('input#baseUrl', 'http://localhost:8000/v1');
    await page.fill('input#apiKey', 'sk-synthetic-only');
    await page.locator('app-modal button[type="submit"]').click();

    const card = page.locator('.config-card').filter({ hasText: 'Editable provider' });
    await card.getByRole('button', { name: /Editar/ }).click();
    const apiKey = page.locator('input#apiKey');
    await expect(apiKey).toHaveValue('');
    await expect(apiKey).not.toHaveAttribute('required');
    await expect(page.getByText(/Déjala vacía para conservar la clave guardada/)).toBeVisible();
    const saveToastClose = page.locator('.toast--success .toast__close');
    if (await saveToastClose.count()) await saveToastClose.click();
    const apiKeyBounds = await apiKey.boundingBox();
    const urlBounds = await page.locator('input#baseUrl').boundingBox();
    expect(apiKeyBounds).not.toBeNull();
    expect(urlBounds).not.toBeNull();
    expect(Math.abs(apiKeyBounds!.height - urlBounds!.height)).toBeLessThanOrEqual(1);
    const screenshotDirectory = process.env.E2E_SCREENSHOT_DIR;
    if (screenshotDirectory) {
      mkdirSync(screenshotDirectory, { recursive: true });
      if (testInfo.project.name === 'mobile-chrome') await apiKey.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: join(
          screenshotDirectory,
          `ai-config-edit-api-key-${testInfo.project.name === 'mobile-chrome' ? 'mobile' : 'desktop'}.png`
        ),
        animations: 'disabled'
      });
    }

    const update = page.waitForRequest(
      (request) =>
        request.method() === 'PATCH' && new URL(request.url()).pathname.includes('/api/ai/configs/')
    );
    await page.fill('input#name', 'Renamed provider');
    await page.locator('app-modal button[type="submit"]').click();
    const request = await update;
    expect(request.postDataJSON()).not.toHaveProperty('apiKey');
    await expect(page.locator('.config-card__name')).toContainText('Renamed provider');

    const renamedCard = page.locator('.config-card').filter({ hasText: 'Renamed provider' });
    await renamedCard.getByRole('button', { name: /Editar/ }).click();
    await apiKey.fill('sk-rotated-synthetic');
    const replacementRequest = page.waitForRequest(
      (candidate) =>
        candidate.method() === 'PATCH' &&
        new URL(candidate.url()).pathname.includes('/api/ai/configs/')
    );
    const replacementResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' &&
        new URL(response.url()).pathname.includes('/api/ai/configs/')
    );
    await page.locator('app-modal button[type="submit"]').click();
    const sentReplacement = await replacementRequest;
    expect(sentReplacement.postDataJSON().apiKey).toBe('sk-rotated-synthetic');
    const response = await replacementResponse;
    expect(response.ok()).toBe(true);
    const responseBody = await response.json();
    expect(JSON.stringify(responseBody)).not.toContain('sk-rotated-synthetic');

    const blankReplacement = page.waitForRequest(
      (candidate) =>
        candidate.method() === 'PATCH' &&
        new URL(candidate.url()).pathname.includes('/api/ai/configs/')
    );
    const blankReplacementResponse = page.waitForResponse(
      (candidate) =>
        candidate.request().method() === 'PATCH' &&
        new URL(candidate.url()).pathname.includes('/api/ai/configs/')
    );
    await renamedCard.getByRole('button', { name: /Editar/ }).click();
    await apiKey.fill('   ');
    await page.locator('app-modal button[type="submit"]').click();
    const blankReplacementRequest = await blankReplacement;
    expect(blankReplacementRequest.postDataJSON()).not.toHaveProperty('apiKey');
    expect((await blankReplacementResponse).ok()).toBe(true);
  });

  test('shows Zod/Joi validation rules in test and save error toasts', async ({ page }) => {
    await page.route('**/api/ai/test-connection', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      await route.fulfill({
        status: 400,
        json: {
          error: 'Bad Request',
          details: [
            {
              path: ['timeout'],
              type: 'number.max',
              limit: 2147483647,
              message: '"timeout" must be less than or equal to 2147483647'
            }
          ]
        }
      });
    });
    await page.route('**/api/ai/configs', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      await route.fulfill({
        status: 400,
        json: {
          success: false,
          error: 'Validation Error',
          message: 'timeout: debe ser como máximo 2.147.483.647',
          issues: [{ field: 'timeout', message: 'debe ser como máximo 2.147.483.647' }]
        }
      });
    });

    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await page.fill('input#name', 'Validation provider');
    await page.fill('input#model', 'gpt-test');
    await page.fill('input#baseUrl', 'http://localhost:8000/v1');
    await page.fill('input#apiKey', 'sk-synthetic-only');
    await page.fill('input#timeout', '2147483648');

    await page.locator('[data-test="probar-formulario"]').click();
    await expect(
      page
        .locator('.toast--error')
        .filter({ hasText: 'timeout: debe ser como máximo 2.147.483.647' })
    ).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Resultado del Test' })).toHaveCount(0);

    await page.locator('app-modal button[type="submit"]').click();
    await expect(
      page
        .locator('.toast--error')
        .filter({ hasText: 'timeout: debe ser como máximo 2.147.483.647' })
    ).toHaveCount(2);
    await expect(
      page.locator('.toast--error').filter({ hasText: 'No se pudo guardar la configuración' })
    ).toHaveCount(0);
    await expect(page.locator('input#timeout')).toHaveValue('2147483648');
    await expect(page.locator('input#apiKey')).toHaveValue('sk-synthetic-only');
  });

  test('keeps the form open and reports an error when a configuration cannot be saved', async ({
    page
  }) => {
    await page.route('**/api/ai/configs', async (route) => {
      if (route.request().method() === 'POST') {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, message: 'Synthetic QA failure' })
        });
        return;
      }
      await route.continue();
    });

    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await page.fill('input#name', 'No se guardará');
    await page.fill('input#model', 'gpt-test');
    await page.fill('input#baseUrl', 'http://localhost:8000/v1');
    await page.fill('input#apiKey', 'sk-synthetic-only');
    await page.locator('app-modal button[type="submit"]').click();

    await expect(page.locator('.modal-overlay')).toBeVisible();
    await expect(
      page.locator('.toast--error').filter({ hasText: 'No se pudo guardar la configuración' })
    ).toHaveCount(1);
    await expect(
      page.locator('.toast--error').filter({ hasText: 'Error del servidor' })
    ).toHaveCount(0);
    await expect(page.locator('.toast--success')).toHaveCount(0);
  });

  test('does not claim success when activating or deleting a saved configuration fails', async ({
    page
  }) => {
    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await page.fill('input#name', 'Proveedor sintético');
    await page.fill('input#model', 'gpt-test');
    await page.fill('input#baseUrl', 'http://localhost:8000/v1');
    await page.fill('input#apiKey', 'sk-synthetic-only');
    await page.locator('app-modal button[type="submit"]').click();
    const card = page.locator('.config-card').filter({ hasText: 'Proveedor sintético' });
    await expect(card).toBeVisible();

    await page.route('**/api/ai/configs/**', async (route) => {
      if (route.request().method() === 'PATCH' || route.request().method() === 'DELETE') {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, message: 'Synthetic QA failure' })
        });
        return;
      }
      await route.continue();
    });

    await card.getByRole('button', { name: /Desactivar/ }).click();
    const deactivateConfirmation = page.locator('app-confirm-dialog .modal-overlay');
    await expect(deactivateConfirmation).toBeVisible();
    await expect(deactivateConfirmation).toContainText('Proveedor sintético');
    await deactivateConfirmation.getByRole('button', { name: 'Desactivar' }).click();
    await expect(card.locator('app-badge').first()).toContainText('Activo');
    await expect(
      page.locator('.toast--error').filter({ hasText: 'No se pudo actualizar la configuración' })
    ).toHaveCount(1);
    await expect(
      page.locator('.toast--error').filter({ hasText: 'Error del servidor' })
    ).toHaveCount(0);
    await expect(page.locator('.toast--success').filter({ hasText: /Actualizado/ })).toHaveCount(0);

    await card.getByRole('button', { name: /Eliminar/ }).click();
    await page.locator('.modal-overlay').getByRole('button', { name: 'Eliminar' }).click();
    await expect(card).toBeVisible();
    await expect(
      page.locator('.toast--error').filter({ hasText: 'No se pudo eliminar la configuración' })
    ).toHaveCount(1);
    await expect(
      page.locator('.toast--error').filter({ hasText: 'Error del servidor' })
    ).toHaveCount(0);
    await expect(page.locator('.toast--success').filter({ hasText: 'Eliminada' })).toHaveCount(0);
  });

  test('canceling the delete confirmation keeps the configuration and sends no delete request', async ({
    page
  }) => {
    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await page.fill('input#name', 'Proveedor cancelado');
    await page.fill('input#model', 'gpt-test');
    await page.fill('input#baseUrl', 'http://localhost:8000/v1');
    await page.fill('input#apiKey', 'sk-synthetic-only');
    await page.locator('app-modal button[type="submit"]').click();

    const card = page.locator('.config-card').filter({ hasText: 'Proveedor cancelado' });
    const deleteButton = card.getByRole('button', { name: /Eliminar/ });
    let deleteRequests = 0;
    await page.route('**/api/ai/configs/**', async (route) => {
      if (route.request().method() === 'DELETE') {
        deleteRequests += 1;
      }
      await route.continue();
    });

    await deleteButton.click();
    const confirmation = page.locator('app-confirm-dialog .modal-overlay');
    await expect(confirmation).toBeVisible();
    await expect(confirmation.getByRole('button', { name: 'Cancelar' })).toBeVisible();
    await confirmation.getByRole('button', { name: 'Cancelar' }).click();

    await expect(confirmation).toHaveCount(0);
    await expect(card).toBeVisible();
    await expect(deleteButton).toBeFocused();
    expect(deleteRequests).toBe(0);
  });

  test('refreshes the saved test badge after success and failure', async ({ page }) => {
    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await page.fill('input#name', 'Proveedor estado');
    await page.fill('input#model', 'gpt-test');
    await page.fill('input#baseUrl', 'http://localhost:8000/v1');
    await page.fill('input#apiKey', 'sk-synthetic-only');
    await page.locator('app-modal button[type="submit"]').click();
    const card = page.locator('.config-card').filter({ hasText: 'Proveedor estado' });
    await expect(card).toBeVisible();

    let nextStatus: 'success' | 'failed' = 'success';
    await page.route('**/api/ai/test-connection', async (route) => {
      const success = nextStatus === 'success';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success,
          data: success
            ? { success: true, model: 'gpt-test', latency: 12, message: 'Synthetic success' }
            : { success: false, model: 'gpt-test', latency: 18, error: 'Synthetic failure' }
        })
      });
    });
    await page.route('**/api/ai/configs', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const body = await response.json();
      for (const config of body.data ?? []) config.testStatus = nextStatus;
      await route.fulfill({ response, json: body });
    });

    const testButton = card.getByRole('button', { name: /Probar/ });
    await testButton.click();
    await expect(page.locator('.test-result__title')).toContainText('Conexión exitosa');
    await expect(card.locator('.config-card__status app-badge').last()).toContainText('OK');

    nextStatus = 'failed';
    await page.keyboard.press('Escape');
    await testButton.click();
    await expect(page.locator('.test-result__title')).toContainText('Error de conexión');
    await expect(card.locator('.config-card__status app-badge').last()).toContainText('Error');
  });

  test('one saved AI test survives closing the page and resumes after reopening', async ({
    page,
    context
  }, testInfo) => {
    let providerCalls = 0;
    let pollingCalls = 0;
    let completesAt = 0;
    const provider = createServer(async (request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      for await (const _chunk of request) {
        // Consume the synthetic request without retaining its test-only credential or prompt.
      }

      if (request.method === 'POST' && url.pathname === '/v1/responses') {
        providerCalls += 1;
        completesAt = Date.now() + 8000;
        response
          .writeHead(202, { 'content-type': 'application/json' })
          .end(
            JSON.stringify({ id: 'resp_synthetic_connection_test', status: 'queued', output: [] })
          );
        return;
      }

      if (
        request.method === 'GET' &&
        url.pathname === '/v1/responses/resp_synthetic_connection_test'
      ) {
        pollingCalls += 1;
        const completed = Date.now() >= completesAt;
        response.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify(
            completed
              ? {
                  id: 'resp_synthetic_connection_test',
                  status: 'completed',
                  output: [
                    {
                      type: 'message',
                      content: [
                        {
                          type: 'output_text',
                          text: '{"status":"ok","message":"synthetic success"}'
                        }
                      ]
                    }
                  ]
                }
              : { id: 'resp_synthetic_connection_test', status: 'queued', output: [] }
          )
        );
        return;
      }

      response.writeHead(404, { 'content-type': 'application/json' }).end('{}');
    });
    await new Promise<void>((resolve, reject) => {
      provider.once('error', reject);
      provider.listen(0, '127.0.0.1', resolve);
    });
    const address = provider.address();
    if (!address || typeof address === 'string') {
      throw new Error('Synthetic provider did not bind to a TCP port');
    }

    try {
      const name = 'Background test synthetic';
      await page
        .getByRole('button', { name: /Agregar configuración/ })
        .first()
        .click();
      await page.fill('input#name', name);
      await page.fill('input#model', 'gpt-test');
      await page.fill('input#baseUrl', `http://127.0.0.1:${address.port}/v1`);
      await page.fill('input#apiKey', 'synthetic-only-provider-key');
      await page.locator('app-modal button[type="submit"]').click();

      const card = page.locator('.config-card').filter({ hasText: name });
      await expect(card).toBeVisible();
      const accepted = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          new URL(response.url()).pathname.endsWith('/api/ai/test-connection')
      );
      await card.getByRole('button', { name: /Probar/ }).click();
      expect((await accepted).status()).toBe(202);
      await expect(card.getByRole('button', { name: /Comprobando/ })).toBeDisabled();
      await expect(card.locator('.config-card__status app-badge').last()).toContainText('Probando');

      // Close the tab after the API has accepted the run. A newly opened page must recover it
      // from the server; it must not POST a second provider probe.
      await page.close();
      const reopened = await context.newPage();
      await reopened.goto('/ai-config');
      const reopenedCard = reopened.locator('.config-card').filter({ hasText: name });
      const runningButton = reopenedCard.getByRole('button', { name: /Comprobando/ });
      await expect(runningButton).toBeDisabled();
      await expect(reopenedCard.locator('.config-card__status app-badge').last()).toContainText(
        'Probando'
      );

      const screenshotDirectory = process.env.E2E_SCREENSHOT_DIR;
      if (screenshotDirectory) {
        const isMobile = testInfo.project.name === 'mobile-chrome';
        mkdirSync(screenshotDirectory, { recursive: true });
        await reopened.setViewportSize(
          isMobile ? { width: 393, height: 852 } : { width: 1440, height: 900 }
        );
        await reopened.screenshot({
          path: join(screenshotDirectory, `ai-test-running-${isMobile ? 'mobile' : 'desktop'}.png`),
          animations: 'disabled'
        });
      }

      if (testInfo.project.name === 'mobile-chrome') {
        for (const viewport of [
          { width: 320, height: 568 },
          { width: 852, height: 393 }
        ]) {
          await reopened.setViewportSize(viewport);
          const documentWidth = await reopened.evaluate(() => document.documentElement.scrollWidth);
          expect(documentWidth).toBeLessThanOrEqual(viewport.width + 1);
          await expect(runningButton).toBeVisible();
        }
      }

      await expect(reopenedCard.locator('.config-card__status app-badge').last()).toContainText(
        'OK',
        { timeout: 15000 }
      );
      expect(providerCalls).toBe(1);
      expect(pollingCalls).toBeGreaterThan(0);
      await reopened.close();
    } finally {
      await new Promise<void>((resolve, reject) => {
        provider.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  test('probar desde el formulario: el boton se bloquea en «Comprobando…» y el resultado llega al terminar', async ({
    page
  }) => {
    // El proveedor tarda: sin esto, la peticion falla en milisegundos (localhost:9) y no da
    // tiempo a ver el estado «comprobando». El retraso es la mitad de la prueba.
    let respondido = false;
    await page.route('**/api/ai/test-connection', async (route) => {
      await new Promise((resolver) => setTimeout(resolver, 700));
      respondido = true;
      await route.fulfill({
        json: {
          success: true,
          data: { success: true, model: 'gpt-5', latency: 12, message: 'conexión establecida' }
        }
      });
    });

    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await page.fill('input#name', 'Mi webapi');
    await page.fill('input#model', 'gpt-5');
    await page.fill('input#baseUrl', 'http://localhost:8000');
    await page.fill('input#apiKey', 'sk-test');

    const boton = page.locator('[data-test="probar-formulario"] button');
    await boton.click();

    // Mientras el proveedor no ha contestado: bloqueado, «Comprobando…», y NINGUN aviso de
    // exito por adelantado (el pecado original: el toast salia sin haber llamado a nadie).
    await expect(boton).toBeDisabled();
    await expect(boton).toContainText('Comprobando');
    await page.waitForTimeout(300);
    expect(respondido).toBe(false);
    await expect(page.locator('.toast--success')).toHaveCount(0);

    // Y cuando llega, el resultado —sea el que sea— es lo unico que se ensena.
    await expect(page.locator('.test-result__title')).toContainText('Conexión exitosa', {
      timeout: 10000
    });
    await expect(page.locator('.test-result__detail').first()).toContainText('gpt-5');
    expect(respondido, 'el mock del proveedor debe haber respondido antes de mostrar éxito').toBe(
      true
    );
    await expect(page.locator('.modal-overlay').last().locator('.modal')).toHaveAttribute(
      'aria-label',
      'Resultado del Test'
    );
    await expect(page.locator('.modal-overlay').last().locator('.modal__title')).toHaveText(
      'Resultado del Test'
    );
    await expect(page.locator('.test-result__icon app-icon svg')).toBeVisible();

    const openDialogs = page.locator('.modal-overlay [role="dialog"]');
    const formDialog = openDialogs.nth(0);
    const resultDialog = openDialogs.nth(1);
    await expect(formDialog).toBeVisible();
    await expect(resultDialog).toBeVisible();
    await expect(formDialog).not.toHaveAttribute('aria-modal', 'true');
    await expect(formDialog).toHaveAttribute('aria-hidden', 'true');
    await expect(formDialog).toHaveAttribute('inert', '');
    await expect(resultDialog).toHaveAttribute('aria-modal', 'true');
    await expect(resultDialog).not.toHaveAttribute('aria-hidden', 'true');
    await expect(resultDialog).not.toHaveAttribute('inert', '');
    await expect(page.locator('[role="dialog"][aria-modal="true"]')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(openDialogs).toHaveCount(1);
    await expect(formDialog).toBeVisible();
    await expect(formDialog).toHaveAttribute('aria-modal', 'true');
    await expect(formDialog).not.toHaveAttribute('aria-hidden', 'true');
    await expect(formDialog).not.toHaveAttribute('inert', '');
    await expect(page.locator('input#name')).toHaveValue('Mi webapi');
    await expect(formDialog.locator('.modal__close')).toBeFocused();
  });

  test('probar desde el formulario muestra un resultado de error sin afirmar éxito', async ({
    page
  }) => {
    let testRequests = 0;
    await page.route('**/api/ai/test-connection', async (route) => {
      testRequests += 1;
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Synthetic provider unavailable' })
      });
    });

    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await page.fill('input#name', 'Proveedor sintético');
    await page.fill('input#model', 'gpt-test');
    await page.fill('input#baseUrl', 'http://localhost:8000/v1');
    await page.fill('input#apiKey', 'sk-synthetic-only');
    const testButton = page.locator('[data-test="probar-formulario"] button');
    await testButton.click();

    await expect(page.locator('.test-result__title')).toContainText('Error de conexión');
    expect(testRequests).toBe(1);
    await expect(page.locator('.toast--success')).toHaveCount(0);
    await expect(page.locator('.toast--error')).toHaveCount(0);

    const resultDialog = page.getByRole('dialog', { name: 'Resultado del Test' });
    await resultDialog.getByRole('button', { name: 'Cerrar' }).click();
    await expect(resultDialog).toHaveCount(0);
    await expect(page.locator('input#name')).toBeVisible();
  });

  test('a saved connection timeout shows an error result and clears loading', async ({ page }) => {
    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await page.fill('input#name', 'Timeout guardado');
    await page.fill('input#model', 'gpt-test');
    await page.fill('input#baseUrl', 'http://localhost:8000/v1');
    await page.fill('input#apiKey', 'sk-timeout-secret');
    await page.locator('app-modal button[type="submit"]').click();

    const card = page.locator('.config-card').filter({ hasText: 'Timeout guardado' });
    await expect(card).toBeVisible();
    let requestCount = 0;
    let requestBody: Record<string, unknown> | undefined;
    await page.route('**/api/ai/test-connection', async (route) => {
      requestCount += 1;
      requestBody = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 504,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Synthetic gateway timeout' })
      });
    });

    const testButton = card.getByRole('button', { name: /Probar/ });
    await testButton.click();
    await expect(page.locator('.test-result__title')).toContainText('Error de conexión');
    await expect(testButton).toBeEnabled();
    expect(requestCount).toBe(1);
    expect(requestBody).toEqual({ configId: expect.any(String) });
    expect(JSON.stringify(requestBody)).not.toContain('sk-timeout-secret');
    await expect(page.locator('.toast--success')).toHaveCount(0);
    await expect(page.locator('.toast--error')).toHaveCount(0);

    const resultDialog = page.getByRole('dialog', { name: 'Resultado del Test' });
    await expect(resultDialog).toBeVisible();
    await expect(resultDialog).not.toContainText('sk-timeout-secret');
    await resultDialog.getByRole('button', { name: 'Cerrar' }).click();
    await expect(resultDialog).toHaveCount(0);
    await expect(card).toBeVisible();
  });

  test('an unsaved connection timeout shows an error result and keeps the form usable', async ({
    page
  }) => {
    let requestCount = 0;
    let requestBody: Record<string, unknown> | undefined;
    await page.route('**/api/ai/test-connection', async (route) => {
      requestCount += 1;
      requestBody = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 504,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Synthetic gateway timeout' })
      });
    });

    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await page.fill('input#name', 'Timeout sin guardar');
    await page.fill('input#model', 'gpt-test');
    await page.fill('input#baseUrl', 'http://localhost:8000/v1');
    await page.fill('input#apiKey', 'sk-timeout-secret');
    const testButton = page.locator('[data-test="probar-formulario"] button');
    await testButton.click();

    await expect(page.locator('.test-result__title')).toContainText('Error de conexión');
    await expect(testButton).toBeEnabled();
    expect(requestCount).toBe(1);
    expect(requestBody).toMatchObject({
      baseUrl: 'http://localhost:8000/v1',
      apiKey: 'sk-timeout-secret',
      model: 'gpt-test'
    });
    await expect(page.locator('.toast--success')).toHaveCount(0);
    await expect(page.locator('.toast--error')).toHaveCount(0);

    const resultDialog = page.getByRole('dialog', { name: 'Resultado del Test' });
    await expect(resultDialog).toBeVisible();
    await expect(resultDialog).not.toContainText('sk-timeout-secret');
    await resultDialog.getByRole('button', { name: 'Cerrar' }).click();
    await expect(resultDialog).toHaveCount(0);
    await expect(page.locator('input#name')).toHaveValue('Timeout sin guardar');
    await expect(page.locator('input#apiKey')).toHaveValue('sk-timeout-secret');
  });

  test('permite varios proveedores activos y reasigna funciones al desactivar uno en uso', async ({
    page
  }) => {
    const crear = async (nombre: string): Promise<string> => {
      await page
        .getByRole('button', { name: /Agregar configuración/ })
        .first()
        .click();
      await page.fill('input#name', nombre);
      await page.fill('input#model', 'gpt-5');
      await page.fill('input#baseUrl', 'http://localhost:8000/v1');
      await page.fill('input#apiKey', 'sk-test');
      const created = page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/ai/configs') && response.request().method() === 'POST'
      );
      await page.locator('app-modal button[type=\"submit\"]').click();
      const response = await created;
      expect(response.status()).toBe(201);
      const payload = (await response.json()) as { data: { id: string } };
      await expect(page.locator('.modal-overlay')).toHaveCount(0);
      return payload.data.id;
    };

    await crear('La vieja');
    await page.locator('[data-test="ai-tab-functions"]').click();
    await expect(page.locator('[data-test=\"ai-function-provider-assistant\"]')).toHaveCount(0);
    await expect(
      page.locator('.function-provider-row').filter({ hasText: 'Asistente' })
    ).toContainText('La vieja');
    const newProviderId = await crear('La nueva');
    await page.locator('[data-test="ai-tab-providers"]').click();

    const tarjetaDe = (nombre: string) => page.locator('.config-card').filter({ hasText: nombre });
    await expect(tarjetaDe('La vieja').locator('app-badge').first()).toContainText('Activo');
    await expect(tarjetaDe('La nueva').locator('app-badge').first()).toContainText('Activo');

    await page.locator('[data-test="ai-tab-functions"]').click();
    const assistantProvider = page.locator('[data-test=\"ai-function-provider-assistant\"]');
    await expect(assistantProvider).toHaveCount(1);
    const assignmentSaved = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/ai/function-providers/assistant') &&
        response.request().method() === 'PUT'
    );
    await assistantProvider.selectOption({ label: 'La nueva' });
    const assignmentResponse = await assignmentSaved;
    expect(assignmentResponse.status()).toBe(200);
    expect((await assignmentResponse.json()).data.configId).toBe(newProviderId);

    await page.locator('[data-test="ai-tab-providers"]').click();
    await tarjetaDe('La nueva')
      .getByRole('button', { name: /Desactivar/ })
      .click();
    const confirmation = page.locator('app-confirm-dialog [role=\"dialog\"]');
    await expect(confirmation).toContainText('Asistente');
    await expect(confirmation).toContainText('proveedor activo más antiguo');
    await confirmation.getByRole('button', { name: 'Desactivar' }).click();
    await expect(tarjetaDe('La vieja').locator('app-badge').first()).toContainText('Activo');
    await expect(tarjetaDe('La nueva').locator('app-badge').first()).toContainText('Inactivo');
    await page.locator('[data-test="ai-tab-functions"]').click();
    await expect(assistantProvider).toHaveCount(0);
    await expect(
      page.locator('.function-provider-row').filter({ hasText: 'Asistente' })
    ).toContainText('La vieja');
  });

  test('should close modal on cancel', async ({ page }) => {
    await page
      .getByRole('button', { name: /Agregar configuración/ })
      .first()
      .click();
    await expect(page.locator('.modal__title')).toContainText('Nueva Configuración');

    await page.getByRole('button', { name: 'Cancelar' }).click();
    await expect(page.locator('.modal-overlay')).toHaveCount(0);
  });
});
