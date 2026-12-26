import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, OnDestroy, Output, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { AiService } from '../../core/services/ai.service';
import { I18nService } from '../../core/services/i18n.service';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import type {
  AIGuestPreferences,
  AIRecipeImproveResponse,
  RecipeImproveScope
} from '../../shared/models/ai-config.model';
import type { MealType } from '../../shared/models/calendar.model';
import { IconComponent } from '../../shared/components/ui/icon/icon.component';
import { MEAL_LABEL_KEYS } from '../../core/i18n/labels';
import type { TranslationKey } from '../../core/i18n';
import type { IconName } from '../../shared/components/ui/icon/icon-paths';
import { ModalComponent } from '../../shared/components/ui/modal/modal.component';
import { DifficultyPipe } from '../../shared/pipes/difficulty.pipe';
import {
  RecipeDetailViewComponent,
  type RecipeDetailSection
} from '../recipes/recipe-detail-view.component';
import type { Recipe } from '../../shared/models/recipe.model';
import type { DetailLevel } from '../../shared/models/ai-config.model';
import { recipeInstructionsForLevel } from '../../shared/models/recipe-instructions';
import {
  isCompleteRecipeSnapshot,
  recipeFromAiRecipe,
  recipeSnapshotFromRecipe
} from './calendar-recipe.util';
import type { WeeklyPlanProposalMeal } from './weekly-planning.state';

const MEAL_ICONS: Record<MealType, IconName> = {
  breakfast: 'local_drink',
  lunch: 'menu_book',
  snack: 'playlist_add',
  dinner: 'kitchen'
};

const IMPROVE_SCOPES: RecipeImproveScope[] = [
  'details',
  'ingredients',
  'timing',
  'preparation',
  'guidance',
  'nutrition',
  'storage'
];

@Component({
  selector: 'app-weekly-plan-proposal-meal',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    TranslatePipe,
    IconComponent,
    ModalComponent,
    DifficultyPipe,
    RecipeDetailViewComponent
  ],
  template: `
    <article
      class="proposal-meal"
      [class.proposal-meal--expanded]="expanded"
      [attr.data-test]="'planning-proposal-meal-' + mealType"
    >
      <header class="proposal-meal__header">
        <label class="proposal-meal__select">
          <input
            type="checkbox"
            [checked]="selected"
            [attr.aria-label]="'calendar.planning.select_meal' | t: { meal: mealLabel, date: date }"
            data-test="proposal-meal-select"
            (change)="selectedChange.emit($any($event.target).checked)"
          />
        </label>
        <div class="proposal-meal__identity">
          <span class="proposal-meal__icon" aria-hidden="true">
            <app-icon [name]="mealIcon" [size]="20" [label]="null" />
          </span>
          <div class="proposal-meal__copy">
            <span class="proposal-meal__type">{{ mealLabel }}</span>
            <h3 data-test="planning-proposal-name">{{ meal.name }}</h3>
            <p>
              {{ meal.time }} {{ 'calendar.planning.minutes' | t
              }}<span *ngIf="meal.recipe"> · {{ meal.recipe.difficulty | difficulty }}</span>
            </p>
          </div>
        </div>
        <div class="proposal-meal__actions">
          <button
            type="button"
            class="proposal-meal__action"
            [attr.aria-expanded]="expanded"
            [disabled]="editing"
            data-test="proposal-meal-open"
            (click)="toggleDetails()"
          >
            <app-icon
              [name]="expanded ? 'expand_less' : 'expand_more'"
              [size]="18"
              [label]="null"
            />
            <span>{{
              (expanded
                ? 'calendar.planning.proposal.hide_recipe'
                : 'calendar.planning.proposal.open_recipe'
              ) | t
            }}</span>
          </button>
          <button
            *ngIf="recipe && expanded && !editing"
            type="button"
            class="proposal-meal__icon-action"
            data-test="proposal-meal-edit"
            [attr.aria-label]="'calendar.planning.proposal.edit_recipe' | t"
            (click)="beginEdit()"
          >
            <app-icon name="edit" [size]="18" [label]="null" />
          </button>
          <button
            *ngIf="recipe && expanded && !editing"
            type="button"
            class="proposal-meal__icon-action"
            data-test="proposal-meal-chat"
            [attr.aria-label]="'calendar.planning.proposal.ask_ai' | t"
            (click)="openChat()"
          >
            <app-icon name="smart_toy" [size]="18" [label]="null" />
          </button>
          <button
            *ngIf="canMoveEarlier"
            type="button"
            class="proposal-meal__icon-action"
            data-test="proposal-meal-move-earlier"
            [attr.aria-label]="'calendar.planning.proposal.move_earlier' | t"
            (click)="moveRequested.emit(-1)"
          >
            <app-icon name="chevron_left" [size]="18" [label]="null" />
          </button>
          <button
            *ngIf="canMoveLater"
            type="button"
            class="proposal-meal__icon-action"
            data-test="proposal-meal-move-later"
            [attr.aria-label]="'calendar.planning.proposal.move_later' | t"
            (click)="moveRequested.emit(1)"
          >
            <app-icon name="chevron_right" [size]="18" [label]="null" />
          </button>
        </div>
      </header>

      <div *ngIf="expanded" class="proposal-meal__detail">
        <p *ngIf="loadingRecipe" class="proposal-meal__status" role="status" aria-live="polite">
          {{ 'calendar.planning.proposal.generating_recipe' | t }}
        </p>
        <p *ngIf="recipeError" class="proposal-meal__error" role="alert">
          {{ 'calendar.planning.proposal.recipe_failed' | t }}
        </p>
        <ng-container *ngIf="recipe as currentRecipe">
          <app-recipe-detail-view
            [recipe]="currentRecipe"
            [embedded]="true"
            [showEmbeddedTitle]="true"
            [showServingsControl]="false"
            [servings]="1"
            [inlineEditing]="editing"
            [detailLevel]="detailLevel"
            [detailSection]="detailSection"
            [steps]="stepsFor(currentRecipe)"
            [difficultyLabel]="currentRecipe.difficulty | difficulty"
            (detailLevelChanged)="detailLevel = $event"
            (detailSectionChanged)="detailSection = $event"
          />
          <div *ngIf="editing" class="proposal-meal__edit-actions">
            <button
              type="button"
              class="proposal-meal__button"
              data-test="proposal-meal-cancel"
              (click)="cancelEdit()"
            >
              {{ 'calendar.planning.proposal.cancel_edit' | t }}
            </button>
            <button
              type="button"
              class="proposal-meal__button proposal-meal__button--primary"
              data-test="proposal-meal-save"
              (click)="saveEdit()"
            >
              {{ 'calendar.planning.proposal.save_edit' | t }}
            </button>
          </div>
        </ng-container>
      </div>
    </article>

    <app-modal
      *ngIf="chatOpen"
      [isOpen]="true"
      [title]="'calendar.planning.proposal.chat_title' | t"
      [size]="'lg'"
      [closable]="!chatBusy"
      [closeOnOverlay]="!chatBusy"
      [safeAreaAware]="true"
      (onClose)="closeChat()"
    >
      <section
        class="proposal-chat"
        data-test="proposal-chat-modal"
        [attr.aria-label]="'calendar.planning.proposal.chat_title' | t"
      >
        <div class="proposal-chat__messages" aria-live="polite" aria-relevant="additions">
          <p *ngIf="!chatMessages.length" class="proposal-chat__intro">
            {{ 'calendar.planning.proposal.chat_hint' | t }}
          </p>
          <article
            *ngFor="let message of chatMessages"
            class="proposal-chat__message"
            [class.proposal-chat__message--user]="message.role === 'user'"
          >
            <strong>{{
              message.role === 'user'
                ? ('calendar.replan_chat.user' | t)
                : ('calendar.replan_chat.assistant' | t)
            }}</strong>
            <p>{{ message.text }}</p>
          </article>
        </div>
        <label class="proposal-chat__field">
          <span>{{ 'calendar.planning.feedback' | t }}</span>
          <textarea
            [(ngModel)]="feedback"
            maxlength="1000"
            rows="3"
            [disabled]="chatBusy"
            [placeholder]="'calendar.planning.feedback_hint' | t"
            data-test="proposal-chat-feedback"
          ></textarea>
        </label>
        <p *ngIf="chatError" class="proposal-meal__error" role="alert">
          {{ 'calendar.planning.proposal.chat_failed' | t }}
        </p>
        <p *ngIf="chatBusy" class="proposal-meal__status" role="status" aria-live="polite">
          {{ 'calendar.replan_generating' | t }}
        </p>
        <app-recipe-detail-view
          *ngIf="chatProposal as candidate"
          [recipe]="candidate"
          [embedded]="true"
          [servings]="1"
          [showServingsControl]="false"
          [detailLevel]="detailLevel"
          [detailSection]="detailSection"
          [steps]="stepsFor(candidate)"
          [difficultyLabel]="candidate.difficulty | difficulty"
          (detailLevelChanged)="detailLevel = $event"
          (detailSectionChanged)="detailSection = $event"
        />
        <footer class="proposal-chat__actions">
          <button
            type="button"
            class="proposal-meal__button"
            [disabled]="chatBusy"
            (click)="closeChat()"
          >
            {{ 'common.cancel' | t }}
          </button>
          <button
            type="button"
            class="proposal-meal__button"
            data-test="proposal-chat-send"
            [disabled]="chatBusy || !feedback.trim()"
            [attr.aria-busy]="chatBusy"
            (click)="sendFeedback()"
          >
            {{ 'calendar.planning.proposal.chat_send' | t }}
          </button>
          <button
            *ngIf="chatProposal"
            type="button"
            class="proposal-meal__button proposal-meal__button--primary"
            data-test="proposal-chat-apply"
            [disabled]="chatBusy"
            (click)="applyChatProposal()"
          >
            {{ 'calendar.planning.proposal.chat_apply' | t }}
          </button>
        </footer>
      </section>
    </app-modal>
  `,
  styles: [
    `
      :host {
        display: block;
        min-width: 0;
      }
      .proposal-meal {
        min-width: 0;
        border-top: 1px solid var(--border-default);
      }
      .proposal-meal__header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        min-width: 0;
        padding: 14px 0;
      }
      .proposal-meal__select {
        display: grid;
        flex: 0 0 24px;
        width: 24px;
        min-height: 42px;
        place-items: center;
      }
      .proposal-meal__select input {
        width: 18px;
        height: 18px;
        margin: 0;
        accent-color: var(--primary);
      }
      .proposal-meal__identity {
        display: flex;
        align-items: center;
        gap: 12px;
        min-width: 0;
        flex: 1 1 auto;
      }
      .proposal-meal__icon {
        display: grid;
        flex: 0 0 42px;
        width: 42px;
        height: 42px;
        place-items: center;
        border-radius: 12px;
        background: var(--primary-subtle);
        color: var(--primary-dark);
      }
      .proposal-meal__copy {
        min-width: 0;
      }
      .proposal-meal__type {
        color: var(--text-secondary);
        font-size: 0.78rem;
        font-weight: 750;
      }
      .proposal-meal h3 {
        margin: 2px 0;
        font-size: 1rem;
        overflow-wrap: anywhere;
      }
      .proposal-meal__copy p {
        margin: 0;
        color: var(--text-secondary);
        font-size: 0.85rem;
      }
      .proposal-meal__actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex: 0 0 auto;
      }
      .proposal-meal__action,
      .proposal-meal__icon-action,
      .proposal-meal__button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        min-height: 40px;
        padding: 8px 11px;
        border: 1px solid var(--border-default);
        border-radius: 9px;
        background: var(--bg-secondary);
        color: var(--text-primary);
        font: inherit;
        font-weight: 650;
        cursor: pointer;
      }
      .proposal-meal__icon-action {
        width: 42px;
        padding: 0;
      }
      .proposal-meal__action:focus-visible,
      .proposal-meal__icon-action:focus-visible,
      .proposal-meal__button:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }
      .proposal-meal__detail {
        padding: 0 0 16px;
      }
      .proposal-meal__edit-actions,
      .proposal-chat__actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        padding-top: 12px;
      }
      .proposal-meal__button--primary {
        border-color: var(--primary);
        background: var(--primary);
        color: white;
      }
      .proposal-meal__button:disabled {
        opacity: 0.6;
        cursor: not-allowed;
      }
      .proposal-meal__status,
      .proposal-meal__error {
        margin: 8px 0;
        padding: 10px 12px;
        border-radius: 9px;
        background: var(--bg-tertiary);
        color: var(--text-secondary);
      }
      .proposal-meal__error {
        background: var(--color-error-50);
        color: var(--color-error-700);
      }
      .proposal-chat {
        display: grid;
        gap: 14px;
        min-width: 0;
      }
      .proposal-chat__messages {
        display: grid;
        gap: 10px;
        max-height: min(14rem, 30vh);
        overflow: auto;
      }
      .proposal-chat__intro {
        margin: 0;
        color: var(--text-secondary);
      }
      .proposal-chat__message {
        padding: 10px 12px;
        border-radius: 10px;
        background: var(--bg-tertiary);
      }
      .proposal-chat__message--user {
        background: var(--primary-subtle);
      }
      .proposal-chat__message p {
        margin: 4px 0 0;
        white-space: pre-wrap;
      }
      .proposal-chat__field {
        display: grid;
        gap: 6px;
        font-size: 0.9rem;
        font-weight: 650;
      }
      .proposal-chat__field textarea {
        box-sizing: border-box;
        width: 100%;
        min-height: 42px;
        padding: 9px 11px;
        border: 1px solid var(--border-default);
        border-radius: 9px;
        background: var(--bg-primary);
        color: var(--text-primary);
        font: inherit;
        font-weight: 400;
        resize: vertical;
      }
      @media (max-width: 560px) {
        .proposal-meal__header {
          align-items: flex-start;
          flex-direction: column;
        }
        .proposal-meal__actions {
          width: 100%;
          justify-content: flex-end;
        }
        .proposal-chat__actions {
          flex-wrap: wrap;
        }
        .proposal-chat__actions button {
          flex: 1 1 30%;
        }
      }
    `
  ]
})
export class WeeklyPlanProposalMealComponent implements OnDestroy {
  private readonly ai = inject(AiService);
  private readonly i18n = inject(I18nService);
  private readonly subscriptions = new Subscription();

  @Input({ required: true }) meal!: WeeklyPlanProposalMeal;
  @Input({ required: true }) mealType!: MealType;
  @Input({ required: true }) date!: string;
  @Input() householdMemberIds: string[] = [];
  @Input() guests: AIGuestPreferences[] = [];
  @Input() selected = false;
  @Input() canMoveEarlier = false;
  @Input() canMoveLater = false;
  @Output() changed = new EventEmitter<void>();
  @Output() selectedChange = new EventEmitter<boolean>();
  @Output() moveRequested = new EventEmitter<-1 | 1>();

  expanded = false;
  editing = false;
  loadingRecipe = false;
  recipeError = false;
  recipe: Recipe | null = null;
  detailLevel: DetailLevel = 'intermediate';
  detailSection: RecipeDetailSection = 'preparation';
  chatOpen = false;
  chatBusy = false;
  chatError = false;
  feedback = '';
  chatProposal: Recipe | null = null;
  chatCurrentRecipe: Recipe | null = null;
  chatMessages: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  private recipeBeforeEdit: Recipe | null = null;
  private chatSubscription?: Subscription;

  get mealLabel(): string {
    return this.i18n.t(MEAL_LABEL_KEYS[this.mealType] as TranslationKey);
  }

  get mealIcon(): IconName {
    return MEAL_ICONS[this.mealType] ?? 'menu_book';
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
    this.chatSubscription?.unsubscribe();
  }

  toggleDetails(): void {
    this.expanded = !this.expanded;
    if (this.expanded) this.ensureRecipe();
  }

  stepsFor(recipe: Recipe) {
    return recipeInstructionsForLevel(recipe, this.detailLevel);
  }

  beginEdit(): void {
    if (!this.recipe) return;
    this.recipeBeforeEdit = structuredClone(this.recipe);
    this.editing = true;
  }

  cancelEdit(): void {
    if (this.recipeBeforeEdit) this.recipe = structuredClone(this.recipeBeforeEdit);
    this.recipeBeforeEdit = null;
    this.editing = false;
  }

  saveEdit(): void {
    if (!this.recipe) return;
    this.updateMealFromRecipe();
    this.recipeBeforeEdit = null;
    this.editing = false;
    this.changed.emit();
  }

  openChat(): void {
    if (!this.recipe) return;
    this.chatCurrentRecipe = structuredClone(this.recipe);
    this.chatProposal = null;
    this.chatMessages = [];
    this.feedback = '';
    this.chatError = false;
    this.chatOpen = true;
  }

  closeChat(): void {
    if (this.chatBusy) return;
    this.chatOpen = false;
    this.chatProposal = null;
    this.chatCurrentRecipe = null;
    this.feedback = '';
  }

  sendFeedback(): void {
    const feedback = this.feedback.trim();
    if (!feedback || !this.chatCurrentRecipe || this.chatBusy) return;
    this.chatMessages = [...this.chatMessages, { role: 'user', text: feedback }];
    this.feedback = '';
    this.chatError = false;
    this.chatBusy = true;
    const request = {
      recipe: recipeSnapshotFromRecipe(this.chatCurrentRecipe),
      scopes: [...IMPROVE_SCOPES],
      feedback,
      householdMemberIds: [...this.householdMemberIds],
      guests: this.guests.map((guest) => ({ ...guest }))
    };
    this.chatSubscription?.unsubscribe();
    this.chatSubscription = this.ai.improveRecipe(request).subscribe({
      next: (result) => this.receiveChatProposal(result),
      error: () => this.failChatRequest()
    });
  }

  applyChatProposal(): void {
    if (!this.chatProposal || this.chatBusy) return;
    this.recipe = structuredClone(this.chatProposal);
    this.updateMealFromRecipe();
    this.changed.emit();
    this.chatOpen = false;
    this.chatProposal = null;
    this.chatCurrentRecipe = null;
  }

  private ensureRecipe(): void {
    if (this.recipeFromDraft()) return;
    this.loadingRecipe = true;
    this.recipeError = false;
    const time = Math.max(1, Math.min(360, Math.round(this.meal.time || 45)));
    this.subscriptions.add(
      this.ai
        .generateRecipe({
          recipeName: this.meal.name,
          ingredients: this.meal.ingredients.map((name, index) => ({
            id: `proposal-${index}`,
            name,
            quantity: 1,
            unit: 'unit'
          })),
          utensils: [],
          servings: Math.max(1, this.householdMemberIds.length),
          householdMemberIds: [...this.householdMemberIds],
          guests: this.guests.map((guest) => ({ ...guest })),
          difficulty: 'medium',
          detailLevel: this.detailLevel,
          dietaryRestrictions: [],
          allergies: [],
          preferences: [],
          cookingTime: { min: Math.max(1, time - 10), max: Math.min(360, time + 10) }
        })
        .subscribe({
          next: (candidate) => {
            this.loadingRecipe = false;
            if (!candidate || !isCompleteRecipeSnapshot(candidate)) {
              this.recipeError = true;
              return;
            }
            this.recipe = recipeFromAiRecipe(
              candidate,
              `draft-${this.date}-${this.mealType}`,
              this.mealType
            );
            this.updateMealFromRecipe();
            this.changed.emit();
          },
          error: () => {
            this.loadingRecipe = false;
            this.recipeError = true;
          }
        })
    );
  }

  private recipeFromDraft(): boolean {
    if (this.recipe) return true;
    const recipe = this.meal.recipe;
    if (!isCompleteRecipeSnapshot(recipe)) return false;
    this.recipe = recipeFromAiRecipe(recipe, `draft-${this.date}-${this.mealType}`, this.mealType);
    return true;
  }

  private updateMealFromRecipe(): void {
    if (!this.recipe) return;
    this.meal.recipe = recipeSnapshotFromRecipe(this.recipe);
    this.meal.name = this.recipe.name.trim();
    this.meal.ingredients = this.recipe.ingredients
      .map((ingredient) => ingredient.name.trim())
      .filter(Boolean);
    this.meal.time = this.recipe.totalTime;
  }

  private receiveChatProposal(result: AIRecipeImproveResponse | null): void {
    this.chatBusy = false;
    if (!result || !isCompleteRecipeSnapshot(result.proposal)) {
      this.failChatRequest();
      return;
    }
    this.chatProposal = recipeFromAiRecipe(
      result.proposal,
      `draft-${this.date}-${this.mealType}`,
      this.mealType
    );
    this.chatCurrentRecipe = structuredClone(this.chatProposal);
    this.chatMessages = [
      ...this.chatMessages,
      { role: 'assistant', text: this.i18n.t('calendar.planning.proposal.chat_ready' as never) }
    ];
    this.chatError = false;
  }

  private failChatRequest(): void {
    this.chatBusy = false;
    this.chatError = true;
  }
}
