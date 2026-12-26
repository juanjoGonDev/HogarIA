import { ComponentFixture, TestBed } from '@angular/core/testing';
import { EMPTY, of, Subject } from 'rxjs';
import { AiService } from '../../core/services/ai.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { I18nService } from '../../core/services/i18n.service';
import { ToastService } from '../../core/services/toast.service';
import type { AIRecipeImproveResponse } from '../../shared/models/ai-config.model';
import {
  ProposalChatResult,
  WeeklyPlanProposalChatComponent
} from './weekly-plan-proposal-chat.component';
import { PROPOSAL_RECIPE } from './weekly-plan-proposal.fixture.spec';

const improved = (name: string): AIRecipeImproveResponse => ({
  proposal: { ...PROPOSAL_RECIPE, name },
  patch: {},
  scopes: []
});

describe('WeeklyPlanProposalChatComponent', () => {
  let fixture: ComponentFixture<WeeklyPlanProposalChatComponent>;
  let ai: jasmine.SpyObj<AiService>;
  let applied: ProposalChatResult[][];

  const element = (name: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(`[data-test="${name}"]`);
  const click = (name: string) => {
    element(name)!.querySelector('button')!.click();
    fixture.detectChanges();
  };
  const ask = (text: string) => {
    fixture.componentInstance.feedback = text;
    fixture.detectChanges();
    click('proposal-chat-send');
  };

  beforeEach(async () => {
    ai = jasmine.createSpyObj<AiService>('AiService', ['generateRecipe', 'improveRecipe']);
    ai.generateRecipe.and.returnValue(of({ ...PROPOSAL_RECIPE, name: 'Sopa completa' }));
    ai.improveRecipe.and.returnValues(of(improved('Lentejas B')), of(improved('Sopa B')));
    applied = [];

    await TestBed.configureTestingModule({
      imports: [WeeklyPlanProposalChatComponent],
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

    fixture = TestBed.createComponent(WeeklyPlanProposalChatComponent);
    fixture.componentRef.setInput('targets', [
      {
        date: '2026-11-30',
        type: 'lunch',
        meal: { name: 'Lentejas', ingredients: [], time: 35, recipe: PROPOSAL_RECIPE }
      },
      {
        date: '2026-12-01',
        type: 'dinner',
        meal: { name: 'Sopa', ingredients: ['calabacín'], time: 20 }
      }
    ]);
    fixture.componentRef.setInput('householdMemberIds', ['member-a']);
    fixture.componentInstance.applied.subscribe((results) => applied.push(results));
    fixture.detectChanges();
  });

  it('adjusts every selected meal and applies them only on the explicit action', () => {
    ask('  Más verdura  ');

    expect(ai.generateRecipe).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ recipeName: 'Sopa' })
    );
    expect(ai.improveRecipe.calls.allArgs().map(([request]) => request)).toEqual([
      jasmine.objectContaining({
        recipe: PROPOSAL_RECIPE,
        feedback: 'Más verdura',
        householdMemberIds: ['member-a']
      }),
      jasmine.objectContaining({ recipe: { ...PROPOSAL_RECIPE, name: 'Sopa completa' } })
    ]);
    expect(applied).toEqual([]);

    click('proposal-chat-apply');
    expect(applied[0]?.map(({ date, type, recipe }) => [date, type, recipe.name])).toEqual([
      ['2026-11-30', 'lunch', 'Lentejas B'],
      ['2026-12-01', 'dinner', 'Sopa B']
    ]);
  });

  it('refines the latest version on the next turn', () => {
    ask('Más verdura');
    ai.improveRecipe.and.returnValues(of(improved('Lentejas C')), of(improved('Sopa C')));
    ask('Menos sal');

    expect(ai.improveRecipe.calls.argsFor(2)[0].recipe.name).toBe('Lentejas B');
    click('proposal-chat-apply');
    expect(applied[0]?.map(({ recipe }) => recipe.name)).toEqual(['Lentejas C', 'Sopa C']);
  });

  it('keeps the feedback and applies nothing when one meal fails, then retries', () => {
    ai.improveRecipe.and.returnValues(of(improved('Lentejas B')), of(null));
    ask('Más verdura');

    expect(element('proposal-chat-apply')).toBeNull();
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')).not.toBeNull();
    expect(fixture.componentInstance.feedback).toBe('Más verdura');

    ai.improveRecipe.and.returnValues(of(improved('Lentejas B')), of(improved('Sopa B')));
    click('proposal-chat-send');
    expect(element('proposal-chat-apply')).not.toBeNull();
    expect(ai.generateRecipe).toHaveBeenCalledTimes(1);
  });

  it('never applies a partial result when a request ends without a response', () => {
    ai.improveRecipe.and.returnValues(EMPTY, of(improved('Sopa B')));
    ask('Más verdura');

    expect(fixture.componentInstance.failed).toBeTrue();
    expect(element('proposal-chat-apply')).toBeNull();
  });

  it('cancels the pending request when the modal is closed', () => {
    const pending = new Subject<AIRecipeImproveResponse>();
    ai.improveRecipe.and.returnValue(pending);
    let closed = false;
    fixture.componentInstance.closed.subscribe(() => (closed = true));
    ask('Más verdura');

    click('proposal-chat-cancel');
    expect(closed).toBeTrue();
    fixture.destroy();

    expect(pending.observed).toBeFalse();
    expect(applied).toEqual([]);
  });
});
