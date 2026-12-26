import { ComponentFixture, TestBed } from '@angular/core/testing';
import { EMPTY, of, Subject, throwError } from 'rxjs';
import { AiService } from '../../core/services/ai.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { I18nService } from '../../core/services/i18n.service';
import { ToastService } from '../../core/services/toast.service';
import type { AIRecipeResponse } from '../../shared/models/ai-config.model';
import { WeeklyPlanProposalMealComponent } from './weekly-plan-proposal-meal.component';
import { PROPOSAL_RECIPE } from './weekly-plan-proposal.fixture.spec';
import type { WeeklyPlanProposalMeal } from './weekly-planning.state';

describe('WeeklyPlanProposalMealComponent', () => {
  let fixture: ComponentFixture<WeeklyPlanProposalMealComponent>;
  let ai: jasmine.SpyObj<AiService>;
  let changes: WeeklyPlanProposalMeal[];

  const element = (name: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(`[data-test="${name}"]`);
  const click = (name: string) => {
    element(name)!.querySelector('button')!.click();
    fixture.detectChanges();
  };
  const setMeal = (meal: WeeklyPlanProposalMeal) => {
    fixture.componentRef.setInput('meal', meal);
    fixture.detectChanges();
  };

  beforeEach(async () => {
    ai = jasmine.createSpyObj<AiService>('AiService', ['generateRecipe']);
    ai.generateRecipe.and.returnValue(of(PROPOSAL_RECIPE));
    changes = [];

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
    fixture.componentRef.setInput('meal', {
      name: 'Lentejas',
      ingredients: ['lentejas', 'zanahoria'],
      time: 35
    });
    fixture.componentRef.setInput('mealType', 'lunch');
    fixture.componentRef.setInput('date', '2026-11-30');
    fixture.componentRef.setInput('dateLabel', 'lunes, 30 de noviembre');
    fixture.componentRef.setInput('householdMemberIds', ['member-a']);
    fixture.componentInstance.mealChange.subscribe((meal) => {
      changes.push(meal);
      setMeal(meal);
    });
    fixture.detectChanges();
  });

  it('loads the complete recipe only when the proposal is opened', () => {
    expect(element('planning-proposal-name')?.textContent).toContain('Lentejas');
    expect(ai.generateRecipe).not.toHaveBeenCalled();

    click('proposal-meal-open');

    expect(ai.generateRecipe).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ recipeName: 'Lentejas', householdMemberIds: ['member-a'] })
    );
    expect(element('recipe-full-detail')).not.toBeNull();
    expect(changes).toEqual([jasmine.objectContaining({ recipe: PROPOSAL_RECIPE, time: 35 })]);

    click('proposal-meal-open');
    click('proposal-meal-open');
    expect(ai.generateRecipe).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft after a failed or incomplete recipe and allows retrying', () => {
    ai.generateRecipe.and.returnValues(
      throwError(() => new Error('offline')),
      of({ ...PROPOSAL_RECIPE, ingredients: [] }),
      of(PROPOSAL_RECIPE)
    );

    click('proposal-meal-open');
    expect(element('proposal-meal-retry')).not.toBeNull();
    click('proposal-meal-retry');
    expect(element('proposal-meal-retry')).not.toBeNull();
    expect(changes).toEqual([]);
    click('proposal-meal-retry');

    expect(element('proposal-meal-retry')).toBeNull();
    expect(changes.length).toBe(1);
  });

  it('stops loading when the request ends without a response', () => {
    ai.generateRecipe.and.returnValue(EMPTY);

    click('proposal-meal-open');

    expect(fixture.componentInstance.loadingRecipe).toBeFalse();
    expect(element('proposal-meal-retry')).not.toBeNull();
  });

  it('saves an edit to the draft and rejects an incomplete recipe', () => {
    setMeal({ name: 'Lentejas', ingredients: [], time: 35, recipe: PROPOSAL_RECIPE });
    click('proposal-meal-open');
    click('proposal-meal-edit');
    const type = (value: string) => {
      const input = element('recipe-name-input') as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };

    type('');
    click('proposal-meal-save');
    expect(changes).toEqual([]);
    expect(element('recipe-name-input')).not.toBeNull();
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')).not.toBeNull();

    type('Lentejas editadas');
    click('proposal-meal-save');
    expect(changes[0]?.recipe?.name).toBe('Lentejas editadas');
    expect(element('planning-proposal-name')?.textContent).toContain('Lentejas editadas');
    expect(element('recipe-name-input')).toBeNull();
  });

  it('restores the previous recipe when editing is cancelled', () => {
    setMeal({ name: 'Lentejas', ingredients: [], time: 35, recipe: PROPOSAL_RECIPE });
    click('proposal-meal-open');
    click('proposal-meal-edit');
    const input = element('recipe-name-input') as HTMLInputElement;
    input.value = 'Otro nombre';
    input.dispatchEvent(new Event('input'));

    click('proposal-meal-cancel');

    expect(fixture.componentInstance.recipe?.name).toBe(PROPOSAL_RECIPE.name);
    expect(changes).toEqual([]);
  });

  it('shows the recipe of the new meal after a swap and drops the pending request', () => {
    const pending = new Subject<AIRecipeResponse>();
    ai.generateRecipe.and.returnValue(pending);
    click('proposal-meal-open');

    setMeal({
      name: 'Sopa',
      ingredients: [],
      time: 20,
      recipe: { ...PROPOSAL_RECIPE, name: 'Sopa' }
    });
    pending.next(PROPOSAL_RECIPE);

    expect(pending.observed).toBeFalse();
    expect(changes).toEqual([]);
    expect(fixture.componentInstance.recipe?.name).toBe('Sopa');
  });

  it('requests moves, selection and the chat without changing the meal', () => {
    fixture.componentRef.setInput('canMoveEarlier', true);
    fixture.componentRef.setInput('canMoveLater', true);
    fixture.detectChanges();
    const events: unknown[] = [];
    fixture.componentInstance.moveRequested.subscribe((value) => events.push(value));
    fixture.componentInstance.selectedChange.subscribe((value) => events.push(value));
    fixture.componentInstance.chatRequested.subscribe(() => events.push('chat'));

    click('proposal-meal-move-earlier');
    click('proposal-meal-move-later');
    (element('proposal-meal-select') as HTMLInputElement).click();
    click('proposal-meal-chat');

    expect(events).toEqual([-1, 1, true, 'chat']);
    expect(changes).toEqual([]);
  });
});
