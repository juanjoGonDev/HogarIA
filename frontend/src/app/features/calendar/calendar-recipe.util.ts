import type { AIRecipeResponse } from '../../shared/models/ai-config.model';
import type { MealType } from '../../shared/models/calendar.model';
import type { Recipe } from '../../shared/models/recipe.model';
import { recipeInstructionsForLevel } from '../../shared/models/recipe-instructions';
import { scaleRecipeQuantity } from '../recipes/recipe-detail.util';

const DETAIL_LEVELS = ['basic', 'intermediate', 'expert'] as const;
const MEASUREMENT_UNITS = [
  'g',
  'kg',
  'ml',
  'l',
  'cup',
  'tbsp',
  'tsp',
  'unit',
  'bunch',
  'slice',
  'piece'
] as const;

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isText(value: unknown, allowEmpty = false): value is string {
  return typeof value === 'string' && (allowEmpty || !!value.trim());
}

function isNullableText(value: unknown): boolean {
  return value === null || isText(value);
}

function isValidDuration(value: unknown, allowZero = false): boolean {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= (allowZero ? 0 : 1) &&
    value <= 1440
  );
}

function isStringList(value: unknown, max: number): value is string[] {
  return Array.isArray(value) && value.length <= max && value.every((item) => isText(item));
}

function isRecipeIngredient(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    isText(value['name']) &&
    typeof value['quantity'] === 'number' &&
    Number.isFinite(value['quantity']) &&
    value['quantity'] > 0 &&
    MEASUREMENT_UNITS.includes(value['unit'] as (typeof MEASUREMENT_UNITS)[number]) &&
    isNullableText(value['preparation']) &&
    typeof value['isOptional'] === 'boolean' &&
    isStringList(value['substitutes'], 10) &&
    isNullableText(value['notes'])
  );
}

function isRecipeStep(value: unknown, index: number): boolean {
  if (!isRecord(value)) return false;
  const temperature = value['temperature'];
  const validTemperature =
    temperature === null ||
    (isRecord(temperature) &&
      typeof temperature['value'] === 'number' &&
      Number.isFinite(temperature['value']) &&
      (temperature['unit'] === 'C' || temperature['unit'] === 'F'));
  return (
    value['stepNumber'] === index + 1 &&
    isText(value['instruction']) &&
    (value['duration'] === null || isValidDuration(value['duration'])) &&
    validTemperature &&
    typeof value['timerRequired'] === 'boolean' &&
    (value['timerDuration'] === null || isValidDuration(value['timerDuration'])) &&
    isNullableText(value['tips']) &&
    isNullableText(value['warning']) &&
    value['illustration'] === null
  );
}

function isInstructionList(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 30 &&
    value.every((step, index) => isRecipeStep(step, index))
  );
}

function isValidInstructions(value: unknown): boolean {
  return isRecord(value) && DETAIL_LEVELS.every((level) => isInstructionList(value[level]));
}

function isValidGuidance(value: unknown): boolean {
  return (
    isRecord(value) &&
    isStringList(value['appliances'], 10) &&
    isStringList(value['parallelTasks'], 10) &&
    isStringList(value['tipsAndVariations'], 10) &&
    isNullableText(value['batchCookingWarning'])
  );
}

function isValidNutrition(value: unknown): boolean {
  if (value === null) return true;
  if (!isRecord(value)) return false;
  return (
    ['calories', 'protein', 'carbs', 'fat'].every(
      (key) => typeof value[key] === 'number' && Number.isFinite(value[key]) && value[key] >= 0
    ) &&
    (value['fiber'] === null ||
      (typeof value['fiber'] === 'number' &&
        Number.isFinite(value['fiber']) &&
        value['fiber'] >= 0))
  );
}

function isValidStorage(value: unknown): boolean {
  if (value === null) return true;
  if (!isRecord(value)) return false;
  return (
    isText(value['method']) &&
    isText(value['duration']) &&
    isNullableText(value['reheatingInstructions']) &&
    isNullableText(value['container']) &&
    typeof value['freezingPossible'] === 'boolean' &&
    isNullableText(value['freezingDuration'])
  );
}

function normalizedLines(values: string[]): string[] {
  return values.map((value) => value.trim()).filter(Boolean);
}

export function isCompleteRecipeSnapshot(value: unknown): value is AIRecipeResponse {
  if (!isRecord(value)) return false;
  return (
    isText(value['name']) &&
    isText(value['description']) &&
    ['easy', 'medium', 'hard'].includes(String(value['difficulty'])) &&
    isNullableText(value['cuisine']) &&
    isValidDuration(value['totalTime']) &&
    isValidDuration(value['prepTime']) &&
    isValidDuration(value['cookTime'], true) &&
    (value['restTime'] === null || isValidDuration(value['restTime'], true)) &&
    value['baseServings'] === 1 &&
    (value['calories'] === null ||
      (typeof value['calories'] === 'number' &&
        Number.isFinite(value['calories']) &&
        value['calories'] > 0)) &&
    Array.isArray(value['ingredients']) &&
    value['ingredients'].length > 0 &&
    value['ingredients'].length <= 80 &&
    value['ingredients'].every(isRecipeIngredient) &&
    isStringList(value['utensils'], 30) &&
    isValidGuidance(value['guidance']) &&
    isValidInstructions(value['instructionsByLevel']) &&
    isValidNutrition(value['nutrition']) &&
    isValidStorage(value['storage']) &&
    isStringList(value['tags'], 30)
  );
}

export function recipeFromSnapshot(
  snapshot: unknown,
  id: string,
  mealType: MealType
): Recipe | null {
  if (!isCompleteRecipeSnapshot(snapshot)) return null;
  return recipeFromAiRecipe(snapshot, id, mealType);
}

export function recipeFromAiRecipe(
  candidate: AIRecipeResponse,
  id: string,
  mealType: MealType
): Recipe {
  return {
    id,
    name: candidate.name,
    description: candidate.description,
    difficulty: candidate.difficulty,
    cuisine: candidate.cuisine?.trim() || null,
    mealType: [mealType],
    totalTime: candidate.totalTime,
    prepTime: candidate.prepTime,
    cookTime: candidate.cookTime,
    restTime: candidate.restTime,
    servings: candidate.baseServings,
    calories: candidate.calories,
    ingredients: candidate.ingredients.map((ingredient) => ({ ...ingredient })),
    utensils: [...candidate.utensils],
    guidance: {
      ...candidate.guidance,
      appliances: [...candidate.guidance.appliances],
      parallelTasks: [...candidate.guidance.parallelTasks],
      tipsAndVariations: [...candidate.guidance.tipsAndVariations]
    },
    instructionsByLevel: {
      basic: candidate.instructionsByLevel.basic.map((step) => ({ ...step })),
      intermediate: candidate.instructionsByLevel.intermediate.map((step) => ({ ...step })),
      expert: candidate.instructionsByLevel.expert.map((step) => ({ ...step }))
    },
    steps: candidate.instructionsByLevel.basic.map(({ temperature, ...step }) => ({
      ...step,
      ...(temperature ? { temperature } : {})
    })),
    nutrition: candidate.nutrition ? { ...candidate.nutrition } : undefined,
    storage: candidate.storage ? { ...candidate.storage } : undefined,
    author: 'ai',
    timesCooked: 0,
    tags: [...candidate.tags],
    isFavorite: false,
    isPublic: false,
    createdAt: new Date(0),
    updatedAt: new Date(0)
  };
}

/** Persist normalized, complete recipe fields on one planned meal without changing the catalog. */
export function recipeSnapshotFromRecipe(recipe: Recipe): AIRecipeResponse {
  const instructionsByLevel = Object.fromEntries(
    DETAIL_LEVELS.map((level) => [
      level,
      recipeInstructionsForLevel(recipe, level).map((step, index) => ({
        stepNumber: index + 1,
        instruction: step.instruction,
        duration: step.duration ?? null,
        temperature: step.temperature ?? null,
        timerRequired: step.timerRequired === true,
        timerDuration: step.timerDuration ?? null,
        tips: step.tips?.trim() || null,
        warning: step.warning?.trim() || null,
        illustration: null
      }))
    ])
  ) as unknown as AIRecipeResponse['instructionsByLevel'];

  return {
    name: recipe.name.trim(),
    description: recipe.description.trim(),
    difficulty: recipe.difficulty,
    cuisine: recipe.cuisine?.trim() || null,
    totalTime: Math.max(1, Math.round(recipe.totalTime)),
    prepTime: Math.max(1, Math.round(recipe.prepTime)),
    cookTime: Math.max(0, Math.round(recipe.cookTime)),
    restTime: recipe.restTime === undefined ? null : recipe.restTime,
    baseServings: 1,
    calories: recipe.calories ?? recipe.nutrition?.calories ?? null,
    ingredients: recipe.ingredients.map((ingredient) => ({
      name: ingredient.name.trim(),
      quantity: scaleRecipeQuantity(ingredient.quantity, recipe.servings, 1),
      unit: ingredient.unit,
      preparation: ingredient.preparation?.trim() || null,
      isOptional: ingredient.isOptional,
      substitutes: normalizedLines(ingredient.substitutes ?? []),
      notes: ingredient.notes?.trim() || null
    })),
    utensils: normalizedLines(recipe.utensils),
    guidance: {
      appliances: normalizedLines(recipe.guidance?.appliances ?? []),
      parallelTasks: normalizedLines(recipe.guidance?.parallelTasks ?? []),
      tipsAndVariations: normalizedLines(recipe.guidance?.tipsAndVariations ?? []),
      batchCookingWarning: recipe.guidance?.batchCookingWarning?.trim() || null
    },
    instructionsByLevel,
    nutrition: recipe.nutrition
      ? {
          calories: recipe.nutrition.calories,
          protein: recipe.nutrition.protein,
          carbs: recipe.nutrition.carbs,
          fat: recipe.nutrition.fat,
          fiber: recipe.nutrition.fiber ?? null
        }
      : null,
    storage: recipe.storage
      ? {
          method: recipe.storage.method.trim(),
          duration: recipe.storage.duration.trim(),
          reheatingInstructions: recipe.storage.reheatingInstructions?.trim() || null,
          container: recipe.storage.container?.trim() || null,
          freezingPossible: recipe.storage.freezingPossible,
          freezingDuration: recipe.storage.freezingDuration?.trim() || null
        }
      : null,
    tags: normalizedLines(recipe.tags)
  };
}
