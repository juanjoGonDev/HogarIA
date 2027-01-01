import type { Locator, Page } from '@playwright/test';
import { expect } from '../fixtures';

/** Cuts the connection of a page that is already open, and returns how to bring it back. */
export async function cutConnection(page: Page, ready: Locator): Promise<() => Promise<void>> {
  const withWorker = await page.evaluate(
    async () =>
      'serviceWorker' in navigator &&
      (await fetch('/ngsw.json').then((answer) =>
        (answer.headers.get('content-type') ?? '').includes('json')
      ))
  );
  if (withWorker) {
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await expect
      .poll(() => page.evaluate(async () => (await caches.keys()).length), { timeout: 40_000 })
      .toBeGreaterThan(0);
    await page.reload();
    await expect(ready).toBeVisible();
    await page.context().setOffline(true);
    return () => page.context().setOffline(false);
  }
  // The development server does not install the worker: only the API goes missing.
  await page.route('**/api/**', (route) => route.abort('internetdisconnected'));
  return async () => {
    await page.unroute('**/api/**');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
  };
}
