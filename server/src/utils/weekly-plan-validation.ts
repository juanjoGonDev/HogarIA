import { z } from 'zod';
import type { MealTypeKey } from './taste-profile.js';
import { weeklyPlanResponseSchema } from '../schemas/ai-generated-output.schema.js';
import { findIngredientRestrictionConflicts } from './recipe-replacement.js';
import { shiftDays, toUTCISO, utcDate } from './week-calendar.js';

export const WEEKLY_PLAN_RESTRICTION_VALIDATION_CODES = {
  conflict: 'PARTICIPANT_RESTRICTION_CONFLICT',
  unverifiable: 'PARTICIPANT_RESTRICTIONS_UNVERIFIABLE'
} as const;

export type WeeklyPlanRestrictionValidationCode =
  (typeof WEEKLY_PLAN_RESTRICTION_VALIDATION_CODES)[keyof typeof WEEKLY_PLAN_RESTRICTION_VALIDATION_CODES];

/** Local semantic Zod checks; the WebAPI receives the structural JSON-schema equivalent only. */
export function weeklyPlanOutputVerificationSchema(
  mealTypes: readonly MealTypeKey[],
  strictRestrictions: readonly string[]
) {
  return weeklyPlanResponseSchema(mealTypes).superRefine((plan, context) => {
    if (strictRestrictions.length === 0) return;

    if (!weeklyPlanHasVerifiableMealIngredients(plan)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: WEEKLY_PLAN_RESTRICTION_VALIDATION_CODES.unverifiable
      });
      return;
    }

    if (
      findIngredientRestrictionConflicts(weeklyPlanOutputIngredientNames(plan), strictRestrictions)
        .length > 0
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: WEEKLY_PLAN_RESTRICTION_VALIDATION_CODES.conflict
      });
    }
  });
}

export function weeklyPlanRestrictionValidationCode(
  issues: readonly { message: string }[]
): WeeklyPlanRestrictionValidationCode {
  if (
    issues.some((issue) => issue.message === WEEKLY_PLAN_RESTRICTION_VALIDATION_CODES.unverifiable)
  ) {
    return WEEKLY_PLAN_RESTRICTION_VALIDATION_CODES.unverifiable;
  }
  if (issues.some((issue) => issue.message === WEEKLY_PLAN_RESTRICTION_VALIDATION_CODES.conflict)) {
    return WEEKLY_PLAN_RESTRICTION_VALIDATION_CODES.conflict;
  }
  return WEEKLY_PLAN_RESTRICTION_VALIDATION_CODES.unverifiable;
}

export function weeklyPlanIngredientNames(plan: unknown): string[] {
  if (!plan || typeof plan !== 'object' || !Array.isArray((plan as { days?: unknown[] }).days)) {
    return [];
  }
  const days = (plan as { days: unknown[] }).days;
  return days.flatMap((day) => {
    if (!day || typeof day !== 'object') return [];
    const meals = (day as { meals?: unknown }).meals;
    if (!meals || typeof meals !== 'object') return [];
    return Object.values(meals).flatMap((meal) => {
      if (!meal || typeof meal !== 'object') return [];
      const record = meal as { ingredients?: unknown; recipe?: { ingredients?: unknown } };
      const ingredients = Array.isArray(record.ingredients) ? [...record.ingredients] : [];
      const recipeIngredients = Array.isArray(record.recipe?.ingredients)
        ? record.recipe.ingredients
        : [];
      return [...ingredients, ...recipeIngredients]
        .map((ingredient) =>
          typeof ingredient === 'string'
            ? ingredient
            : ingredient && typeof ingredient === 'object'
              ? String((ingredient as { name?: unknown }).name ?? '')
              : ''
        )
        .filter(Boolean);
    });
  });
}

/** Includes both meal ingredients and shopping-list entries in the strict restriction check. */
export function weeklyPlanOutputIngredientNames(plan: unknown): string[] {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return [];
  const shoppingList = (plan as { shoppingList?: unknown }).shoppingList;
  return [
    ...weeklyPlanIngredientNames(plan),
    ...(Array.isArray(shoppingList)
      ? shoppingList.filter((item): item is string => typeof item === 'string')
      : [])
  ];
}

/** Strict-restriction households must get ingredients for every meal, not just a valid JSON shape. */
export function weeklyPlanHasVerifiableMealIngredients(plan: unknown): boolean {
  if (
    !plan ||
    typeof plan !== 'object' ||
    Array.isArray(plan) ||
    !Array.isArray((plan as { days?: unknown[] }).days)
  ) {
    return false;
  }

  const days = (plan as { days: unknown[] }).days;
  if (days.length === 0) return false;
  let activeMeals = 0;
  const valid = days.every((day) => {
    if (!day || typeof day !== 'object' || Array.isArray(day)) return false;
    const meals = (day as { meals?: unknown }).meals;
    if (!meals || typeof meals !== 'object' || Array.isArray(meals)) return false;

    return Object.values(meals).every((meal) => {
      const record =
        meal && typeof meal === 'object' && !Array.isArray(meal)
          ? (meal as {
              name?: unknown;
              ingredients?: unknown;
              recipe?: { ingredients?: unknown };
            })
          : null;
      if (!record || typeof record.name !== 'string') return false;
      const summaryIngredients = Array.isArray(record.ingredients) ? record.ingredients : [];
      const recipeIngredients = Array.isArray(record.recipe?.ingredients)
        ? record.recipe.ingredients
        : [];
      const hasName = Boolean(record.name.trim());
      const hasIngredients = summaryIngredients.length > 0 || recipeIngredients.length > 0;
      if (!hasName && !hasIngredients) return true;
      activeMeals += 1;
      if (!hasName || !hasIngredients) return false;
      const allIngredients = [...summaryIngredients, ...recipeIngredients];
      return allIngredients.every((ingredient) => {
        if (typeof ingredient === 'string') return Boolean(ingredient.trim());
        if (!ingredient || typeof ingredient !== 'object' || Array.isArray(ingredient))
          return false;
        const name = (ingredient as { name?: unknown }).name;
        return typeof name === 'string' && Boolean(name.trim());
      });
    });
  });
  return valid && activeMeals > 0;
}

interface WeeklyPlanMeal {
  name: string;
  ingredients: string[];
  time: number;
}

export interface NormalizedWeeklyPlan {
  plan: {
    days: Array<{ date: string; meals: Record<string, WeeklyPlanMeal>; totalCalories: number }>;
    shoppingList: string[];
  };
  /** False when a requested day is missing; an empty meal is a turn the person asked to skip. */
  complete: boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String((typeof item === 'string' ? item : asRecord(item).name) ?? '').trim())
    .filter(Boolean);
}

function positiveNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function normalizeMeal(value: unknown): WeeklyPlanMeal {
  const record = asRecord(value);
  const name = String((typeof value === 'string' ? value : record.name) ?? '').trim();
  const ingredients = textList(record.ingredients);
  // «Cena fuera de casa», without ingredients and in 0 minutes, is a note and not a dish.
  const skipped = !name || (ingredients.length === 0 && record.time === 0);
  return skipped
    ? { name: '', ingredients: [], time: 0 }
    : { name, ingredients, time: positiveNumber(record.time) };
}

/** Keeps the requested days and turns in the shape the review screen confirms; null if nothing is left. */
export function normalizeWeeklyPlan(
  plan: unknown,
  startDate: string,
  endDate: string,
  mealTypes: readonly MealTypeKey[]
): NormalizedWeeklyPlan | null {
  const start = utcDate(startDate);
  const end = utcDate(endDate);
  const source = asRecord(plan);
  if (!start || !end || !Array.isArray(source.days)) return null;

  const received = new Map<string, Record<string, unknown>>();
  for (const day of source.days.map(asRecord)) {
    const date = String(day.date ?? '');
    if (!received.has(date)) received.set(date, day);
  }

  const days: NormalizedWeeklyPlan['plan']['days'] = [];
  let complete = true;
  for (let date = start; date <= end; date = shiftDays(date, 1)) {
    const iso = toUTCISO(date);
    const day = received.get(iso);
    if (!day) {
      complete = false;
      continue;
    }
    const meals = asRecord(day.meals);
    days.push({
      date: iso,
      meals: Object.fromEntries(mealTypes.map((type) => [type, normalizeMeal(meals[type])])),
      totalCalories: positiveNumber(day.totalCalories)
    });
  }

  if (!days.some((day) => Object.values(day.meals).some((meal) => meal.name))) return null;
  return { plan: { days, shoppingList: textList(source.shoppingList) }, complete };
}

/** Safe diagnostic: only fixed stage/code values, never request or generated content. */
export function logWeeklyPlanRejection(
  code: WeeklyPlanRestrictionValidationCode,
  stage: 'generated_output' | 'confirmed_draft'
): void {
  console.warn('[AI] weekly_plan.rejected', { code, stage });
}

export function weeklyPlanRestrictionError(code: WeeklyPlanRestrictionValidationCode): {
  code: string;
  message: string;
} {
  return code === 'PARTICIPANT_RESTRICTION_CONFLICT'
    ? {
        code,
        message:
          'La propuesta no respeta una restricción alimentaria seleccionada. No se ha guardado.'
      }
    : {
        code,
        message:
          'No se puede verificar la propuesta frente a las restricciones alimentarias seleccionadas. No se ha guardado.'
      };
}
