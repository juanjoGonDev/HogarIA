import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { AiService } from '../../core/services/ai.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { I18nService } from '../../core/services/i18n.service';
import { ToastService } from '../../core/services/toast.service';
import type { AIRecipeResponse } from '../../shared/models/ai-config.model';
import type { WeeklyPlanProposalMeal } from './weekly-planning.state';
import { WeeklyPlanProposalMealComponent } from './weekly-plan-proposal-meal.component';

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

const RECIPE: AIRecipeResponse = {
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

describe('WeeklyPlanProposalMealComponent', () => {
  let fixture: ComponentFixture<WeeklyPlanProposalMealComponent>;
  let ai: jasmine.SpyObj<AiService>;
  let meal: WeeklyPlanProposalMeal;

  beforeEach(async () => {
    ai = jasmine.createSpyObj<AiService>('AiService', ['generateRecipe', 'improveRecipe']);
    ai.generateRecipe.and.returnValue(of(RECIPE));
    ai.improveRecipe.and.returnValue(
      of({ proposal: { ...RECIPE, name: 'Lentejas con más verduras' }, patch: {}, scopes: [] })
    );
    meal = { name: 'Lentejas', ingredients: ['lentejas', 'zanahoria'], time: 35 };

    await TestBed.configureTestingModule({
      imports: [WeeklyPlanProposalMealComponent],
      providers: [
        { provide: AiService, useValue: ai },
        { provide: I18nService, useValue: { t: (key: string) => key, changeTick: () => 0 } },
        { provide: ConfirmService, useValue: { confirm: () => Promise.resolve(true) } },
        {
          provide: ToastService,
          useValue: jasmine.createSpyObj('ToastService', ['success', 'error'])
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(WeeklyPlanProposalMealComponent);
    fixture.componentRef.setInput('meal', meal);
    fixture.componentRef.setInput('mealType', 'lunch');
    fixture.componentRef.setInput('date', '2026-11-30');
    fixture.componentRef.setInput('householdMemberIds', ['member-a']);
    fixture.detectChanges();
  });

  it('keeps the proposal read-only in the list and loads its complete recipe only when opened', () => {
    expect(
      fixture.nativeElement.querySelector('[data-test="planning-proposal-name"]')?.textContent
    ).toContain('Lentejas');
    expect(fixture.nativeElement.querySelector('[data-test="recipe-name-input"]')).toBeNull();

    (
      fixture.nativeElement.querySelector('[data-test="proposal-meal-open"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    expect(ai.generateRecipe).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ recipeName: 'Lentejas', householdMemberIds: ['member-a'] })
    );
    expect(fixture.nativeElement.querySelector('[data-test="recipe-full-detail"]')).not.toBeNull();
    expect(meal.recipe?.instructionsByLevel.expert[0]?.instruction).toContain('hervor suave');
  });

  it('edits the full recipe without replacing the proposal view', () => {
    (
      fixture.nativeElement.querySelector('[data-test="proposal-meal-open"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    (
      fixture.nativeElement.querySelector('[data-test="proposal-meal-edit"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    const nameInput = fixture.nativeElement.querySelector(
      '[data-test="recipe-name-input"]'
    ) as HTMLInputElement;
    nameInput.value = 'Lentejas editadas';
    nameInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (
      fixture.nativeElement.querySelector('[data-test="proposal-meal-save"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('[data-test="planning-proposal-name"]')?.textContent
    ).toContain('Lentejas editadas');
    expect(meal.recipe?.name).toBe('Lentejas editadas');
  });

  it('opens the AI chat in a modal and applies its full recipe draft explicitly', () => {
    meal.recipe = RECIPE;
    fixture.detectChanges();
    (
      fixture.nativeElement.querySelector('[data-test="proposal-meal-open"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    (
      fixture.nativeElement.querySelector('[data-test="proposal-meal-chat"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-test="proposal-chat-modal"]')).not.toBeNull();

    const feedback = fixture.nativeElement.querySelector(
      '[data-test="proposal-chat-feedback"]'
    ) as HTMLTextAreaElement;
    feedback.value = 'Añade más verduras.';
    feedback.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (
      fixture.nativeElement.querySelector('[data-test="proposal-chat-send"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    expect(ai.improveRecipe).toHaveBeenCalled();
    expect(meal.recipe?.name).toBe('Lentejas completas');

    (
      fixture.nativeElement.querySelector('[data-test="proposal-chat-apply"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    expect(meal.recipe?.name).toBe('Lentejas con más verduras');
    expect(fixture.nativeElement.querySelector('[data-test="proposal-chat-modal"]')).toBeNull();
  });
});
