import { mkdirSync } from 'node:fs';
import { expect, test } from './fixtures';
import { registerAndGoto } from './helpers/auth';

test('the new version notice clears the fixed bar and the sidebar', async ({ page }, testInfo) => {
  await registerAndGoto(page, '/pantry', 'update-notice');
  const showNotice = () =>
    page.evaluate(() => {
      const debug = (window as unknown as { ng: any }).ng;
      const host = document.querySelector('app-update-notice')!;
      const component = debug.getComponent(host);
      component.updateService.updateAvailable.set(true);
      debug.applyChanges(component);
    });
  const mobile = testInfo.project.name !== 'chromium';
  const sizes = mobile
    ? [page.viewportSize()!, { width: 320, height: 740 }]
    : [page.viewportSize()!, { width: 1024, height: 768 }];
  await expect(page.locator('.main app-page-container')).toBeAttached();
  await showNotice();
  for (const size of sizes) {
    await page.setViewportSize(size);
    const notice = (await page.locator('[data-test="app-update-notice"]').boundingBox())!;
    const chrome = (await page
      .locator(size.width < 1024 ? 'header.header' : '.sidebar')
      .boundingBox())!;
    const content = (await page.locator('.main app-page-container').boundingBox())!;
    if (size.width < 1024) {
      expect(Math.abs(notice.y - chrome.height)).toBeLessThanOrEqual(1);
    } else {
      expect(notice.x).toBeGreaterThanOrEqual(chrome.width - 1);
    }
    expect(notice.x + notice.width).toBeLessThanOrEqual(size.width);
    expect(Math.abs(content.y - (notice.y + notice.height))).toBeLessThanOrEqual(1);
    await page.locator('[data-test="app-update-action"] button').click({ trial: true });
    const directory = `.e2e-screenshots/update-notice/${testInfo.project.name}`;
    mkdirSync(directory, { recursive: true });
    await page.screenshot({ path: `${directory}/${size.width}.png`, animations: 'disabled' });
  }
});
