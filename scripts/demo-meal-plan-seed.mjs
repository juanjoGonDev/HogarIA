const DEMO_TIME_ZONE = 'Europe/Madrid';
export const DEMO_PLAN_DAYS = 14;
const PLANNING_MODULE = 'meals';
const MEAL_TYPES = ['lunch', 'dinner'];
const DAY_MS = 24 * 60 * 60 * 1000;

function requireDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('La fecha del plan demo debe tener formato YYYY-MM-DD.');
  }
  const timestamp = Date.parse(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) {
    throw new Error('La fecha del plan demo no existe.');
  }
  return timestamp;
}

export function isValidDemoPlanDate(date) {
  try {
    requireDate(date);
    return true;
  } catch {
    return false;
  }
}

/** Planning is active for a persona when its modules include the meals module. */
export function isDemoPlanningActive(modules) {
  return Array.isArray(modules) && modules.includes(PLANNING_MODULE);
}

function stableRecipeOrder(left, right) {
  const a = left.name.normalize('NFC').toLowerCase();
  const b = right.name.normalize('NFC').toLowerCase();
  return a < b ? -1 : a > b ? 1 : left.id.localeCompare(right.id);
}

function slotKey(meal) {
  return `${meal.date}:${meal.mealType}`;
}

/** Return the current calendar date for Madrid, independent of the host's configured timezone. */
export function demoTodayInMadrid(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: DEMO_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

/** Build a repeatable 14-day plan, cycling through catalog recipes valid for each meal type. */
export function createDemoMealPlanSeed(anchorDate, catalogRecipes) {
  const anchor = requireDate(anchorDate);
  if (!Array.isArray(catalogRecipes)) throw new Error('El catálogo demo debe ser una lista.');

  const pools = new Map(
    MEAL_TYPES.map((mealType) => [
      mealType,
      catalogRecipes
        .filter(
          (recipe) =>
            typeof recipe?.id === 'string' &&
            recipe.id.length > 0 &&
            typeof recipe?.name === 'string' &&
            Array.isArray(recipe?.mealType) &&
            recipe.mealType.includes(mealType)
        )
        .slice()
        .sort(stableRecipeOrder)
    ])
  );

  for (const [mealType, recipes] of pools) {
    if (recipes.length === 0) {
      throw new Error(`El catálogo demo no contiene recetas compatibles con ${mealType}.`);
    }
  }

  const plan = [];
  for (let day = 0; day < DEMO_PLAN_DAYS; day += 1) {
    const date = new Date(anchor + day * DAY_MS).toISOString().slice(0, 10);
    const dateOrdinal = Math.floor((anchor + day * DAY_MS) / DAY_MS);
    for (const mealType of MEAL_TYPES) {
      const recipes = pools.get(mealType);
      const mealOffset = mealType === 'dinner' ? 2 : 0;
      plan.push({
        date,
        mealType,
        recipe: recipes[(dateOrdinal + mealOffset) % recipes.length]
      });
    }
  }
  return plan;
}

/** Create only empty slots; API errors leave successful writes recoverable on the next run. */
export async function applyDemoMealPlanSeed(plan, existingMeals, createMeal) {
  const occupiedSlots = new Set(existingMeals.map(slotKey));
  for (const meal of plan) {
    const key = slotKey(meal);
    if (occupiedSlots.has(key)) continue;
    await createMeal(meal);
    occupiedSlots.add(key);
  }
}
