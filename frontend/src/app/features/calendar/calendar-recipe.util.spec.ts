import type { AIRecipeResponse } from '../../shared/models/ai-config.model';
import type { Recipe } from '../../shared/models/recipe.model';
import {
  isCompleteRecipeSnapshot,
  recipeFromSnapshot,
  recipeSnapshotFromRecipe
} from './calendar-recipe.util';

const STEP = {
  stepNumber: 1,
  instruction: 'Cuece las lentejas.',
  duration: 20,
  temperature: null,
  timerRequired: true,
  timerDuration: 20,
  tips: 'Remueve a menudo.',
  warning: null,
  illustration: null
};

const SNAPSHOT: AIRecipeResponse = {
  name: 'Lentejas',
  description: 'Guiso de lentejas con verduras.',
  difficulty: 'easy',
  cuisine: 'Mediterránea',
  totalTime: 30,
  prepTime: 10,
  cookTime: 20,
  restTime: null,
  baseServings: 1,
  calories: 420,
  ingredients: [
    {
      name: 'Lentejas',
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
    tipsAndVariations: [],
    batchCookingWarning: null
  },
  instructionsByLevel: {
    basic: [STEP],
    intermediate: [{ ...STEP, instruction: 'Sofríe y cuece las lentejas.' }],
    expert: [{ ...STEP, instruction: 'Controla el hervor y la textura.' }]
  },
  nutrition: { calories: 420, protein: 24, carbs: 60, fat: 8, fiber: 14 },
  storage: {
    method: 'Refrigerar',
    duration: '3 días',
    reheatingInstructions: null,
    container: 'Recipiente hermético',
    freezingPossible: false,
    freezingDuration: null
  },
  tags: ['vegetariana']
};

function recipeFixture(): Recipe {
  return {
    id: 'recipe-1',
    name: SNAPSHOT.name,
    description: SNAPSHOT.description,
    difficulty: SNAPSHOT.difficulty,
    cuisine: SNAPSHOT.cuisine,
    mealType: ['dinner'],
    totalTime: SNAPSHOT.totalTime,
    prepTime: SNAPSHOT.prepTime,
    cookTime: SNAPSHOT.cookTime,
    restTime: SNAPSHOT.restTime,
    servings: 2,
    calories: SNAPSHOT.calories,
    ingredients: [{ ...SNAPSHOT.ingredients[0]!, quantity: 200 }],
    utensils: [...SNAPSHOT.utensils],
    guidance: { ...SNAPSHOT.guidance },
    instructionsByLevel: {
      basic: SNAPSHOT.instructionsByLevel.basic.map((step) => ({ ...step })),
      intermediate: SNAPSHOT.instructionsByLevel.intermediate.map((step) => ({ ...step })),
      expert: SNAPSHOT.instructionsByLevel.expert.map((step) => ({ ...step }))
    },
    nutrition: { ...SNAPSHOT.nutrition! },
    storage: { ...SNAPSHOT.storage! },
    author: 'ai',
    timesCooked: 0,
    tags: [...SNAPSHOT.tags],
    isFavorite: false,
    isPublic: false,
    createdAt: new Date(0),
    updatedAt: new Date(0)
  };
}

describe('calendar recipe snapshot mapping', () => {
  it('accepts a complete canonical recipe snapshot', () => {
    expect(isCompleteRecipeSnapshot(SNAPSHOT)).toBeTrue();
    expect(recipeFromSnapshot(SNAPSHOT, 'meal-1', 'dinner')).toEqual(
      jasmine.objectContaining({
        id: 'meal-1',
        name: 'Lentejas',
        difficulty: 'easy',
        mealType: ['dinner'],
        instructionsByLevel: jasmine.objectContaining({
          expert: jasmine.arrayContaining([
            jasmine.objectContaining({ instruction: 'Controla el hervor y la textura.' })
          ])
        })
      })
    );
  });

  it('rejects blank and incomplete snapshots before mapping their nested fields', () => {
    expect(isCompleteRecipeSnapshot({ ...SNAPSHOT, name: '  ' })).toBeFalse();
    expect(recipeFromSnapshot({ ...SNAPSHOT, description: '' }, 'meal-1', 'dinner')).toBeNull();
    expect(
      recipeFromSnapshot(
        {
          ...SNAPSHOT,
          instructionsByLevel: { ...SNAPSHOT.instructionsByLevel, expert: [] }
        },
        'meal-1',
        'dinner'
      )
    ).toBeNull();
    expect(recipeFromSnapshot({ ...SNAPSHOT, ingredients: [null] }, 'meal-1', 'dinner')).toBeNull();
  });

  it('normalizes and scales a full editable recipe snapshot to one serving', () => {
    const snapshot = recipeSnapshotFromRecipe(recipeFixture());

    expect(isCompleteRecipeSnapshot(snapshot)).toBeTrue();
    expect(snapshot).toEqual(
      jasmine.objectContaining({
        name: 'Lentejas',
        baseServings: 1,
        ingredients: jasmine.arrayContaining([jasmine.objectContaining({ quantity: 100 })]),
        instructionsByLevel: jasmine.objectContaining({
          basic: jasmine.arrayContaining([
            jasmine.objectContaining({ instruction: 'Cuece las lentejas.', timerDuration: 20 })
          ])
        }),
        storage: jasmine.objectContaining({ method: 'Refrigerar', duration: '3 días' })
      })
    );
  });
});
