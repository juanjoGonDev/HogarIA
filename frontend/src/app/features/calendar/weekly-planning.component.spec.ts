import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { AiService } from '../../core/services/ai.service';
import { CalendarService } from '../../core/services/calendar.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { HouseholdService } from '../../core/services/household.service';
import { I18nService } from '../../core/services/i18n.service';
import { PantryService } from '../../core/services/pantry.service';
import { TasteProfileService } from '../../core/services/taste-profile.service';
import { ToastService } from '../../core/services/toast.service';
import type { CalendarMeal } from '../../shared/models/calendar.model';
import { PlanningNavigationService } from './planning-navigation';
import { PROPOSAL_RECIPE } from './weekly-plan-proposal.fixture.spec';
import { clearWeeklyPlanningState, readWeeklyPlanningState } from './weekly-planning.state';
import { WeeklyPlanningComponent } from './weekly-planning.component';

const PROPOSAL = {
  days: [
    {
      date: '2026-11-30',
      meals: {
        lunch: { name: 'Lentejas', ingredients: ['lentejas', 'zanahoria'], time: 35 }
      },
      totalCalories: 520
    }
  ],
  shoppingList: ['lentejas']
};

const MEALS: CalendarMeal[] = [
  {
    id: 'meal-a',
    date: '2026-11-30',
    mealType: 'lunch',
    title: 'Pasta',
    servings: 2,
    completed: false
  },
  {
    id: 'meal-b',
    date: '2026-12-01',
    mealType: 'dinner',
    title: 'Sopa',
    servings: 3,
    completed: false
  },
  {
    id: 'meal-done',
    date: '2026-12-02',
    mealType: 'lunch',
    title: 'Arroz',
    servings: 2,
    completed: true
  }
];

describe('WeeklyPlanningComponent', () => {
  let fixture: ComponentFixture<WeeklyPlanningComponent>;
  let component: WeeklyPlanningComponent;
  let calendar: jasmine.SpyObj<CalendarService>;
  let navigate: jasmine.Spy;
  let householdId: ReturnType<typeof signal<string | null>>;
  let household: ReturnType<typeof signal<unknown>>;
  let navigation: {
    begin: jasmine.Spy;
    finish: jasmine.Spy;
    consumeInterruptedOperation: jasmine.Spy;
  };
  let taste: {
    ensureLoaded: jasmine.Spy;
    isLoaded: ReturnType<typeof signal<boolean>>;
    taste: ReturnType<typeof signal<{ goals: string[]; goalNotes: string }>>;
    mealPlan: ReturnType<typeof signal<Record<string, boolean>>>;
  };
  let pantry: {
    loadCaducidades: jasmine.Spy;
    caducidades: ReturnType<typeof signal<Array<{ name: string; daysLeft: number | null }>>>;
  };

  async function setup(query: Record<string, string> = { startDate: '2026-11-30' }): Promise<void> {
    clearWeeklyPlanningState('home-a');
    householdId = signal<string | null>('home-a');
    const contextRevision = signal(0);
    household = signal({
      id: 'home-a',
      members: [
        { id: 'member-a', name: 'Persona A', isActive: true },
        { id: 'member-inactive', name: 'Persona B', isActive: false }
      ]
    });
    calendar = jasmine.createSpyObj<CalendarService>('CalendarService', [
      'getMealsForRange',
      'generateWeeklyPlanPreview',
      'applyWeeklyPlanDraft'
    ]);
    calendar.getMealsForRange.and.returnValue(of(MEALS));
    calendar.generateWeeklyPlanPreview.and.returnValue(of(PROPOSAL));
    calendar.applyWeeklyPlanDraft.and.returnValue(of({ created: 1, skipped: 0 }));
    Object.defineProperty(calendar, 'goals', { value: () => null });
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));
    navigation = {
      begin: jasmine.createSpy('begin'),
      finish: jasmine.createSpy('finish'),
      consumeInterruptedOperation: jasmine
        .createSpy('consumeInterruptedOperation')
        .and.returnValue(false)
    };
    taste = {
      ensureLoaded: jasmine.createSpy('ensureLoaded'),
      isLoaded: signal(true),
      taste: signal({ goals: ['weight-loss', 'custom'], goalNotes: 'Mucha verdura' }),
      mealPlan: signal({ breakfast: true, lunch: true, snack: true, dinner: true })
    };
    pantry = {
      loadCaducidades: jasmine.createSpy('loadCaducidades'),
      caducidades: signal([])
    };

    await TestBed.configureTestingModule({
      imports: [WeeklyPlanningComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(query) } }
        },
        { provide: CalendarService, useValue: calendar },
        {
          provide: HouseholdService,
          useValue: {
            ensureHousehold: jasmine.createSpy('ensureHousehold'),
            contextRevision: contextRevision.asReadonly(),
            switchingHousehold: signal(false),
            activeHouseholdId: householdId.asReadonly(),
            household: household.asReadonly()
          }
        },
        {
          provide: AiService,
          useValue: jasmine.createSpyObj<AiService>('AiService', ['replaceMeal'])
        },
        { provide: TasteProfileService, useValue: taste },
        { provide: PantryService, useValue: pantry },
        { provide: ConfirmService, useValue: { confirm: () => Promise.resolve(true) } },
        {
          provide: ToastService,
          useValue: jasmine.createSpyObj('ToastService', ['success', 'error'])
        },
        { provide: I18nService, useValue: { t: (key: string) => key, changeTick: () => 0 } },
        { provide: PlanningNavigationService, useValue: navigation }
      ]
    }).compileComponents();

    navigate = spyOn(TestBed.inject(Router), 'navigate').and.returnValue(Promise.resolve(true));

    fixture = TestBed.createComponent(WeeklyPlanningComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  beforeEach(async () => {
    await setup();
  });

  afterEach(() => clearWeeklyPlanningState('home-a'));

  it('preloads saved goals and restores the requested week and active household members', () => {
    expect(taste.ensureLoaded).toHaveBeenCalled();
    expect(pantry.loadCaducidades).toHaveBeenCalled();
    expect(component.weekStart).toBe('2026-11-30');
    expect(component.goalTypes).toEqual(['weight-loss', 'custom']);
    expect(component.customInstructions).toBe('Mucha verdura');
    expect(component.householdMemberIds).toEqual(['member-a']);
    expect(component.step()).toBe(1);
    expect(fixture.nativeElement.querySelector('[data-test="planning-step-setup"]')).not.toBeNull();
  });

  it('shows pantry items expiring within seven days as planning context', () => {
    pantry.caducidades.set([
      { name: 'Yogur', daysLeft: 2 },
      { name: 'Huevos', daysLeft: 7 },
      { name: 'Arroz', daysLeft: null },
      { name: 'Patata', daysLeft: 10 }
    ]);
    fixture.detectChanges();

    expect(component.caducanPronto()).toEqual(['Yogur', 'Huevos']);
    expect(fixture.nativeElement.querySelector('[data-test="gen-caducidades"]')).not.toBeNull();
  });

  it('keeps the generated plan transient until the explicit save action', () => {
    component.goalTypes = ['weight-loss'];
    component.caloriesTarget = 1800;
    component.householdMemberIds = ['member-a'];

    component.generateWeeklyPlan();
    fixture.detectChanges();

    expect(calendar.generateWeeklyPlanPreview).toHaveBeenCalledOnceWith({
      startDate: '2026-11-30',
      endDate: '2026-12-06',
      goals: { types: ['weight-loss'], caloriesTarget: 1800 },
      mealTypes: ['breakfast', 'lunch', 'snack', 'dinner'],
      householdMemberIds: ['member-a'],
      guests: []
    });
    expect(component.proposal()).toEqual(PROPOSAL);
    expect(component.step()).toBe(2);
    expect(
      fixture.nativeElement.querySelector('[data-test="planning-step-review"]')
    ).not.toBeNull();
    expect(calendar.applyWeeklyPlanDraft).not.toHaveBeenCalled();
    expect(navigation.begin).toHaveBeenCalledOnceWith('/calendar/planning');
    expect(navigation.finish).toHaveBeenCalled();
  });

  it('renders the generated proposal as a meal list, not as directly editable fields', () => {
    component.proposal.set(PROPOSAL);
    component.setStep(2);
    fixture.detectChanges();

    const review = fixture.nativeElement.querySelector('[data-test="planning-step-review"]');
    expect(review.querySelector('[data-test="planning-proposal-meal-lunch"]')).not.toBeNull();
    expect(review.querySelector('[data-test="planning-proposal-name"]')?.textContent).toContain(
      'Lentejas'
    );
    expect(review.querySelector('[data-test="proposal-meal-open"]')).not.toBeNull();
    component.selectAllProposalMeals();
    fixture.detectChanges();
    expect(
      (review.querySelector('[data-test="proposal-meal-select"]') as HTMLInputElement).checked
    ).toBeTrue();
    expect(review.querySelector('input:not([type="checkbox"]), textarea')).toBeNull();
  });

  it('removes selected proposals only from the transient draft after confirmation', async () => {
    component.proposal.set(PROPOSAL);
    component.setStep(2);
    component.selectedProposalMealIds = ['2026-11-30:lunch'];

    await component.removeSelectedProposalMeals();
    fixture.detectChanges();

    expect(component.proposalMealCount()).toBe(0);
    expect(component.proposal()?.shoppingList).toEqual([]);
    expect(calendar.applyWeeklyPlanDraft).not.toHaveBeenCalled();
    expect(component.canApply()).toBeFalse();
  });

  it('moves a meal to the adjacent day and swaps an occupied slot', () => {
    const twoDayProposal = {
      ...PROPOSAL,
      days: [
        ...PROPOSAL.days,
        {
          date: '2026-12-01',
          meals: {
            lunch: { name: 'Sopa', ingredients: ['calabacín'], time: 25 }
          },
          totalCalories: 400
        }
      ]
    };
    component.proposal.set(twoDayProposal);

    component.moveProposalMeal('2026-11-30', 'lunch', 1);

    expect(component.proposal()?.days[0]?.meals['lunch']?.name).toBe('Sopa');
    expect(component.proposal()?.days[1]?.meals['lunch']?.name).toBe('Lentejas');
  });

  it('updates one or several draft meals from the chat and restores them after a reload', () => {
    component.proposal.set({
      ...PROPOSAL,
      days: [
        {
          ...PROPOSAL.days[0]!,
          meals: {
            ...PROPOSAL.days[0]!.meals,
            dinner: { name: 'Sopa', ingredients: ['calabacín'], time: 25 }
          }
        }
      ]
    });
    component.setStep(2);
    component.selectAllProposalMeals();
    component.openProposalChat(component.selectedProposalMealIds);
    expect(component.proposalChatTargets.map(({ type }) => type)).toEqual(['lunch', 'dinner']);

    component.applyProposalChat([
      { date: '2026-11-30', type: 'lunch', recipe: PROPOSAL_RECIPE },
      { date: '2026-11-30', type: 'dinner', recipe: { ...PROPOSAL_RECIPE, name: 'Sopa nueva' } }
    ]);

    const saved = readWeeklyPlanningState('home-a')?.proposal;
    expect(saved?.days[0]?.meals['lunch']?.recipe).toEqual(PROPOSAL_RECIPE);
    expect(saved?.days[0]?.meals['dinner']?.name).toBe('Sopa nueva');
    expect(saved?.days[0]?.totalCalories).toBe(840);
    expect(saved?.shoppingList).toEqual(['lentejas']);
    expect(component.proposalChatTargets).toEqual([]);
    expect(calendar.applyWeeklyPlanDraft).not.toHaveBeenCalled();
  });

  it('drops generated days outside the requested range', () => {
    calendar.generateWeeklyPlanPreview.and.returnValue(
      of({ ...PROPOSAL, days: [...PROPOSAL.days, { ...PROPOSAL.days[0]!, date: '2026-12-20' }] })
    );
    component.generateWeeklyPlan();

    expect(component.proposal()?.days.map(({ date }) => date)).toEqual(['2026-11-30']);
  });

  it('requires at least one allowed meal type before enabling generation', () => {
    component.mealTypes = [];

    expect(component.canGenerate()).toBeFalse();
  });

  it('saves only after confirmation, clears the household draft and loads the saved list', () => {
    component.proposal.set(PROPOSAL);
    component.setStep(3);

    component.applyDraft();
    fixture.detectChanges();

    expect(calendar.applyWeeklyPlanDraft).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ startDate: '2026-11-30', endDate: '2026-12-06', plan: PROPOSAL })
    );
    expect(component.tab()).toBe('list');
    expect(fixture.nativeElement.querySelector('[data-test="planning-list"]')).not.toBeNull();
    expect(readWeeklyPlanningState('home-a')?.proposal).toBeNull();
    expect(readWeeklyPlanningState('home-a')?.step).toBe(1);
    expect(calendar.getMealsForRange).toHaveBeenCalledTimes(2);
  });

  it('tells how many slots were taken and keeps the proposal when nothing was added', () => {
    const toast = TestBed.inject(ToastService) as jasmine.SpyObj<ToastService>;
    component.proposal.set(PROPOSAL);
    component.setStep(3);
    calendar.applyWeeklyPlanDraft.and.returnValues(
      of({ created: 0, skipped: 3 }),
      of({ created: 1, skipped: 2 })
    );

    component.applyDraft();
    expect(component.errorKey()).toBe('calendar.planning.nothing_saved');
    expect(component.proposal()).toEqual(PROPOSAL);
    expect(toast.success).not.toHaveBeenCalled();

    component.applyDraft();
    expect(toast.success).toHaveBeenCalledOnceWith(
      'calendar.plan_guardado',
      'calendar.planning.saved_count calendar.huecos_ocupados_varios'
    );
    expect(component.proposal()).toBeNull();
  });

  it('opens the requested week over a stored one, but keeps the dates of an unsaved proposal', () => {
    const reopen = () => {
      fixture.destroy();
      fixture = TestBed.createComponent(WeeklyPlanningComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
    };
    component.weekStart = '2026-12-14';
    component.planStartDate = '2026-12-14';
    component.planEndDate = '2026-12-20';
    component.saveSession();
    reopen();
    expect(component.weekStart).toBe('2026-11-30');
    expect(component.planStartDate).toBe('2026-11-30');
    expect(component.planEndDate).toBe('2026-12-06');
    expect(navigate).toHaveBeenCalledWith(
      [],
      jasmine.objectContaining({ queryParams: { startDate: null } })
    );

    component.planStartDate = '2026-12-14';
    component.planEndDate = '2026-12-20';
    component.proposal.set(PROPOSAL);
    component.saveSession();
    reopen();
    expect(component.weekStart).toBe('2026-11-30');
    expect(component.planStartDate).toBe('2026-12-14');
    expect(component.proposal()).toEqual(PROPOSAL);
  });

  it('does not offer shared meals for replanning', () => {
    component.meals.set([{ ...MEALS[0], isShared: true }, MEALS[1]]);
    component.selectAllMeals();
    expect(component.selectedMealIds).toEqual(['meal-b']);
    component.toggleMealSelection('meal-a', true);
    expect(component.selectedMealIds).toEqual(['meal-b']);
  });

  it('shows a save error when applying a weekly draft fails', () => {
    component.proposal.set(PROPOSAL);
    component.setStep(3);
    calendar.applyWeeklyPlanDraft.and.returnValue(throwError(() => new Error('synthetic failure')));

    component.applyDraft();

    expect(component.errorKey()).toBe('calendar.planning.save_failed');
    expect(component.isApplying()).toBeFalse();
  });

  it('selects only unfinished meals and opens the shared replan modal with feedback', () => {
    component.selectTab('list');
    fixture.detectChanges();
    component.selectAllMeals();
    component.feedback = 'Más verduras y menos tiempo.';
    component.toggleMealSelection('meal-done', true);

    expect(component.selectedMealIds).toEqual(['meal-a', 'meal-b']);
    const mealCheckboxes = fixture.nativeElement.querySelectorAll(
      '[data-test="planning-list"] input[type="checkbox"]'
    ) as NodeListOf<HTMLInputElement>;
    expect(mealCheckboxes[2]?.disabled).toBeTrue();
    navigate.calls.reset();
    component.replanSelected();
    fixture.detectChanges();

    expect(navigate).not.toHaveBeenCalled();
    expect(component.isReplanModalOpen).toBeTrue();
    expect(
      fixture.nativeElement.querySelector('[data-test="calendar-replan-modal"]')
    ).not.toBeNull();
  });

  it('explains participant restriction failures separately from invalid AI proposals', () => {
    calendar.generateWeeklyPlanPreview.and.returnValue(
      throwError(() => ({ error: { code: 'PARTICIPANT_RESTRICTIONS_UNVERIFIABLE' } }))
    );

    component.generateWeeklyPlan();

    expect(component.errorKey()).toBe('calendar.plan_restrictions_unverifiable');
    expect(component.step()).toBe(1);
  });
});
