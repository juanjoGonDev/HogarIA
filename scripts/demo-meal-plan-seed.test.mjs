import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  applyDemoMealPlanSeed,
  createDemoMealPlanSeed,
  DEMO_PLAN_DAYS,
  demoTodayInMadrid,
  isDemoPlanningActive
} from './demo-meal-plan-seed.mjs';

const CATALOG = [
  { id: 'recipe-dinner', name: 'Cena', mealType: ['dinner'] },
  { id: 'recipe-lunch', name: 'Almuerzo', mealType: ['lunch'] },
  { id: 'recipe-both', name: 'Ambos', mealType: ['dinner', 'lunch'] }
];

describe('demo meal plan seed', () => {
  it('anchors the seed to the calendar date in Europe/Madrid', () => {
    assert.equal(demoTodayInMadrid(new Date('2026-11-27T23:30:00.000Z')), '2026-11-28');
    assert.equal(demoTodayInMadrid(new Date('2026-03-28T23:30:00.000Z')), '2026-03-29');
  });

  it('treats the meals module as planning active', () => {
    assert.equal(isDemoPlanningActive(['pantry', 'meals']), true);
    assert.equal(isDemoPlanningActive(['pantry']), false);
    assert.equal(isDemoPlanningActive(undefined), false);
  });

  it('builds 14 local dates with lunch and dinner, using only compatible recipes', () => {
    const plan = createDemoMealPlanSeed('2026-11-28', CATALOG);

    assert.equal(plan.length, DEMO_PLAN_DAYS * 2);
    assert.equal(DEMO_PLAN_DAYS, 14);
    assert.deepEqual(
      [...new Set(plan.map(({ date }) => date))],
      Array.from({ length: DEMO_PLAN_DAYS }, (_, day) => {
        const date = new Date('2026-11-28T00:00:00.000Z');
        date.setUTCDate(date.getUTCDate() + day);
        return date.toISOString().slice(0, 10);
      })
    );
    assert.ok(plan.every(({ mealType, recipe }) => recipe.mealType.includes(mealType)));
    assert.deepEqual(
      plan.slice(0, 2).map(({ mealType }) => mealType),
      ['lunch', 'dinner']
    );
    assert.deepEqual(createDemoMealPlanSeed('2026-11-28', [...CATALOG].reverse()), plan);
  });

  it('rejects impossible dates and catalogs without a compatible meal type', () => {
    assert.throws(() => createDemoMealPlanSeed('2026-02-30', CATALOG), /fecha/i);
    assert.throws(
      () =>
        createDemoMealPlanSeed('2026-11-28', [
          { id: 'snack', name: 'Tentempié', mealType: ['snack'] }
        ]),
      /lunch|dinner/i
    );
  });

  it('preserves occupied slots and recovers a partially applied run without duplicates', async () => {
    const plan = createDemoMealPlanSeed('2026-11-28', CATALOG);
    const occupied = { ...plan[0], id: 'existing-meal' };
    const persisted = [occupied];
    let writes = 0;
    await assert.rejects(
      applyDemoMealPlanSeed(plan, persisted, async (meal) => {
        persisted.push({ ...meal, id: `new-${writes}` });
        writes += 1;
        if (writes === 4) throw new Error('injected failure');
      }),
      /injected failure/
    );
    const partiallyPersisted = persisted.slice();

    await applyDemoMealPlanSeed(plan, partiallyPersisted, async (meal) => {
      persisted.push({ ...meal, id: `retry-${writes++}` });
    });

    assert.equal(persisted.length, plan.length);
    assert.equal(
      new Set(persisted.map(({ date, mealType }) => `${date}:${mealType}`)).size,
      plan.length
    );
    assert.equal(persisted[0].id, 'existing-meal');
  });
});
