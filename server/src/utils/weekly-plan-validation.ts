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
      const ingredients = (meal as { ingredients?: unknown }).ingredients;
      if (!Array.isArray(ingredients)) return [];
      return ingredients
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

  return days.every((day) => {
    if (!day || typeof day !== 'object' || Array.isArray(day)) return false;
    const meals = (day as { meals?: unknown }).meals;
    if (!meals || typeof meals !== 'object' || Array.isArray(meals)) return false;

    const mealValues = Object.values(meals);
    if (mealValues.length === 0) return false;

    return mealValues.every((meal) => {
      const record =
        meal && typeof meal === 'object' && !Array.isArray(meal)
          ? (meal as { name?: unknown; ingredients?: unknown })
          : null;
      if (!record || typeof record.name !== 'string' || !record.name.trim()) return false;
      if (!Array.isArray(record.ingredients) || record.ingredients.length === 0) return false;
      return record.ingredients.every((ingredient) => {
        if (typeof ingredient === 'string') return Boolean(ingredient.trim());
        if (!ingredient || typeof ingredient !== 'object' || Array.isArray(ingredient))
          return false;
        const name = (ingredient as { name?: unknown }).name;
        return typeof name === 'string' && Boolean(name.trim());
      });
    });
  });
}

/** Safe diagnostic: only fixed stage/code values, never request or generated content. */
export function logWeeklyPlanRejection(
  code: 'PARTICIPANT_RESTRICTION_CONFLICT' | 'PARTICIPANT_RESTRICTIONS_UNVERIFIABLE',
  stage: 'generated_output' | 'confirmed_draft'
): void {
  console.warn('[AI] weekly_plan.rejected', { code, stage });
}

export function weeklyPlanRestrictionError(
  code: 'PARTICIPANT_RESTRICTION_CONFLICT' | 'PARTICIPANT_RESTRICTIONS_UNVERIFIABLE'
): { code: string; message: string } {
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
