import { expect, type Page } from '../fixtures';

/** Select a calendar view through the same accessible picker used by mouse and keyboard users. */
export async function selectCalendarView(page: Page, value: string, label: string): Promise<void> {
  const selector = page.locator('[data-test="calendar-view-select"]');
  if ((await selector.getAttribute('data-view')) === value) return;
  await selector.locator('.picker__trigger').click();
  await page.getByRole('option', { name: label, exact: true }).click();
  await expect(selector).toHaveAttribute('data-view', value);
}

/** On phones the secondary calendar actions live in the options sheet. */
export async function openCalendarAction(page: Page, name: RegExp): Promise<void> {
  const more = page.locator('[data-test="calendar-more"]');
  await expect(page.locator('.cal-top')).toBeVisible();
  if (await more.isVisible()) {
    await more.click();
    await page.locator('.cal-options').getByRole('button', { name }).click();
    return;
  }
  await page.locator('.cal-top__right').getByRole('button', { name }).click();
}

/** Phone columns have no room for a button per day, so the day is opened first. */
export async function openMealForm(page: Page): Promise<void> {
  const add = page.locator('[data-test="timeline-add-meal"]').first();
  const day = page.locator('.tl__daynum').first();
  await expect(day).toBeVisible();
  if (!(await add.isVisible())) await day.click();
  await add.click();
}

/** Category filters: a row on wide screens, the options sheet on phones. */
export async function withCalendarLayers(page: Page, run: () => Promise<void>): Promise<void> {
  await expect(page.locator('.cal-top')).toBeVisible();
  const more = page.locator('[data-test="calendar-more"]');
  const inSheet = await more.isVisible();
  if (inSheet) await more.click();
  await run();
  if (inSheet) {
    await page.keyboard.press('Escape');
    await expect(page.locator('.cal-options')).toBeHidden();
  }
}
