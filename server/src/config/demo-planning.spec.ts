import { describe, expect, it } from 'vitest';
import * as seed from '../../../scripts/demo-meal-plan-seed.mjs';
import { demoTodayInMadrid, isDemoPlanningActive } from './demo-planning.js';

describe('demo planning runtime rules', () => {
  it('match the demo seed script rules', () => {
    for (const modules of [['meals'], ['meals', 'home'], ['pantry'], [], null, 'meals']) {
      expect(isDemoPlanningActive(modules)).toBe(seed.isDemoPlanningActive(modules));
    }
    for (const iso of ['2026-12-09T22:59:59Z', '2026-12-09T23:00:00Z', '2026-06-30T22:30:00Z']) {
      const now = new Date(iso);
      expect(demoTodayInMadrid(now)).toBe(seed.demoTodayInMadrid(now));
    }
  });
});
