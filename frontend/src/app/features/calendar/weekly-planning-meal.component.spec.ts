import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { CalendarService } from '../../core/services/calendar.service';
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
      'updateMeal'
    ]);
    calendar.getMealById.and.returnValue(of(MEAL));
    calendar.updateMeal.and.returnValue(of({ id: MEAL.id } as Meal));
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

    expect(calendar.updateMeal).toHaveBeenCalledOnceWith('meal-1', {
      recipeId: null,
      customMeal: 'Lentejas con verduras',
      time: '19:45',
      servings: 4,
      notes: 'Lentejas, zanahoria y comino'
    });
    expect(component.editing()).toBeFalse();
    expect(toast.success).toHaveBeenCalled();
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

  it('opens the shared replan route with this meal preselected and its week', () => {
    component.replan();

    expect(navigate).toHaveBeenCalledOnceWith(['/calendar/planning/replan'], {
      queryParams: {
        startDate: '2026-11-30',
        endDate: '2026-12-06',
        mealIds: 'meal-1',
        returnUrl: '/calendar/planning/meals/meal-1'
      }
    });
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
