import type { Locator, Page } from '@playwright/test';

export function backControl(page: Page): Locator {
  return page.locator(
    '[data-test="app-bar-back"]:visible, [data-app-bar="back"]:not(app-button):visible, app-button[data-app-bar="back"] button:visible'
  );
}
