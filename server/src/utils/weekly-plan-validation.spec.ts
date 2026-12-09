import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  logWeeklyPlanRejection,
  weeklyPlanHasVerifiableMealIngredients,
  weeklyPlanIngredientNames,
  weeklyPlanOutputVerificationSchema,
  weeklyPlanRestrictionError,
  weeklyPlanRestrictionValidationCode
} from './weekly-plan-validation.js';

afterEach(() => vi.restoreAllMocks());

describe('weekly plan restriction validation', () => {
  it('extracts only ingredient names from a structured plan', () => {
    expect(
      weeklyPlanIngredientNames({
        days: [
          {
            meals: {
              lunch: { ingredients: [' tomate ', { name: 'garbanzos' }, { name: '' }, null] }
            }
          },
          null,
          { meals: [] }
        ]
      })
    ).toEqual([' tomate ', 'garbanzos']);
  });

  it('includes ingredients from complete recipe drafts when checking restrictions', () => {
    expect(
      weeklyPlanIngredientNames({
        days: [
          {
            meals: {
              lunch: {
                ingredients: ['tomate'],
                recipe: { ingredients: [{ name: 'huevo', quantity: 1 }] }
              }
            }
          }
        ]
      })
    ).toEqual(['tomate', 'huevo']);
  });

  it('requires every generated meal to include a name and non-empty verifiable ingredients', () => {
    expect(
      weeklyPlanHasVerifiableMealIngredients({
        days: [
          {
            meals: {
              lunch: { name: 'Guiso', ingredients: ['garbanzos', { name: 'espinacas' }] }
            }
          }
        ]
      })
    ).toBe(true);
    expect(weeklyPlanHasVerifiableMealIngredients({ days: [] })).toBe(false);
    expect(weeklyPlanHasVerifiableMealIngredients({ days: [{ meals: { lunch: 'Guiso' } }] })).toBe(
      false
    );
    expect(
      weeklyPlanHasVerifiableMealIngredients({
        days: [{ meals: { lunch: { name: 'Guiso', ingredients: [' '] } } }]
      })
    ).toBe(false);
    expect(
      weeklyPlanHasVerifiableMealIngredients({
        days: [{ meals: { lunch: { name: '', ingredients: [], time: 0 } } }]
      })
    ).toBe(false);
    expect(
      weeklyPlanHasVerifiableMealIngredients({
        days: [
          {
            meals: {
              breakfast: { name: 'Tostadas', ingredients: ['pan'] },
              lunch: { name: '', ingredients: [], time: 0 }
            }
          }
        ]
      })
    ).toBe(true);
  });

  it('uses a Zod refinement to reject restricted ingredients and unverifiable meals', () => {
    const schema = weeklyPlanOutputVerificationSchema(['lunch'], ['huevo']);
    const conflict = schema.safeParse({
      days: [
        {
          date: '2026-10-12',
          meals: { lunch: { name: 'Tortilla', ingredients: ['huevo'], time: 20 } },
          totalCalories: 500
        }
      ],
      shoppingList: []
    });
    const shoppingListConflict = schema.safeParse({
      days: [
        {
          date: '2026-10-12',
          meals: { lunch: { name: 'Garbanzos', ingredients: ['garbanzo'], time: 35 } },
          totalCalories: 620
        }
      ],
      shoppingList: ['huevo']
    });
    const unverifiable = schema.safeParse({
      days: [
        {
          date: '2026-10-12',
          meals: { lunch: { name: 'Tortilla', ingredients: [], time: 20 } },
          totalCalories: 500
        }
      ],
      shoppingList: []
    });

    expect(conflict.success).toBe(false);
    if (!conflict.success) {
      expect(weeklyPlanRestrictionValidationCode(conflict.error.issues)).toBe(
        'PARTICIPANT_RESTRICTION_CONFLICT'
      );
    }
    expect(shoppingListConflict.success).toBe(false);
    if (!shoppingListConflict.success) {
      expect(weeklyPlanRestrictionValidationCode(shoppingListConflict.error.issues)).toBe(
        'PARTICIPANT_RESTRICTION_CONFLICT'
      );
    }
    expect(unverifiable.success).toBe(false);
    if (!unverifiable.success) {
      expect(weeklyPlanRestrictionValidationCode(unverifiable.error.issues)).toBe(
        'PARTICIPANT_RESTRICTIONS_UNVERIFIABLE'
      );
    }
    expect(
      schema.safeParse({
        days: [
          {
            date: '2026-10-12',
            meals: { lunch: { name: 'Garbanzos', ingredients: ['garbanzo'], time: 35 } },
            totalCalories: 620
          }
        ],
        shoppingList: ['garbanzo']
      }).success
    ).toBe(true);
  });

  it('keeps the structural output valid without restrictions and safely classifies schema failures', () => {
    const schema = weeklyPlanOutputVerificationSchema(['lunch'], []);
    const valid = schema.safeParse({
      days: [
        {
          date: '2026-10-12',
          meals: { lunch: { name: 'Garbanzos', ingredients: ['garbanzo'], time: 35 } },
          totalCalories: 620
        }
      ],
      shoppingList: []
    });
    const invalid = schema.safeParse({ days: null, shoppingList: [] });

    expect(valid.success).toBe(true);
    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      expect(weeklyPlanRestrictionValidationCode(invalid.error.issues)).toBe(
        'PARTICIPANT_RESTRICTIONS_UNVERIFIABLE'
      );
    }
  });

  it('logs only fixed business code and stage values, never generated content', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    logWeeklyPlanRejection('PARTICIPANT_RESTRICTIONS_UNVERIFIABLE', 'generated_output');

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('[AI] weekly_plan.rejected', {
      code: 'PARTICIPANT_RESTRICTIONS_UNVERIFIABLE',
      stage: 'generated_output'
    });
  });

  it('exposes a distinct safe response for restriction conflict and unverifiable ingredients', () => {
    expect(weeklyPlanRestrictionError('PARTICIPANT_RESTRICTION_CONFLICT')).toMatchObject({
      code: 'PARTICIPANT_RESTRICTION_CONFLICT'
    });
    expect(weeklyPlanRestrictionError('PARTICIPANT_RESTRICTIONS_UNVERIFIABLE')).toMatchObject({
      code: 'PARTICIPANT_RESTRICTIONS_UNVERIFIABLE'
    });
    expect(weeklyPlanRestrictionError('PARTICIPANT_RESTRICTION_CONFLICT').message).not.toBe(
      weeklyPlanRestrictionError('PARTICIPANT_RESTRICTIONS_UNVERIFIABLE').message
    );
  });
});
