import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { AiService } from '../../core/services/ai.service';
import { CalendarService } from '../../core/services/calendar.service';
import { HouseholdService } from '../../core/services/household.service';
import { I18nService } from '../../core/services/i18n.service';
import { RecipeService } from '../../core/services/recipe.service';
import { ToastService } from '../../core/services/toast.service';
import type { CalendarMeal, Meal } from '../../shared/models/calendar.model';
import { PlanningNavigationService } from './planning-navigation';
import { WeeklyPlanningMealComponent } from './weekly-planning-meal.component';

const MEAL: CalendarMeal = {
  id: 'meal-1',
  date: '2026-11-30',
  mealType: 'dinner',
  title: 'Lentejas',
  time: '20:30',
  servings: 3,
  notes: 'Ingredientes: lentejas, zanahoria',
  recipeSnapshot: {
    name: 'Lentejas',
    description: 'Un guiso cálido de lentejas y verduras.',
    difficulty: 'easy',
    cuisine: 'Mediterránea',
    totalTime: 50,
    prepTime: 10,
    cookTime: 40,
    restTime: 5,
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
      appliances: [],
      parallelTasks: [],
      tipsAndVariations: [],
      batchCookingWarning: null
    },
    instructionsByLevel: {
      basic: [
        {
          stepNumber: 1,
          instruction: 'Lava las lentejas.',
          duration: 2,
          temperature: null,
          timerRequired: false,
          timerDuration: null,
          tips: null,
          warning: null,
          illustration: null
        }
      ],
      intermediate: [
        {
          stepNumber: 1,
          instruction: 'Lava las lentejas y reserva.',
          duration: 2,
          temperature: null,
          timerRequired: false,
          timerDuration: null,
          tips: null,
          warning: null,
          illustration: null
        }
      ],
      expert: [
        {
          stepNumber: 1,
          instruction: 'Enjuaga y selecciona las lentejas.',
          duration: 2,
          temperature: null,
          timerRequired: false,
          timerDuration: null,
          tips: null,
          warning: null,
          illustration: null
        }
      ]
    },
    nutrition: { calories: 420, protein: 25, carbs: 55, fat: 10, fiber: 12 },
    storage: {
      method: 'Refrigerar',
      duration: '3 días',
      reheatingInstructions: null,
      container: null,
      freezingPossible: true,
      freezingDuration: '3 meses'
    },
    tags: []
  },
  completed: false
};

describe('WeeklyPlanningMealComponent', () => {
  let fixture: ComponentFixture<WeeklyPlanningMealComponent>;
  let component: WeeklyPlanningMealComponent;
  let calendar: jasmine.SpyObj<CalendarService>;
  let navigate: jasmine.Spy;
  let toast: jasmine.SpyObj<ToastService>;
  let planningNavigation: jasmine.SpyObj<PlanningNavigationService>;

  beforeEach(async () => {
    calendar = jasmine.createSpyObj<CalendarService>('CalendarService', [
      'getMealById',
      'updateMeal',
      'getMealsForRange',
      'replaceSelectedMeals',
      'goals'
    ]);
    calendar.getMealById.and.returnValue(of(MEAL));
    calendar.updateMeal.and.returnValue(of({ success: true, data: { id: MEAL.id } as Meal }));
    calendar.getMealsForRange.and.returnValue(of([MEAL]));
    calendar.replaceSelectedMeals.and.returnValue(of(true));
    (calendar.goals as jasmine.Spy).and.returnValue(null);
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));
    toast = jasmine.createSpyObj<ToastService>('ToastService', ['success', 'error']);
    planningNavigation = jasmine.createSpyObj<PlanningNavigationService>(
      'PlanningNavigationService',
      ['consumeInterruptedOperation']
    );
    planningNavigation.consumeInterruptedOperation.and.returnValue(false);

    await TestBed.configureTestingModule({
      imports: [WeeklyPlanningMealComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(convertToParamMap({ mealId: 'meal-1' })) }
        },
        { provide: CalendarService, useValue: calendar },
        {
          provide: HouseholdService,
          useValue: {
            ensureHousehold: jasmine.createSpy('ensureHousehold'),
            household: () => ({ members: [] }),
            activeHouseholdId: () => 'household-1',
            contextRevision: () => 0
          }
        },
        {
          provide: AiService,
          useValue: jasmine.createSpyObj<AiService>('AiService', ['replaceMeal'])
        },
        { provide: RecipeService, useValue: { getRecipe: () => of(null) } },
        { provide: I18nService, useValue: { t: (key: string) => key, changeTick: () => 0 } },
        { provide: ToastService, useValue: toast },
        { provide: PlanningNavigationService, useValue: planningNavigation }
      ]
    }).compileComponents();

    navigate = spyOn(TestBed.inject(Router), 'navigate').and.returnValue(Promise.resolve(true));

    fixture = TestBed.createComponent(WeeklyPlanningMealComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('shows meal details and saves manual edits to the same calendar meal', () => {
    expect(fixture.nativeElement.textContent).toContain('Lentejas');
    expect(fixture.nativeElement.textContent).toContain('Ingredientes: lentejas, zanahoria');

    component.beginEdit();
    component.editName = 'Lentejas con verduras';
    component.editTime = '19:45';
    component.editServings = 4;
    component.editNotes = 'Lentejas, zanahoria y comino';
    component.saveEdits();

    expect(calendar.updateMeal).toHaveBeenCalledOnceWith(
      'meal-1',
      jasmine.objectContaining({
        recipeId: null,
        customMeal: 'Lentejas con verduras',
        time: '19:45',
        servings: 4,
        notes: 'Lentejas, zanahoria y comino',
        recipeSnapshot: jasmine.objectContaining({
          name: 'Lentejas con verduras',
          description: 'Un guiso cálido de lentejas y verduras.',
          difficulty: 'easy',
          instructionsByLevel: jasmine.objectContaining({
            basic: jasmine.arrayContaining([
              jasmine.objectContaining({ instruction: 'Lava las lentejas.' })
            ]),
            intermediate: jasmine.arrayContaining([
              jasmine.objectContaining({ instruction: 'Lava las lentejas y reserva.' })
            ]),
            expert: jasmine.arrayContaining([
              jasmine.objectContaining({ instruction: 'Enjuaga y selecciona las lentejas.' })
            ])
          })
        })
      })
    );
    expect(component.editing()).toBeFalse();
    expect(toast.success).toHaveBeenCalled();
  });

  it('keeps an inherited recipe link when its details could not be loaded', () => {
    component.meal.set({ ...MEAL, recipeId: 'recipe-legacy', recipeSnapshot: null });
    component.recipe.set(null);
    component.beginEdit();
    component.editName = 'Plato heredado renombrado';

    component.saveEdits();

    const update = calendar.updateMeal.calls.mostRecent().args[1];
    expect(update).toEqual(
      jasmine.objectContaining({ customMeal: 'Plato heredado renombrado', servings: 3 })
    );
    expect(update.recipeId).toBeUndefined();
    expect(update.recipeSnapshot).toBeUndefined();
  });

  it('offers explicit AI recipe generation when no recipe exists without mutating on open', () => {
    fixture.destroy();
    calendar.getMealById.and.returnValue(of({ ...MEAL, recipeId: null, recipeSnapshot: null }));
    fixture = TestBed.createComponent(WeeklyPlanningMealComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(
      'calendar.planning.detail.recipe_unavailable'
    );
    expect(calendar.updateMeal).not.toHaveBeenCalled();
    const generateButton = fixture.nativeElement.querySelector(
      '[data-test="planning-detail-replan-missing"]'
    ) as HTMLButtonElement;
    expect(generateButton).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-test="planning-detail-replan"]')).toBeNull();

    generateButton.click();
    fixture.detectChanges();

    expect(component.isReplanModalOpen()).toBeTrue();
    expect(
      fixture.nativeElement.querySelector('[data-test="calendar-replan-modal"]')
    ).not.toBeNull();
    expect(calendar.updateMeal).not.toHaveBeenCalled();
  });

  it('keeps the complete recipe detail mounted while its content is edited inline', () => {
    component.beginEdit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-recipe-detail-view')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.planning-detail__editor')).toBeNull();
    expect(
      fixture.nativeElement.querySelector('[data-test="recipe-description-input"]')
    ).not.toBeNull();
    expect(
      fixture.nativeElement.querySelector('[data-test="recipe-detail-level-basic"]')
    ).not.toBeNull();
  });

  it('moves recipe section tabs with keyboard arrows while embedded in planning', () => {
    const preparation = fixture.nativeElement.querySelector(
      '[data-test="recipe-detail-tab-preparation"]'
    ) as HTMLButtonElement;
    const ingredients = fixture.nativeElement.querySelector(
      '[data-test="recipe-detail-tab-ingredients"]'
    ) as HTMLButtonElement;
    preparation.focus();
    preparation.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();

    expect(component.detailSection).toBe('ingredients');
    expect(document.activeElement).toBe(ingredients);
    expect(ingredients.getAttribute('aria-selected')).toBe('true');
  });

  it('discards recipe edits without mutating the displayed recipe when cancelled', () => {
    component.beginEdit();
    fixture.detectChanges();
    const description = fixture.nativeElement.querySelector(
      '[data-test="recipe-description-input"]'
    ) as HTMLTextAreaElement;
    description.value = 'Cambio que se cancela';
    description.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(component.recipe()?.description).toBe('Un guiso cálido de lentejas y verduras.');
    component.cancelEdit();
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[data-test="recipe-description-input"]')
    ).toBeNull();
    expect(component.recipe()?.description).toBe('Un guiso cálido de lentejas y verduras.');
  });

  it('edits recipe difficulty, ingredients and steps in place and persists the full snapshot', async () => {
    component.beginEdit();
    fixture.detectChanges();
    const difficulty = fixture.nativeElement.querySelector(
      '[data-test="recipe-difficulty-input"]'
    ) as HTMLElement;
    difficulty.querySelector('button')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const options = fixture.nativeElement.querySelectorAll(
      '[role="option"]'
    ) as NodeListOf<HTMLElement>;
    const hardOption = Array.from(options).find(
      (option) => option.textContent?.trim() === TestBed.inject(I18nService).t('recipes.dificil')
    )!;
    hardOption.click();
    const ingredient = fixture.nativeElement.querySelector(
      '[data-test="recipe-ingredient-name-0"]'
    ) as HTMLInputElement;
    ingredient.value = 'Lentejas pardinas';
    ingredient.dispatchEvent(new Event('input'));
    const instruction = fixture.nativeElement.querySelector(
      '[data-test="recipe-step-instruction-0"]'
    ) as HTMLTextAreaElement;
    instruction.value = 'Enjuaga las lentejas pardinas.';
    instruction.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(component.editRecipe()?.difficulty).toBe('hard');
    expect(component.editRecipe()?.ingredients[0]?.name).toBe('Lentejas pardinas');
    expect(component.editRecipe()?.instructionsByLevel?.intermediate[0]?.instruction).toBe(
      'Enjuaga las lentejas pardinas.'
    );
    component.saveEdits();

    const update = calendar.updateMeal.calls.mostRecent().args[1];
    expect(update.recipeSnapshot).toEqual(
      jasmine.objectContaining({
        difficulty: 'hard',
        ingredients: jasmine.arrayContaining([
          jasmine.objectContaining({ name: 'Lentejas pardinas' })
        ]),
        instructionsByLevel: jasmine.objectContaining({
          intermediate: jasmine.arrayContaining([
            jasmine.objectContaining({ instruction: 'Enjuaga las lentejas pardinas.' })
          ])
        })
      })
    );
  });

  it('announces and clears a generation interrupted before this detail was restored', () => {
    fixture.destroy();
    planningNavigation.consumeInterruptedOperation.and.returnValue(true);
    fixture = TestBed.createComponent(WeeklyPlanningMealComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();

    expect(planningNavigation.consumeInterruptedOperation).toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('calendar.planning.interrupted');
  });

  it('opens the shared replan chat modal on this detail without navigating away', () => {
    component.replan();
    fixture.detectChanges();

    expect(component.isReplanModalOpen()).toBeTrue();
    expect(navigate).not.toHaveBeenCalled();
    expect(
      fixture.nativeElement.querySelector('[data-test="calendar-replan-modal"]')
    ).not.toBeNull();
    expect(calendar.getMealsForRange).toHaveBeenCalledOnceWith('2026-11-30', '2026-12-06');
    expect(
      (fixture.nativeElement.querySelector('[data-test="replan-meal-meal-1"]') as HTMLInputElement)
        .checked
    ).toBeTrue();
  });

  it('releases the editor and shows an error when a manual save fails', () => {
    calendar.updateMeal.and.returnValue(throwError(() => new Error('synthetic failure')));
    component.beginEdit();
    component.editName = 'Lentejas distintas';

    component.saveEdits();

    expect(component.saving()).toBeFalse();
    expect(component.saveFailed()).toBeTrue();
    expect(component.editing()).toBeTrue();
  });

  it('does not offer or open an AI replan for an already completed meal', () => {
    component.meal.set({ ...MEAL, completed: true });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.planning-detail__button--primary')).toBeNull();
    component.replan();
    expect(navigate).not.toHaveBeenCalled();
  });
});
