import type { AIRecipeResponse } from '../../shared/models/ai-config.model';

const STEP = {
  stepNumber: 1,
  instruction: 'Lava las lentejas y reserva.',
  duration: 2,
  temperature: null,
  timerRequired: false,
  timerDuration: null,
  tips: null,
  warning: null,
  illustration: null
};

export const PROPOSAL_RECIPE: AIRecipeResponse = {
  name: 'Lentejas completas',
  description: 'Un guiso de lentejas con verduras.',
  difficulty: 'easy',
  cuisine: 'Mediterránea',
  totalTime: 35,
  prepTime: 10,
  cookTime: 25,
  restTime: null,
  baseServings: 1,
  calories: 420,
  ingredients: [
    {
      name: 'lentejas',
      quantity: 100,
      unit: 'g',
      preparation: null,
      isOptional: false,
      substitutes: [],
      notes: null
    }
  ],
  utensils: ['Olla'],
  guidance: {
    appliances: ['Fogón'],
    parallelTasks: [],
    tipsAndVariations: ['Añade comino.'],
    batchCookingWarning: null
  },
  instructionsByLevel: {
    basic: [STEP],
    intermediate: [{ ...STEP, instruction: 'Cuece las lentejas a fuego suave.' }],
    expert: [{ ...STEP, instruction: 'Cuece a hervor suave hasta que estén tiernas.' }]
  },
  nutrition: { calories: 420, protein: 24, carbs: 60, fat: 8, fiber: 14 },
  storage: {
    method: 'Refrigerar',
    duration: '3 días',
    reheatingInstructions: 'Calentar hasta que esté humeante.',
    container: 'Recipiente hermético',
    freezingPossible: true,
    freezingDuration: '3 meses'
  },
  tags: ['vegetariana']
};
