export interface DemoPlanRecipe {
  id: string;
  name: string;
  mealType: string[];
}

export interface DemoPlanMeal {
  date: string;
  mealType: 'lunch' | 'dinner';
  recipe: DemoPlanRecipe;
}

export interface ExistingDemoMealSlot {
  date: string;
  mealType: string;
}

export const DEMO_PLAN_DAYS: number;
export function isDemoPlanningActive(modules: unknown): boolean;
export function isValidDemoPlanDate(date: unknown): date is string;
export function demoTodayInMadrid(now?: Date): string;
export function createDemoMealPlanSeed(
  anchorDate: string,
  catalogRecipes: readonly DemoPlanRecipe[]
): DemoPlanMeal[];
export function applyDemoMealPlanSeed(
  plan: readonly DemoPlanMeal[],
  existingMeals: readonly ExistingDemoMealSlot[],
  createMeal: (meal: DemoPlanMeal) => Promise<void>
): Promise<void>;
