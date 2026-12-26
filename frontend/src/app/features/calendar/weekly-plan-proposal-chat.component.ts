import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, OnDestroy, Output, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  concatMap,
  defaultIfEmpty,
  from,
  map,
  Observable,
  of,
  Subscription,
  switchMap,
  tap,
  toArray
} from 'rxjs';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { AiService } from '../../core/services/ai.service';
import { ButtonComponent } from '../../shared/components/ui/button/button.component';
import { ModalComponent } from '../../shared/components/ui/modal/modal.component';
import type {
  AIGuestPreferences,
  AIRecipeResponse,
  DetailLevel,
  RecipeImproveScope
} from '../../shared/models/ai-config.model';
import type { MealType } from '../../shared/models/calendar.model';
import { recipeInstructionsForLevel } from '../../shared/models/recipe-instructions';
import type { Recipe } from '../../shared/models/recipe.model';
import { DifficultyPipe } from '../../shared/pipes/difficulty.pipe';
import {
  RecipeDetailViewComponent,
  type RecipeDetailSection
} from '../recipes/recipe-detail-view.component';
import { isCompleteRecipeSnapshot, recipeFromAiRecipe } from './calendar-recipe.util';
import { proposalRecipeRequest } from './weekly-plan-proposal.util';
import type { WeeklyPlanProposalMeal } from './weekly-planning.state';

export interface ProposalChatTarget {
  date: string;
  type: MealType;
  meal: WeeklyPlanProposalMeal;
}

export interface ProposalChatResult {
  date: string;
  type: MealType;
  recipe: AIRecipeResponse;
}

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
  selector: 'app-weekly-plan-proposal-chat',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    TranslatePipe,
    ButtonComponent,
    ModalComponent,
    DifficultyPipe,
    RecipeDetailViewComponent
  ],
  template: `
    <app-modal
      [isOpen]="true"
      [title]="'calendar.planning.proposal.chat_title' | t"
      size="lg"
      [closeOnOverlay]="!busy"
      [safeAreaAware]="true"
      (onClose)="closed.emit()"
    >
      <section class="proposal-chat" data-test="proposal-chat-modal">
        <p class="proposal-chat__hint">{{ 'calendar.planning.proposal.chat_hint' | t }}</p>
        <div
          class="proposal-chat__targets"
          role="group"
          [attr.aria-label]="'calendar.planning.proposal.chat_targets' | t"
        >
          <button
            *ngFor="let target of targets; let index = index"
            type="button"
            class="proposal-chat__target"
            data-test="proposal-chat-target"
            [class.is-active]="index === activeIndex"
            [attr.aria-pressed]="index === activeIndex"
            (click)="activeIndex = index"
          >
            {{ candidates[index]?.name ?? target.meal.name }}
          </button>
        </div>
        <ul *ngIf="messages.length" class="proposal-chat__messages">
          <li *ngFor="let message of messages">{{ message }}</li>
        </ul>
        <label class="proposal-chat__field">
          <span>{{ 'calendar.planning.feedback' | t }}</span>
          <textarea
            [(ngModel)]="feedback"
            maxlength="1000"
            rows="3"
            [disabled]="busy"
            [placeholder]="'calendar.planning.feedback_hint' | t"
            data-test="proposal-chat-feedback"
          ></textarea>
        </label>
        <p *ngIf="failed" class="proposal-chat__error" role="alert">
          {{ 'calendar.planning.proposal.chat_failed' | t }}
        </p>
        <p class="proposal-chat__status" role="status">
          <span *ngIf="busy">{{
            'calendar.planning.proposal.chat_progress'
              | t: { current: completed + 1, total: targets.length }
          }}</span>
          <span *ngIf="!busy && candidates.length">{{
            'calendar.planning.proposal.chat_ready' | t
          }}</span>
        </p>
        <app-recipe-detail-view
          *ngIf="activeRecipe as candidate"
          [recipe]="candidate"
          [embedded]="true"
          [showEmbeddedTitle]="true"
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
          <app-button
            variant="outline"
            [touchTarget]="true"
            data-test="proposal-chat-cancel"
            (onClick)="closed.emit()"
            >{{ 'common.cancel' | t }}</app-button
          >
          <app-button
            [variant]="candidates.length ? 'outline' : 'primary'"
            [touchTarget]="true"
            [disabled]="!feedback.trim()"
            [loading]="busy"
            data-test="proposal-chat-send"
            (onClick)="send()"
            >{{ 'calendar.planning.proposal.chat_send' | t }}</app-button
          >
          <app-button
            *ngIf="candidates.length"
            [touchTarget]="true"
            [disabled]="busy"
            data-test="proposal-chat-apply"
            (onClick)="apply()"
            >{{ 'calendar.planning.proposal.chat_apply' | t }}</app-button
          >
        </footer>
      </section>
    </app-modal>
  `,
  styles: [
    `
      .proposal-chat {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-3);
        min-width: 0;
      }
      .proposal-chat__hint,
      .proposal-chat__status {
        margin: 0;
        color: var(--text-secondary);
      }
      .proposal-chat__status:empty {
        display: none;
      }
      .proposal-chat__targets {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
        max-height: 30vh;
        overflow: auto;
      }
      .proposal-chat__target {
        min-height: 44px;
        max-width: 100%;
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        background: var(--bg-secondary);
        color: var(--text-primary);
        font: inherit;
        text-align: left;
        overflow-wrap: anywhere;
        cursor: pointer;
      }
      .proposal-chat__target.is-active {
        border-color: var(--primary);
        background: var(--primary-subtle);
        color: var(--primary-dark);
      }
      .proposal-chat__target:focus-visible,
      .proposal-chat__field textarea:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }
      .proposal-chat__messages {
        display: grid;
        gap: var(--space-2);
        max-height: 30vh;
        margin: 0;
        padding: 0;
        overflow: auto;
        list-style: none;
      }
      .proposal-chat__messages li {
        padding: var(--space-2) var(--space-3);
        border-radius: var(--radius-lg);
        background: var(--primary-subtle);
        overflow-wrap: anywhere;
        white-space: pre-wrap;
      }
      .proposal-chat__field {
        display: grid;
        gap: var(--space-2);
        font-weight: var(--font-medium);
      }
      .proposal-chat__field textarea {
        box-sizing: border-box;
        width: 100%;
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        background: var(--bg-primary);
        color: var(--text-primary);
        font: inherit;
        resize: vertical;
      }
      .proposal-chat__error {
        margin: 0;
        padding: var(--space-2) var(--space-3);
        border-radius: var(--radius-lg);
        background: var(--color-error-50);
        color: var(--color-error-700);
      }
      .proposal-chat__actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: var(--space-2);
      }
    `
  ]
})
export class WeeklyPlanProposalChatComponent implements OnDestroy {
  private readonly ai = inject(AiService);

  @Input({ required: true }) targets: ProposalChatTarget[] = [];
  @Input() householdMemberIds: string[] = [];
  @Input() guests: AIGuestPreferences[] = [];
  @Output() closed = new EventEmitter<void>();
  @Output() applied = new EventEmitter<ProposalChatResult[]>();

  activeIndex = 0;
  busy = false;
  failed = false;
  completed = 0;
  feedback = '';
  messages: string[] = [];
  candidates: Recipe[] = [];
  detailLevel: DetailLevel = 'intermediate';
  detailSection: RecipeDetailSection = 'preparation';
  private recipes: AIRecipeResponse[] = [];
  private readonly bases = new Map<number, AIRecipeResponse>();
  private request?: Subscription;

  get activeRecipe(): Recipe | null {
    return this.candidates[this.activeIndex] ?? null;
  }

  ngOnDestroy(): void {
    this.request?.unsubscribe();
  }

  stepsFor(recipe: Recipe) {
    return recipeInstructionsForLevel(recipe, this.detailLevel);
  }

  send(): void {
    const feedback = this.feedback.trim();
    if (!feedback || this.busy) return;
    this.busy = true;
    this.failed = false;
    this.completed = 0;
    this.request = from(this.targets.map((_, index) => index))
      .pipe(
        concatMap((index) =>
          this.currentRecipe(index).pipe(
            switchMap((recipe) =>
              this.ai.improveRecipe({
                recipe,
                scopes: [...IMPROVE_SCOPES],
                feedback,
                householdMemberIds: [...this.householdMemberIds],
                guests: this.guests.map((guest) => ({ ...guest }))
              })
            ),
            defaultIfEmpty(null),
            map((response) => this.requireComplete(response?.proposal)),
            tap(() => this.completed++)
          )
        ),
        toArray()
      )
      .subscribe({
        next: (recipes) => {
          this.busy = false;
          this.recipes = recipes;
          this.candidates = recipes.map((recipe, index) =>
            recipeFromAiRecipe(recipe, `draft-chat-${index}`, this.targets[index]!.type)
          );
          this.messages = [...this.messages, feedback];
          this.feedback = '';
        },
        error: () => {
          this.busy = false;
          this.failed = true;
        }
      });
  }

  apply(): void {
    if (this.busy || !this.recipes.length) return;
    this.applied.emit(
      this.targets.map(({ date, type }, index) => ({ date, type, recipe: this.recipes[index]! }))
    );
  }

  private currentRecipe(index: number): Observable<AIRecipeResponse> {
    const meal = this.targets[index]!.meal;
    const recipe = this.recipes[index] ?? meal.recipe ?? this.bases.get(index);
    if (recipe) return of(recipe);
    return this.ai
      .generateRecipe(
        proposalRecipeRequest(meal, this.householdMemberIds, this.guests, this.detailLevel)
      )
      .pipe(
        defaultIfEmpty(null),
        map((candidate) => this.requireComplete(candidate)),
        tap((candidate) => this.bases.set(index, candidate))
      );
  }

  private requireComplete(recipe: unknown): AIRecipeResponse {
    if (!isCompleteRecipeSnapshot(recipe)) throw new Error('INCOMPLETE_RECIPE');
    return recipe;
  }
}
