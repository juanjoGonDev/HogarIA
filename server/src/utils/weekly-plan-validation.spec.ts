import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  logWeeklyPlanRejection,
  weeklyPlanHasVerifiableMealIngredients,
  weeklyPlanIngredientNames,
  weeklyPlanRestrictionError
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
