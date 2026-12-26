import type {
  AIGuestPreferences,
  AIRecipeRequest,
  AIRecipeResponse,
  DetailLevel
} from '../../shared/models/ai-config.model';
import type { WeeklyPlanProposalDay, WeeklyPlanProposalMeal } from './weekly-planning.state';

export function proposalRecipeRequest(
  meal: WeeklyPlanProposalMeal,
  householdMemberIds: string[],
  guests: AIGuestPreferences[],
  detailLevel: DetailLevel
): AIRecipeRequest {
  const time = Math.max(1, Math.min(360, Math.round(meal.time || 45)));
  return {
    recipeName: meal.name,
    ingredients: meal.ingredients.map((name, index) => ({
      id: `proposal-${index}`,
      name,
      quantity: 1,
      unit: 'unit'
    })),
    utensils: [],
    servings: Math.max(1, householdMemberIds.length),
    householdMemberIds: [...householdMemberIds],
    guests: guests.map((guest) => ({ ...guest })),
    difficulty: 'medium',
    detailLevel,
    dietaryRestrictions: [],
    allergies: [],
    preferences: [],
    cookingTime: { min: Math.max(1, time - 10), max: Math.min(360, time + 10) }
  };
}

export function proposalMealFromRecipe(recipe: AIRecipeResponse): WeeklyPlanProposalMeal {
  return {
    name: recipe.name,
    ingredients: recipe.ingredients.map((ingredient) => ingredient.name),
    time: recipe.totalTime,
    recipe
  };
}

export function emptyProposalMeal(): WeeklyPlanProposalMeal {
  return { name: '', ingredients: [], time: 0 };
}

export function proposalShoppingList(days: WeeklyPlanProposalDay[]): string[] {
  return [
    ...new Set(
      days.flatMap((day) =>
        Object.values(day.meals).flatMap((meal) => (meal.name.trim() ? meal.ingredients : []))
      )
    )
  ];
}

export function knownDayCalories(day: WeeklyPlanProposalDay): number {
  const calories = Object.values(day.meals)
    .filter((meal) => meal.name.trim())
    .map((meal) => meal.recipe?.calories);
  return calories.every((value) => typeof value === 'number')
    ? calories.reduce<number>((total, value) => total + (value ?? 0), 0)
    : 0;
}
