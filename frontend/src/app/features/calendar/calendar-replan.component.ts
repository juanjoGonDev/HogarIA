import { CommonModule } from '@angular/common';
import {
  Component,
  EventEmitter,
  Input,
  OnDestroy,
  OnInit,
  Output,
  computed,
  effect,
  inject,
  signal
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { canReplanMeal } from './calendar-view.util';
import { forkJoin, Subscription } from 'rxjs';
import { AiService } from '../../core/services/ai.service';
import { CalendarService } from '../../core/services/calendar.service';
import { HouseholdService } from '../../core/services/household.service';
import { I18nService } from '../../core/services/i18n.service';
import { ToastService } from '../../core/services/toast.service';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { dateLocale } from '../../core/time';
import type {
  AIReplacementCandidate,
  AIGuestPreferences
} from '../../shared/models/ai-config.model';
import { CalendarMeal, MealType } from '../../shared/models/calendar.model';
import type { Recipe } from '../../shared/models/recipe.model';
import type { RecipeDetailLevel } from '../../shared/models/recipe-instructions';
import { CheckboxComponent } from '../../shared/components/ui/checkbox/checkbox.component';
import { AiParticipantsComponent } from '../../shared/components/ai-participants.component';
import { ModalComponent } from '../../shared/components/ui/modal/modal.component';
import { IconComponent } from '../../shared/components/ui/icon/icon.component';
import {
  RecipeDetailViewComponent,
  RecipeDetailSection
} from '../recipes/recipe-detail-view.component';
import { DifficultyPipe } from '../../shared/pipes/difficulty.pipe';
import { GOAL_OPTIONS, TasteGoal, toggleTasteGoal } from '../../shared/models/taste-profile';
import { MEAL_LABEL_KEYS } from '../../core/i18n/labels';
import { PlanningNavigationService } from './planning-navigation';
import { recipeFromAiRecipe, recipeSnapshotFromRecipe } from './calendar-recipe.util';

interface ReplanDay {
  date: string;
  meals: CalendarMeal[];
}

interface ReplanDraft {
  id: string;
  date: string;
  mealType: MealType;
  originalTitle: string;
  recipe: Recipe;
  servings: number;
  detailLevel: RecipeDetailLevel;
  detailSection: RecipeDetailSection;
}

@Component({
  selector: 'app-calendar-replan',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    TranslatePipe,
    CheckboxComponent,
    AiParticipantsComponent,
    ModalComponent,
    IconComponent,
    DifficultyPipe,
    RecipeDetailViewComponent
  ],
  template: `
    <app-modal
      [isOpen]="true"
      [title]="'calendar.replan_title' | t"
      [size]="fullPage ? 'full' : 'xl'"
      [closable]="!isApplying() && !isGenerating()"
      [closeOnOverlay]="!isApplying() && !isGenerating()"
      (onClose)="close()"
    >
      <div class="replan" data-test="calendar-replan-modal">
        <section class="replan__conversation" [attr.aria-label]="'calendar.replan_title' | t">
          <p *ngIf="!chatMessages.length" class="replan__assistant-message">
            {{ 'calendar.replan_intro' | t: { period: weekLabel() } }}
          </p>
          <article
            *ngFor="let message of chatMessages; let index = index"
            class="replan__message"
            [class.replan__message--user]="message.role === 'user'"
            [class.replan__message--assistant]="message.role === 'assistant'"
            [attr.data-test]="'replan-message-' + index"
          >
            <strong>{{
              (message.role === 'user'
                ? 'calendar.replan_chat.user'
                : 'calendar.replan_chat.assistant'
              ) | t
            }}</strong>
            <p>{{ message.text }}</p>
          </article>
        </section>

        <label class="replan__field replan__feedback">
          <span>{{ 'calendar.planning.feedback' | t }}</span>
          <textarea
            name="replanFeedback"
            rows="3"
            maxlength="1000"
            [(ngModel)]="feedback"
            (ngModelChange)="publishFeedback($event)"
            [disabled]="isGenerating() || isApplying()"
            [placeholder]="'calendar.planning.feedback_hint' | t"
            class="cal-input cal-input--area"
            data-test="replan-feedback"
          ></textarea>
        </label>

        <app-ai-participants
          [members]="contextChanged() ? [] : (householdService.household()?.members ?? [])"
          [selectedMemberIds]="selectedMemberIds()"
          (selectedMemberIdsChange)="updateMembers($event)"
          [guests]="guests()"
          (guestsChange)="updateGuests($event)"
        />

        <fieldset class="replan__section" data-test="replan-goals">
          <legend>{{ 'calendar.objetivo' | t }}</legend>
          <p class="cal-hint">{{ 'calendar.sirven_de_punto_de' | t }}</p>
          <div class="goals-form__options">
            <button
              *ngFor="let goal of goalOptions"
              type="button"
              class="goal-option"
              [class.goal-option--selected]="goalTypes().includes(goal.value)"
              [attr.aria-pressed]="goalTypes().includes(goal.value)"
              [disabled]="isGenerating() || isApplying()"
              [attr.data-test]="'replan-goal-' + goal.value"
              (click)="toggleGoal(goal.value)"
            >
              <span class="goal-option__icon" aria-hidden="true">
                <app-icon [name]="goal.icon" [size]="18" [label]="null" />
              </span>
              <span class="goal-option__label">{{ goal.labelKey | t }}</span>
            </button>
          </div>
          <label *ngIf="goalTypes().includes('custom')" class="replan__field">
            <span>{{ 'calendar.describe_tu_objetivo' | t }}</span>
            <textarea
              name="replanCustomGoal"
              rows="3"
              [(ngModel)]="customInstructions"
              (ngModelChange)="resetCandidatePreview()"
              [disabled]="isGenerating() || isApplying()"
              class="cal-input cal-input--area"
              data-test="replan-custom-goal"
            ></textarea>
          </label>
          <label class="replan__field replan__calories">
            <span>{{ 'calendar.calorias_diarias_opcional' | t }}</span>
            <input
              type="number"
              min="800"
              max="6000"
              step="50"
              [(ngModel)]="caloriesTarget"
              (ngModelChange)="resetCandidatePreview()"
              [disabled]="isGenerating() || isApplying()"
              class="cal-input"
              data-test="replan-calories"
            />
          </label>
        </fieldset>

        <section class="replan__section" aria-labelledby="replan-selection-title">
          <div class="replan__heading">
            <div>
              <h3 id="replan-selection-title">{{ 'calendar.replan_select_title' | t }}</h3>
              <p class="cal-hint">
                {{ 'calendar.replan_selection_count' | t: { count: selectedMeals().length } }}
              </p>
            </div>
            <div class="replan__bulk-actions">
              <button
                type="button"
                class="cal-btn"
                [disabled]="isLoadingMeals() || isGenerating() || isApplying()"
                (click)="selectAll()"
              >
                {{ 'calendar.replan_select_all' | t }}
              </button>
              <button
                type="button"
                class="cal-btn"
                [disabled]="isGenerating() || isApplying()"
                (click)="deselectAll()"
              >
                {{ 'calendar.replan_clear_selection' | t }}
              </button>
            </div>
          </div>

          <p *ngIf="isLoadingMeals()" class="cal-hint" role="status" aria-live="polite">
            {{ 'calendar.replan_loading' | t }}
          </p>
          <p *ngIf="loadFailed()" class="replan__error" role="alert">
            {{ 'calendar.replan_load_failed' | t }}
          </p>
          <p *ngIf="!isLoadingMeals() && !loadFailed() && meals().length === 0" class="cal-muted">
            {{ 'calendar.replan_no_meals' | t }}
          </p>

          <div
            *ngFor="let day of days(); trackBy: trackDay"
            class="replan__day"
            [attr.data-test]="'replan-day-' + day.date"
          >
            <div class="replan__day-title">
              <h4>{{ formatDate(day.date) }}</h4>
              <app-checkbox
                [label]="'calendar.replan_select_day' | t"
                [checked]="isDaySelected(day)"
                [disabled]="isGenerating() || isApplying() || !eligibleMeals(day).length"
                (checkedChange)="toggleDay(day, $event)"
              />
            </div>
            <label
              *ngFor="let meal of day.meals; trackBy: trackMeal"
              class="replan__meal"
              [class.replan__meal--done]="meal.completed"
            >
              <input
                type="checkbox"
                [checked]="selectedIds().includes(meal.id)"
                [disabled]="!canReplan(meal) || isGenerating() || isApplying()"
                [attr.aria-label]="
                  'calendar.replan_select_meal'
                    | t: { meal: meal.title, date: formatDate(day.date) }
                "
                [attr.data-test]="'replan-meal-' + meal.id"
                (change)="toggleMeal(meal.id, $any($event.target).checked)"
              />
              <span class="replan__meal-main">
                <strong>{{ mealLabel(meal.mealType) }}</strong>
                <span>{{ meal.title }}</span>
              </span>
              <span class="replan__meal-meta">
                <span *ngIf="meal.time">{{ meal.time }}</span>
                <span>{{ 'calendar.raciones' | t }}: {{ meal.servings }}</span>
                <span *ngIf="meal.completed">{{ 'calendar.replan_completed' | t }}</span>
              </span>
            </label>
          </div>
        </section>

        <section
          *ngIf="drafts().length"
          class="replan__section"
          aria-labelledby="replan-preview-title"
          data-test="replan-preview"
        >
          <h3 id="replan-preview-title">{{ 'calendar.replan_preview_title' | t }}</h3>
          <p class="cal-hint">{{ 'calendar.replan_preview_hint' | t }}</p>
          <article
            *ngFor="let draft of drafts(); trackBy: trackDraft"
            class="replan__draft"
            [attr.data-test]="'replan-draft-' + draft.id"
          >
            <div class="replan__draft-heading">
              <strong>{{ formatDate(draft.date) }} · {{ mealLabel(draft.mealType) }}</strong>
              <span>{{ draft.originalTitle }}</span>
            </div>
            <app-recipe-detail-view
              [recipe]="draft.recipe"
              [embedded]="true"
              [servings]="draft.servings"
              [detailLevel]="draft.detailLevel"
              [detailSection]="draft.detailSection"
              [difficultyLabel]="draft.recipe.difficulty | difficulty"
              [steps]="recipeSteps(draft)"
              (detailLevelChanged)="setDraftLevel(draft, $event)"
              (detailSectionChanged)="setDraftSection(draft, $event)"
            />
          </article>
        </section>

        <p
          *ngIf="failed()"
          class="replan__error"
          role="alert"
          aria-live="assertive"
          data-test="replan-error"
        >
          {{ 'calendar.replan_failed' | t }}
        </p>
        <p *ngIf="contextChanged()" class="replan__error" role="alert">
          {{ 'calendar.replan_context_changed' | t }}
        </p>

        <div class="meal-form__actions replan__actions">
          <span class="meal-form__grow"></span>
          <button type="button" class="cal-btn" [disabled]="isApplying()" (click)="close()">
            {{ 'common.cancel' | t }}
          </button>
          <button
            *ngIf="!drafts().length"
            type="button"
            class="cal-btn cal-btn--primary"
            [disabled]="!canGenerate()"
            [attr.aria-busy]="isGenerating()"
            data-test="replan-generate"
            (click)="requestAlternatives()"
          >
            {{
              isGenerating()
                ? ('calendar.replan_generating' | t)
                : ('calendar.replan_chat.start' | t)
            }}
          </button>
          <ng-container *ngIf="drafts().length">
            <button
              type="button"
              class="cal-btn"
              [disabled]="isApplying() || isGenerating() || !feedback.trim()"
              (click)="requestAlternatives()"
            >
              {{ 'calendar.replan_chat.send' | t }}
            </button>
            <button
              type="button"
              class="cal-btn cal-btn--primary"
              [disabled]="!canApply()"
              [attr.aria-busy]="isApplying()"
              data-test="replan-apply"
              (click)="applyAlternatives()"
            >
              {{
                isApplying()
                  ? ('ui.guardando' | t)
                  : ('calendar.replan_apply' | t: { count: drafts().length })
              }}
            </button>
          </ng-container>
        </div>
      </div>
    </app-modal>
  `,
  styles: [
    `
      .replan {
        display: grid;
        gap: var(--space-4);
        min-width: 0;
      }
      .replan__conversation {
        display: grid;
        gap: var(--space-2);
        max-height: min(15rem, 32vh);
        min-width: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        background: var(--bg-secondary);
      }
      .replan__assistant-message,
      .replan__message p {
        margin: 0;
        overflow-wrap: anywhere;
      }
      .replan__message {
        display: grid;
        gap: 2px;
        width: fit-content;
        max-width: min(88%, 42rem);
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-md);
        background: var(--bg-primary);
      }
      .replan__message strong {
        color: var(--text-secondary);
        font-size: var(--text-xs);
      }
      .replan__message--user {
        justify-self: end;
        border-color: var(--border-strong);
        background: var(--bg-tertiary);
      }
      .replan__message--assistant {
        justify-self: start;
        border-inline-start: 3px solid var(--primary);
      }
      .replan__section {
        display: grid;
        gap: var(--space-3);
        min-width: 0;
        margin: 0;
        padding: var(--space-4);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
      }
      .replan__section legend {
        padding: 0 var(--space-1);
        font-weight: var(--font-semibold);
      }
      .replan__section h3,
      .replan__section h4,
      .replan__section p {
        margin: 0;
      }
      .goal-option:hover {
        border-color: var(--border-strong);
        background: var(--bg-tertiary);
      }
      .goal-option:focus-visible,
      .cal-btn:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }
      .cal-btn:hover:not(:disabled) {
        color: var(--text-primary);
        border-color: var(--border-strong);
      }
      .cal-btn--primary:hover:not(:disabled) {
        color: var(--text-inverse);
        background: var(--primary-hover);
        border-color: var(--primary-dark);
      }
      .replan__heading,
      .replan__day-title,
      .replan__draft-heading {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-3);
        min-width: 0;
      }
      .replan__bulk-actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: var(--space-2);
      }
      .replan__day {
        display: grid;
        gap: var(--space-2);
        padding-top: var(--space-3);
        border-top: 1px solid var(--border-default);
      }
      .replan__day-title h4 {
        text-transform: capitalize;
      }
      .replan__meal {
        display: grid;
        grid-template-columns: 20px minmax(0, 1fr) auto;
        align-items: center;
        gap: var(--space-3);
        min-height: 48px;
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-md);
        cursor: pointer;
      }
      .replan__meal--done {
        opacity: 0.62;
        cursor: not-allowed;
      }
      .replan__meal-main,
      .replan__meal-meta {
        display: flex;
        gap: var(--space-2);
        min-width: 0;
      }
      .replan__meal-main {
        flex-wrap: wrap;
      }
      .replan__meal-main span {
        overflow-wrap: anywhere;
      }
      .replan__meal-meta {
        justify-content: flex-end;
        flex-wrap: wrap;
        color: var(--text-secondary);
        font-size: var(--text-xs);
      }
      .replan__field {
        display: grid;
        gap: var(--space-2);
        min-width: 0;
        font-size: var(--text-sm);
      }
      .replan__calories {
        max-width: 18rem;
      }
      .replan__draft {
        display: grid;
        gap: var(--space-2);
        padding: var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-md);
        background: var(--bg-secondary);
      }
      .replan__draft-heading {
        flex-wrap: wrap;
        justify-content: flex-start;
      }
      .replan__draft-heading span {
        color: var(--text-secondary);
      }
      .replan__error {
        margin: 0;
        color: var(--error);
      }
      .replan__actions {
        padding-top: var(--space-2);
      }
      @media (max-width: 40rem) {
        .replan__conversation {
          max-height: 12rem;
        }
        .replan__heading {
          align-items: flex-start;
          flex-direction: column;
        }
        .replan__bulk-actions {
          width: 100%;
          justify-content: flex-start;
        }
        .replan__meal {
          grid-template-columns: 20px minmax(0, 1fr);
        }
        .replan__meal-meta {
          grid-column: 2;
          justify-content: flex-start;
        }
        .replan__actions {
          flex-wrap: wrap;
        }
        .replan__actions > button {
          flex: 1 1 auto;
        }
      }
    `
  ]
})
export class CalendarReplanComponent implements OnInit, OnDestroy {
  @Input({ required: true }) weekStart!: string;
  @Input({ required: true }) weekEnd!: string;
  @Input() initialSelectedIds: string[] = [];
  @Input() initialFeedback = '';
  @Input() navigationReturnUrl = '/calendar/planning/replan';
  @Input() fullPage = false;
  @Output() closed = new EventEmitter<void>();
  @Output() applied = new EventEmitter<void>();
  @Output() feedbackChange = new EventEmitter<string>();

  readonly householdService = inject(HouseholdService);
  private readonly calendar = inject(CalendarService);
  private readonly ai = inject(AiService);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(I18nService);
  private readonly navigation = inject(PlanningNavigationService);
  readonly goalOptions = GOAL_OPTIONS;

  readonly meals = signal<CalendarMeal[]>([]);
  readonly days = computed<ReplanDay[]>(() => {
    const groups = new Map<string, CalendarMeal[]>();
    const order: Record<MealType, number> = { breakfast: 0, lunch: 1, snack: 2, dinner: 3 };
    for (const meal of this.meals()) {
      const group = groups.get(meal.date) ?? [];
      group.push(meal);
      groups.set(meal.date, group);
    }
    return [...groups.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([date, dayMeals]) => ({
        date,
        meals: [...dayMeals].sort(
          (left, right) =>
            order[left.mealType] - order[right.mealType] || left.id.localeCompare(right.id)
        )
      }));
  });
  readonly selectedIds = signal<string[]>([]);
  readonly selectedMeals = computed(() => {
    const selected = new Set(this.selectedIds());
    return this.meals().filter((meal) => selected.has(meal.id));
  });
  readonly drafts = signal<ReplanDraft[]>([]);
  readonly goalTypes = signal<TasteGoal[]>(['balanced']);
  readonly selectedMemberIds = signal<string[]>([]);
  readonly guests = signal<AIGuestPreferences[]>([]);
  readonly isLoadingMeals = signal(true);
  readonly loadFailed = signal(false);
  readonly isGenerating = signal(false);
  readonly isApplying = signal(false);
  readonly failed = signal(false);
  readonly contextChanged = signal(false);
  chatMessages: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  customInstructions = '';
  feedback = '';
  caloriesTarget: number | null = null;
  private householdIdAtOpen: string | null = null;
  private lastContextRevision = this.householdService.contextRevision();
  private lastActiveHouseholdId = this.householdService.activeHouseholdId();
  private loadSubscription?: Subscription;
  private generationSubscription?: Subscription;
  private applicationSubscription?: Subscription;
  private readonly householdContextEffect = effect(() => {
    const revision = this.householdService.contextRevision();
    const activeHouseholdId = this.householdService.activeHouseholdId();
    if (revision === this.lastContextRevision && activeHouseholdId === this.lastActiveHouseholdId) {
      return;
    }
    this.lastContextRevision = revision;
    this.lastActiveHouseholdId = activeHouseholdId;
    this.invalidateHouseholdContext();
  });

  ngOnInit(): void {
    this.householdService.ensureHousehold();
    this.householdIdAtOpen = this.householdService.activeHouseholdId();
    this.selectedMemberIds.set(
      this.householdService
        .household()
        ?.members.filter((member) => member.isActive)
        .map((member) => member.id) ?? []
    );
    const currentGoals = this.calendar.goals();
    const currentTypes =
      currentGoals?.types ?? (currentGoals?.type ? [currentGoals.type] : ['balanced']);
    this.goalTypes.set([...currentTypes] as TasteGoal[]);
    this.customInstructions = currentGoals?.customInstructions ?? '';
    this.caloriesTarget = currentGoals?.dailyCalories ?? null;
    this.feedback = this.initialFeedback;
    this.loadSubscription = this.calendar.getMealsForRange(this.weekStart, this.weekEnd).subscribe({
      next: (meals) => {
        this.meals.set(meals);
        const eligibleIds = new Set(meals.filter(canReplanMeal).map((meal) => meal.id));
        this.selectedIds.set(
          this.initialSelectedIds.filter((id) => eligibleIds.has(id)).slice(0, 28)
        );
        this.isLoadingMeals.set(false);
      },
      error: () => {
        this.loadFailed.set(true);
        this.isLoadingMeals.set(false);
      }
    });
  }

  ngOnDestroy(): void {
    this.loadSubscription?.unsubscribe();
    this.generationSubscription?.unsubscribe();
    this.applicationSubscription?.unsubscribe();
  }

  trackDay(_index: number, day: ReplanDay): string {
    return day.date;
  }
  trackMeal(_index: number, meal: CalendarMeal): string {
    return meal.id;
  }
  trackDraft(_index: number, draft: ReplanDraft): string {
    return draft.id;
  }

  formatDate(iso: string): string {
    const [year, month, day] = iso.split('-').map(Number);
    return new Intl.DateTimeFormat(dateLocale(), {
      weekday: 'long',
      day: 'numeric',
      month: 'long'
    }).format(new Date(year, month - 1, day));
  }

  weekLabel(): string {
    const format = new Intl.DateTimeFormat(dateLocale(), {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
    const toDate = (iso: string) => {
      const [year, month, day] = iso.split('-').map(Number);
      return new Date(year, month - 1, day);
    };
    return `${format.format(toDate(this.weekStart))} – ${format.format(toDate(this.weekEnd))}`;
  }

  mealLabel(type: MealType): string {
    return this.i18n.t(MEAL_LABEL_KEYS[type]);
  }

  protected readonly canReplan = canReplanMeal;

  eligibleMeals(day: ReplanDay): CalendarMeal[] {
    return day.meals.filter(canReplanMeal);
  }
  isDaySelected(day: ReplanDay): boolean {
    const selected = new Set(this.selectedIds());
    const eligible = this.eligibleMeals(day);
    return eligible.length > 0 && eligible.every((meal) => selected.has(meal.id));
  }

  selectAll(): void {
    this.selectedIds.set(
      this.meals()
        .filter(canReplanMeal)
        .map((meal) => meal.id)
    );
    this.resetCandidatePreview();
  }

  deselectAll(): void {
    this.selectedIds.set([]);
    this.resetCandidatePreview();
  }

  toggleDay(day: ReplanDay, checked: boolean): void {
    const ids = new Set(this.selectedIds());
    for (const meal of this.eligibleMeals(day)) {
      if (checked) ids.add(meal.id);
      else ids.delete(meal.id);
    }
    this.selectedIds.set([...ids]);
    this.resetCandidatePreview();
  }

  toggleMeal(id: string, checked: boolean): void {
    const meal = this.meals().find((item) => item.id === id);
    if (!meal || !canReplanMeal(meal)) return;
    const ids = new Set(this.selectedIds());
    if (checked) ids.add(id);
    else ids.delete(id);
    this.selectedIds.set([...ids]);
    this.resetCandidatePreview();
  }

  updateMembers(ids: string[]): void {
    if (this.isGenerating() || this.isApplying()) return;
    this.selectedMemberIds.set([...ids]);
    this.resetCandidatePreview();
  }
  publishFeedback(value: string): void {
    this.feedback = value;
    this.feedbackChange.emit(value);
  }
  updateGuests(guests: AIGuestPreferences[]): void {
    if (this.isGenerating() || this.isApplying()) return;
    this.guests.set(guests);
    this.resetCandidatePreview();
  }

  toggleGoal(goal: TasteGoal): void {
    if (this.isGenerating() || this.isApplying()) return;
    this.goalTypes.set(toggleTasteGoal(this.goalTypes(), goal));
    this.resetCandidatePreview();
  }

  resetCandidatePreview(): void {
    if (this.isGenerating() || this.isApplying()) return;
    if (this.drafts().length) this.drafts.set([]);
    this.failed.set(false);
  }

  goalsReady(): boolean {
    return (
      this.goalTypes().length > 0 &&
      (!this.goalTypes().includes('custom') || Boolean(this.customInstructions.trim()))
    );
  }

  canGenerate(): boolean {
    return (
      !this.isLoadingMeals() &&
      !this.loadFailed() &&
      !this.isGenerating() &&
      !this.isApplying() &&
      this.selectedMeals().length > 0 &&
      this.selectedMeals().length <= 28 &&
      this.goalsReady() &&
      (!this.drafts().length || Boolean(this.feedback.trim())) &&
      !this.contextChanged()
    );
  }

  canApply(): boolean {
    return (
      !this.isApplying() &&
      !this.isGenerating() &&
      !this.contextChanged() &&
      this.drafts().length === this.selectedMeals().length &&
      this.drafts().length > 0 &&
      this.drafts().every((draft) => draft.recipe.name.trim().length > 0)
    );
  }

  requestAlternatives(): void {
    if (!this.canGenerate()) return;
    if (!this.contextIsCurrent()) return;
    const previousDrafts = this.drafts();
    const userMessage = this.feedback.trim();
    this.failed.set(false);
    this.isGenerating.set(true);
    this.navigation.begin(this.navigationReturnUrl);
    const selected = this.selectedMeals();
    const goals = {
      types: [...this.goalTypes()],
      ...(Number(this.caloriesTarget) > 0 ? { caloriesTarget: Number(this.caloriesTarget) } : {}),
      ...(this.goalTypes().includes('custom') && this.customInstructions.trim()
        ? { customInstructions: this.customInstructions.trim() }
        : {})
    };
    const guests = this.guests().map((guest) => ({
      allergies: [...guest.allergies],
      intolerances: [...guest.intolerances],
      diets: [...guest.diets],
      likes: [...guest.likes],
      dislikes: [...guest.dislikes],
      notes: guest.notes
    }));
    this.generationSubscription?.unsubscribe();
    this.generationSubscription = forkJoin(
      selected.map((meal) =>
        this.ai.replaceMeal({
          mealId: meal.id,
          householdMemberIds: [...this.selectedMemberIds()],
          guests,
          goals,
          ...(userMessage ? { feedback: userMessage } : {}),
          ...(previousDrafts.find((draft) => draft.id === meal.id)
            ? {
                currentRecipe: recipeSnapshotFromRecipe(
                  previousDrafts.find((draft) => draft.id === meal.id)!.recipe
                )
              }
            : {})
        })
      )
    ).subscribe({
      next: (candidates) => {
        this.isGenerating.set(false);
        this.navigation.finish();
        if (
          !this.contextIsCurrent() ||
          candidates.length !== selected.length ||
          candidates.some((candidate) => !candidate)
        ) {
          this.failed.set(true);
          return;
        }
        this.drafts.set(selected.map((meal, index) => this.toDraft(meal, candidates[index]!)));
        this.chatMessages = [
          ...this.chatMessages,
          {
            role: 'user',
            text: userMessage || this.i18n.t('calendar.replan_chat.initial_request')
          },
          { role: 'assistant', text: this.i18n.t('calendar.replan_chat.ready') }
        ];
        this.feedback = '';
        this.feedbackChange.emit('');
      },
      error: () => {
        this.isGenerating.set(false);
        this.navigation.finish();
        this.failed.set(true);
      }
    });
  }

  applyAlternatives(): void {
    if (!this.canApply()) return;
    if (!this.contextIsCurrent()) return;
    const replacements = this.drafts().map((draft) => ({
      id: draft.id,
      customMeal: draft.recipe.name.trim(),
      notes: null,
      servings: draft.servings,
      recipeSnapshot: recipeSnapshotFromRecipe(draft.recipe)
    }));
    this.isApplying.set(true);
    this.failed.set(false);
    this.navigation.begin(this.navigationReturnUrl);
    this.applicationSubscription?.unsubscribe();
    this.applicationSubscription = this.calendar.replaceSelectedMeals(replacements).subscribe({
      next: (applied) => {
        this.isApplying.set(false);
        this.navigation.finish();
        this.applicationSubscription = undefined;
        if (!this.contextIsCurrent()) return;
        if (!applied) {
          this.failed.set(true);
          return;
        }
        this.toast.success(
          this.i18n.t('calendar.replan_applied_title'),
          this.i18n.t('calendar.replan_applied_body', { count: replacements.length })
        );
        this.applied.emit();
        this.closed.emit();
      },
      error: () => {
        this.isApplying.set(false);
        this.navigation.finish();
        this.applicationSubscription = undefined;
        if (!this.contextIsCurrent()) return;
        this.failed.set(true);
      }
    });
  }

  close(): void {
    if (this.isApplying() || this.isGenerating()) return;
    this.generationSubscription?.unsubscribe();
    this.isGenerating.set(false);
    this.closed.emit();
  }

  recipeSteps(draft: ReplanDraft) {
    return draft.recipe.instructionsByLevel?.[draft.detailLevel] ?? draft.recipe.steps ?? [];
  }

  setDraftLevel(draft: ReplanDraft, level: RecipeDetailLevel): void {
    draft.detailLevel = level;
  }

  setDraftSection(draft: ReplanDraft, section: RecipeDetailSection): void {
    draft.detailSection = section;
  }

  private contextIsCurrent(): boolean {
    if (
      !this.contextChanged() &&
      this.householdService.activeHouseholdId() === this.householdIdAtOpen
    ) {
      return true;
    }
    this.invalidateHouseholdContext();
    return false;
  }

  private invalidateHouseholdContext(): void {
    this.navigation.finish();
    this.contextChanged.set(true);
    this.failed.set(false);
    this.loadSubscription?.unsubscribe();
    this.generationSubscription?.unsubscribe();
    this.applicationSubscription?.unsubscribe();
    this.isLoadingMeals.set(false);
    this.isGenerating.set(false);
    this.isApplying.set(false);
    this.meals.set([]);
    this.selectedIds.set([]);
    this.selectedMemberIds.set([]);
    this.guests.set([]);
    this.drafts.set([]);
    this.applicationSubscription = undefined;
  }

  private toDraft(meal: CalendarMeal, candidate: AIReplacementCandidate): ReplanDraft {
    return {
      id: meal.id,
      date: meal.date,
      mealType: meal.mealType,
      originalTitle: meal.title,
      recipe: recipeFromAiRecipe(candidate, `draft-${meal.id}`, meal.mealType),
      servings: meal.servings,
      detailLevel: 'intermediate',
      detailSection: 'preparation'
    };
  }
}
