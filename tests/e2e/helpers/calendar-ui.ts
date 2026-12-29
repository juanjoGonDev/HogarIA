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
