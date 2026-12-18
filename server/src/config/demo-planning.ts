/**
 * Runtime copy of the demo planning rules in scripts/demo-meal-plan-seed.mjs. The production image
 * only ships server/dist, so runtime code cannot import from scripts/; demo-planning.spec.ts keeps
 * both implementations in step.
 */
export const DEMO_PLANNING_MODULE = 'meals';
export const DEMO_TIME_ZONE = 'Europe/Madrid';

/** A demo persona has planning active when its home modules include meals. */
export function isDemoPlanningActive(modules: unknown): boolean {
  return Array.isArray(modules) && modules.includes(DEMO_PLANNING_MODULE);
}

/** Today's calendar date (YYYY-MM-DD) in the demo time zone. */
export function demoTodayInMadrid(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: DEMO_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}
