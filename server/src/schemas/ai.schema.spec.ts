import { describe, expect, it } from 'vitest';
import {
  createAiConfigSchema,
  generateRecipeSchema,
  mealReplacementCandidateSchema,
  replaceMealSchema,
  AI_CONFIG_DEFAULT_MAX_TOKENS,
  AI_CONFIG_MAX_TIMEOUT_MS,
  testConnectionSchema
} from './ai.schema.js';

const config = (timeout: number) => ({
  name: 'Prueba IA',
  baseUrl: 'https://example.test/v1',
  apiKey: 'synthetic-key',
  model: 'gpt-5',
  timeout
});

describe('createAiConfigSchema timeout', () => {
  it('removes the product ceiling and keeps only Node timer technical range', () => {
    expect(AI_CONFIG_MAX_TIMEOUT_MS).toBe(2_147_483_647);
    expect(createAiConfigSchema.safeParse(config(AI_CONFIG_MAX_TIMEOUT_MS)).success).toBe(true);
    expect(createAiConfigSchema.safeParse(config(AI_CONFIG_MAX_TIMEOUT_MS + 1)).success).toBe(
      false
    );
    expect(
      testConnectionSchema.safeParse({
        configId: 'synthetic-config',
        timeout: AI_CONFIG_MAX_TIMEOUT_MS
      }).success
    ).toBe(true);
    expect(
      testConnectionSchema.safeParse({
        configId: 'synthetic-config',
        timeout: AI_CONFIG_MAX_TIMEOUT_MS + 1
      }).success
    ).toBe(false);
  });

  it('requires a positive integer when supplied and defaults omitted config timeouts to 30 seconds', () => {
    for (const timeout of [0, -1, 1.5]) {
      expect(createAiConfigSchema.safeParse(config(timeout)).success).toBe(false);
    }

    const { timeout: _timeout, ...withoutTimeout } = config(30_000);
    expect(createAiConfigSchema.parse(withoutTimeout).timeout).toBe(30_000);
  });
});

describe('createAiConfigSchema recipe output budget', () => {
  it('defaults a new config to the full supported token budget without overriding supplied values', () => {
    expect(AI_CONFIG_DEFAULT_MAX_TOKENS).toBe(4096);
    expect(createAiConfigSchema.parse(config(30_000)).maxTokens).toBe(4096);
    expect(createAiConfigSchema.parse({ ...config(30_000), maxTokens: 1200 }).maxTokens).toBe(1200);
  });
});

describe('createAiConfigSchema API key', () => {
  it('rejects whitespace-only keys without trimming a valid provider key', () => {
    expect(createAiConfigSchema.safeParse({ ...config(30_000), apiKey: '   ' }).success).toBe(
      false
    );

    const keyWithIntentionalWhitespace = ' synthetic-key ';
    expect(
      createAiConfigSchema.parse({ ...config(30_000), apiKey: keyWithIntentionalWhitespace }).apiKey
    ).toBe(keyWithIntentionalWhitespace);
  });
});

describe('generateRecipeSchema servings', () => {
  it('does not silently cap a household recipe at the old 20-serving limit', () => {
    const parsed = generateRecipeSchema.parse({
      ingredients: [{ id: 'rice', name: 'arroz', quantity: 1, unit: 'kg' }],
      servings: 27
    });

    expect(parsed.servings).toBe(27);
  });

  it('carries household member selections and ephemeral guest preferences', () => {
    const parsed = generateRecipeSchema.parse({
      ingredients: [{ id: 'rice', name: 'arroz', quantity: 1, unit: 'kg' }],
      householdMemberIds: ['membership-a'],
      guests: [{ allergies: ['cacahuete'], likes: ['calabacín'] }]
    });

    expect(parsed.householdMemberIds).toEqual(['membership-a']);
    expect(parsed.guests).toMatchObject([{ allergies: ['cacahuete'], likes: ['calabacín'] }]);
  });

  it('bounds participant selections and does not accept identifying guest properties', () => {
    const base = {
      ingredients: [{ id: 'rice', name: 'arroz', quantity: 1, unit: 'kg' }]
    };
    expect(
      generateRecipeSchema.safeParse({ ...base, householdMemberIds: Array(51).fill('member') })
        .success
    ).toBe(false);
    expect(
      generateRecipeSchema.safeParse({ ...base, guests: [{ name: 'Invitada' }] }).success
    ).toBe(false);
    expect(generateRecipeSchema.safeParse({ ...base, guests: Array(9).fill({}) }).success).toBe(
      false
    );
  });
});

describe('weekly plan date range', () => {
  it.each([
    ['2026-09-14', '2026-09-14', true],
    ['2026-09-01', '2026-10-01', true],
    ['2026-09-01', '2026-10-02', false],
    ['2026-09-14', '2026-09-13', false],
    ['2026-13-40', '2026-13-41', false]
  ])('from %s to %s is accepted: %s', async (startDate, endDate, accepted) => {
    const { applyWeeklyPlanSchema, generateWeeklyPlanSchema } = await import('./ai.schema.js');
    const request = { startDate, endDate, goals: { types: ['balanced'] } };

    expect(generateWeeklyPlanSchema.safeParse(request).success).toBe(accepted);
    expect(applyWeeklyPlanSchema.safeParse({ ...request, plan: {} }).success).toBe(accepted);
  });
});

describe('generateWeeklyPlanSchema participants', () => {
  const base = {
    startDate: '2026-10-05',
    endDate: '2026-10-11',
    goals: { type: 'balanced' }
  };

  it('accepts ephemeral guests and household member selections', async () => {
    const { generateWeeklyPlanSchema } = await import('./ai.schema.js');
    const parsed = generateWeeklyPlanSchema.parse({
      ...base,
      householdMemberIds: ['membership-a'],
      guests: [{ allergies: ['huevo'], dislikes: ['picante'] }]
    });

    expect(parsed.householdMemberIds).toEqual(['membership-a']);
    expect(parsed.guests[0].allergies).toEqual(['huevo']);
  });

  it('rejects client-supplied household preferences instead of treating them as member profiles', async () => {
    const { generateWeeklyPlanSchema } = await import('./ai.schema.js');
    const parsed = generateWeeklyPlanSchema.safeParse({
      ...base,
      householdPreferences: {
        likes: ['forged-household-like'],
        dislikes: [],
        allergies: ['forged-household-allergy']
      }
    });

    expect(parsed.success).toBe(false);
  });
});

describe('replaceMealSchema guests', () => {
  const guest = {
    allergies: ['cacahuetes'],
    intolerances: ['lactosa'],
    diets: ['vegetariana'],
    likes: ['calabacín'],
    dislikes: ['cilantro'],
    notes: 'No muy picante'
  };

  it('accepts multiple ephemeral guest preference profiles', () => {
    const parsed = replaceMealSchema.parse({ mealId: 'meal-1', guests: [guest, guest] });
    expect(parsed.guests).toHaveLength(2);
    expect(parsed.guests[0].allergies).toEqual(['cacahuetes']);
  });

  it('rejects guest names and other identifying fields', () => {
    expect(
      replaceMealSchema.safeParse({ mealId: 'meal-1', guests: [{ ...guest, name: 'Ana' }] }).success
    ).toBe(false);
  });

  it('bounds guest count but accepts complete long natural-language preference text', () => {
    const longText = 'Preferencia culinaria. '.repeat(150).trim();
    expect(
      replaceMealSchema.safeParse({ mealId: 'meal-1', guests: Array(9).fill(guest) }).success
    ).toBe(false);
    const parsed = replaceMealSchema.parse({
      mealId: 'meal-1',
      guests: [
        {
          allergies: [longText],
          intolerances: [longText],
          diets: [longText],
          likes: [longText],
          dislikes: [longText],
          notes: longText
        }
      ],
      goals: { types: ['custom'], customInstructions: longText }
    });
    expect(parsed.guests[0]).toMatchObject({
      allergies: [longText],
      intolerances: [longText],
      diets: [longText],
      likes: [longText],
      dislikes: [longText],
      notes: longText
    });
    expect(parsed.goals?.customInstructions).toBe(longText);
  });

  it('accepts selected household members and plural or custom planning goals', () => {
    const parsed = replaceMealSchema.parse({
      mealId: 'meal-1',
      householdMemberIds: ['member-a'],
      goals: {
        types: ['weight-loss', 'custom'],
        caloriesTarget: 1700,
        customInstructions: 'Prioriza legumbres y verduras.'
      }
    });

    expect(parsed.householdMemberIds).toEqual(['member-a']);
    expect(parsed.goals).toMatchObject({
      types: ['weight-loss', 'custom'],
      caloriesTarget: 1700,
      customInstructions: 'Prioriza legumbres y verduras.'
    });
  });

  it('rejects invalid member selections and custom goals without instructions', () => {
    expect(
      replaceMealSchema.safeParse({
        mealId: 'meal-1',
        householdMemberIds: Array(51).fill('member-a')
      }).success
    ).toBe(false);
    expect(
      replaceMealSchema.safeParse({ mealId: 'meal-1', goals: { types: ['custom'] } }).success
    ).toBe(false);
  });
});

describe('complete meal replacement contract', () => {
  const step = {
    stepNumber: 1,
    instruction: 'Sofríe las verduras hasta que estén tiernas.',
    duration: 8,
    temperature: null,
    timerRequired: true,
    timerDuration: 8,
    tips: 'Remueve de vez en cuando.',
    warning: null,
    illustration: null
  };
  const recipe = {
    name: 'Arroz de verduras',
    description: 'Un plato sencillo y completo.',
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
        name: 'arroz',
        quantity: 80,
        unit: 'g',
        preparation: null,
        isOptional: false,
        substitutes: [],
        notes: null
      }
    ],
    utensils: ['Cazuela'],
    guidance: {
      appliances: ['Fogón'],
      parallelTasks: [],
      tipsAndVariations: ['Añade perejil al final.'],
      batchCookingWarning: null
    },
    instructionsByLevel: {
      basic: [step],
      intermediate: [step],
      expert: [step]
    },
    nutrition: { calories: 420, protein: 10, carbs: 72, fat: 8, fiber: 5 },
    storage: {
      method: 'Refrigerar',
      duration: '2 días',
      reheatingInstructions: 'Calentar hasta que esté humeante.',
      container: 'Recipiente hermético',
      freezingPossible: true,
      freezingDuration: '1 mes'
    },
    tags: ['vegetariana']
  } as const;

  it('accepts a complete canonical recipe draft and optional current recipe for chat refinement', () => {
    expect(mealReplacementCandidateSchema.safeParse({ safe: true, recipe }).success).toBe(true);
    expect(
      replaceMealSchema.safeParse({
        mealId: 'meal-1',
        currentRecipe: recipe,
        feedback: 'Más suave'
      }).success
    ).toBe(true);
  });

  it('preserves long free-text fields in a structurally valid recipe', () => {
    const longText = 'x'.repeat(2_501);
    const result = mealReplacementCandidateSchema.safeParse({
      safe: true,
      recipe: {
        ...recipe,
        name: longText,
        description: longText,
        ingredients: [{ ...recipe.ingredients[0], name: longText }]
      }
    });
    expect(result.success).toBe(true);
  });
});
