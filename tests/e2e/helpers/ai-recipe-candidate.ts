import type { AIRecipeResponse } from '../../../frontend/src/app/shared/models/ai-config.model';

const SYNTHETIC_INGREDIENT = {
  name: 'Calabacín sintético',
  quantity: 120,
  unit: 'g' as const,
  preparation: null,
  isOptional: false,
  substitutes: [],
  notes: null
};

export function recipeCandidate(
  name: string,
  description = 'Propuesta sintética completa de prueba.'
): AIRecipeResponse {
  const step = (instruction: string) => ({
    stepNumber: 1,
    instruction,
    duration: 12,
    temperature: null,
    timerRequired: true,
    timerDuration: 12,
    tips: 'Prueba la textura antes de servir.',
    warning: null,
    illustration: null
  });
  return {
    name,
    description,
    difficulty: 'easy',
    cuisine: 'Mediterránea',
    totalTime: 20,
    prepTime: 8,
    cookTime: 12,
    restTime: null,
    baseServings: 1,
    calories: 280,
    ingredients: [{ ...SYNTHETIC_INGREDIENT }],
    utensils: ['Cazuela'],
    guidance: {
      appliances: ['Fogón'],
      parallelTasks: [],
      tipsAndVariations: ['Añade hierbas al final.'],
      batchCookingWarning: null
    },
    instructionsByLevel: {
      basic: [step('Calienta la cazuela y prepara el calabacín.')],
      intermediate: [step('Saltea el calabacín hasta que esté tierno.')],
      expert: [step('Dora el calabacín sin perder su estructura.')]
    },
    nutrition: { calories: 280, protein: 8, carbs: 32, fat: 10, fiber: 6 },
    storage: {
      method: 'Refrigerar',
      duration: '2 días',
      reheatingInstructions: 'Calentar a fuego suave.',
      container: 'Recipiente cerrado',
      freezingPossible: false,
      freezingDuration: null
    },
    tags: ['vegetariana']
  };
}
