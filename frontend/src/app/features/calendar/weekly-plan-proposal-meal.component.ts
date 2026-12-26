import { CommonModule } from '@angular/common';
import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  inject
} from '@angular/core';
import { defaultIfEmpty, Subscription } from 'rxjs';
import type { TranslationKey } from '../../core/i18n';
import { MEAL_LABEL_KEYS } from '../../core/i18n/labels';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { AiService } from '../../core/services/ai.service';
import { I18nService } from '../../core/services/i18n.service';
import { ButtonComponent } from '../../shared/components/ui/button/button.component';
import { IconButtonComponent } from '../../shared/components/ui/icon-button/icon-button.component';
import { IconComponent } from '../../shared/components/ui/icon/icon.component';
import type { IconName } from '../../shared/components/ui/icon/icon-paths';
import type { AIGuestPreferences, DetailLevel } from '../../shared/models/ai-config.model';
import type { MealType } from '../../shared/models/calendar.model';
import { recipeInstructionsForLevel } from '../../shared/models/recipe-instructions';
import type { Recipe } from '../../shared/models/recipe.model';
import { DifficultyPipe } from '../../shared/pipes/difficulty.pipe';
import {
  RecipeDetailViewComponent,
  type RecipeDetailSection
} from '../recipes/recipe-detail-view.component';
import {
  isCompleteRecipeSnapshot,
  recipeFromAiRecipe,
  recipeSnapshotFromRecipe
} from './calendar-recipe.util';
import { proposalMealFromRecipe, proposalRecipeRequest } from './weekly-plan-proposal.util';
import type { WeeklyPlanProposalMeal } from './weekly-planning.state';

const MEAL_ICONS: Record<MealType, IconName> = {
  breakfast: 'local_drink',
  lunch: 'menu_book',
  snack: 'playlist_add',
  dinner: 'kitchen'
};

@Component({
  selector: 'app-weekly-plan-proposal-meal',
  standalone: true,
  imports: [
    CommonModule,
    TranslatePipe,
    ButtonComponent,
    IconButtonComponent,
    IconComponent,
    DifficultyPipe,
    RecipeDetailViewComponent
  ],
  template: `
    <article class="proposal-meal" [attr.data-test]="'planning-proposal-meal-' + mealType">
      <header class="proposal-meal__header">
        <label class="proposal-meal__select">
          <input
            type="checkbox"
            [checked]="selected"
            [attr.aria-label]="
              'calendar.planning.select_meal'
                | t: { meal: mealLabel + ': ' + meal.name, date: dateLabel }
            "
            data-test="proposal-meal-select"
            (change)="selectedChange.emit($any($event.target).checked)"
          />
        </label>
        <span class="proposal-meal__icon" aria-hidden="true">
          <app-icon [name]="mealIcon" [size]="20" [label]="null" />
        </span>
        <div class="proposal-meal__copy">
          <span class="proposal-meal__type">{{ mealLabel }}</span>
          <h4 data-test="planning-proposal-name">{{ meal.name }}</h4>
          <p>
            {{ meal.time }} {{ 'calendar.planning.minutes' | t
            }}<span *ngIf="meal.recipe"> · {{ meal.recipe.difficulty | difficulty }}</span>
          </p>
        </div>
        <div class="proposal-meal__actions">
          <app-button
            class="proposal-meal__open"
            variant="outline"
            [fullWidth]="true"
            [touchTarget]="true"
            [expanded]="expanded"
            [disabled]="editing"
            data-test="proposal-meal-open"
            (onClick)="toggleDetails()"
          >
            <app-icon
              [name]="expanded ? 'expand_less' : 'expand_more'"
              [size]="18"
              [label]="null"
            />
            {{
              (expanded
                ? 'calendar.planning.proposal.hide_recipe'
                : 'calendar.planning.proposal.open_recipe'
              ) | t
            }}
          </app-button>
          <app-icon-button
            *ngIf="recipe && expanded && !editing"
            icon="edit"
            size="lg"
            data-test="proposal-meal-edit"
            [label]="'calendar.planning.proposal.edit_recipe' | t"
            (onClick)="beginEdit()"
          />
          <app-icon-button
            *ngIf="!editing"
            icon="smart_toy"
            size="lg"
            data-test="proposal-meal-chat"
            [label]="'calendar.planning.proposal.ask_ai' | t"
            (onClick)="chatRequested.emit()"
          />
          <app-icon-button
            *ngIf="canMoveEarlier && !editing"
            icon="chevron_left"
            size="lg"
            data-test="proposal-meal-move-earlier"
            [label]="'calendar.planning.proposal.move_earlier' | t"
            (onClick)="moveRequested.emit(-1)"
          />
          <app-icon-button
            *ngIf="canMoveLater && !editing"
            icon="chevron_right"
            size="lg"
            data-test="proposal-meal-move-later"
            [label]="'calendar.planning.proposal.move_later' | t"
            (onClick)="moveRequested.emit(1)"
          />
        </div>
      </header>

      <div *ngIf="expanded" class="proposal-meal__detail">
        <p *ngIf="loadingRecipe" class="proposal-meal__status" role="status">
          {{ 'calendar.planning.proposal.generating_recipe' | t }}
        </p>
        <div *ngIf="recipeError" class="proposal-meal__error" role="alert">
          <span>{{ 'calendar.planning.proposal.recipe_failed' | t }}</span>
          <app-button
            variant="outline"
            [touchTarget]="true"
            data-test="proposal-meal-retry"
            (onClick)="loadRecipe()"
            >{{ 'calendar.reintentar' | t }}</app-button
          >
        </div>
        <ng-container *ngIf="recipe as currentRecipe">
          <app-recipe-detail-view
            [recipe]="currentRecipe"
            [embedded]="true"
            [showEmbeddedTitle]="editing"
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
          <p *ngIf="editInvalid" class="proposal-meal__error" role="alert">
            {{ 'calendar.planning.proposal.edit_invalid' | t }}
          </p>
          <div *ngIf="editing" class="proposal-meal__edit-actions">
            <app-button
              variant="outline"
              [touchTarget]="true"
              data-test="proposal-meal-cancel"
              (onClick)="cancelEdit()"
              >{{ 'calendar.planning.proposal.cancel_edit' | t }}</app-button
            >
            <app-button
              [touchTarget]="true"
              data-test="proposal-meal-save"
              (onClick)="saveEdit()"
              >{{ 'calendar.planning.proposal.save_edit' | t }}</app-button
            >
          </div>
        </ng-container>
      </div>
    </article>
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
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2);
        min-width: 0;
        padding: var(--space-3) 0;
      }
      .proposal-meal__select {
        display: grid;
        flex: 0 0 44px;
        height: 44px;
        place-items: center;
        cursor: pointer;
      }
      .proposal-meal__select input {
        width: 18px;
        height: 18px;
        margin: 0;
        accent-color: var(--primary);
      }
      .proposal-meal__icon {
        display: grid;
        flex: 0 0 44px;
        height: 44px;
        place-items: center;
        border-radius: var(--radius-lg);
        background: var(--primary-subtle);
        color: var(--primary-dark);
      }
      .proposal-meal__copy {
        flex: 1 1 0;
        min-width: 0;
      }
      .proposal-meal__type,
      .proposal-meal__copy p {
        margin: 0;
        color: var(--text-secondary);
        font-size: var(--text-sm);
      }
      .proposal-meal h4 {
        margin: 0;
        font-size: var(--text-base);
        overflow-wrap: anywhere;
      }
      .proposal-meal__actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: flex-end;
        gap: var(--space-1);
      }
      .proposal-meal__detail {
        padding-bottom: var(--space-4);
      }
      .proposal-meal__edit-actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: var(--space-2);
        padding-top: var(--space-3);
      }
      .proposal-meal__status,
      .proposal-meal__error {
        margin: var(--space-2) 0;
        padding: var(--space-2) var(--space-3);
        border-radius: var(--radius-lg);
        background: var(--bg-tertiary);
        color: var(--text-secondary);
      }
      .proposal-meal__error {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2);
        background: var(--color-error-50);
        color: var(--color-error-700);
      }
      @media (max-width: 760px) {
        .proposal-meal__actions,
        .proposal-meal__open {
          flex-basis: 100%;
        }
      }
    `
  ]
})
export class WeeklyPlanProposalMealComponent implements OnChanges, OnDestroy {
  private readonly ai = inject(AiService);
  private readonly i18n = inject(I18nService);

  @Input({ required: true }) meal!: WeeklyPlanProposalMeal;
  @Input({ required: true }) mealType!: MealType;
  @Input({ required: true }) date!: string;
  @Input({ required: true }) dateLabel!: string;
  @Input() householdMemberIds: string[] = [];
  @Input() guests: AIGuestPreferences[] = [];
  @Input() selected = false;
  @Input() canMoveEarlier = false;
  @Input() canMoveLater = false;
  @Output() mealChange = new EventEmitter<WeeklyPlanProposalMeal>();
  @Output() selectedChange = new EventEmitter<boolean>();
  @Output() moveRequested = new EventEmitter<-1 | 1>();
  @Output() chatRequested = new EventEmitter<void>();

  expanded = false;
  editing = false;
  editInvalid = false;
  loadingRecipe = false;
  recipeError = false;
  recipe: Recipe | null = null;
  detailLevel: DetailLevel = 'intermediate';
  detailSection: RecipeDetailSection = 'preparation';
  private recipeRequest?: Subscription;

  get mealLabel(): string {
    return this.i18n.t(MEAL_LABEL_KEYS[this.mealType] as TranslationKey);
  }

  get mealIcon(): IconName {
    return MEAL_ICONS[this.mealType];
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['meal']) return;
    this.recipeRequest?.unsubscribe();
    this.loadingRecipe = false;
    this.recipeError = false;
    this.editing = false;
    this.editInvalid = false;
    this.recipe = this.recipeFromDraft();
    this.expanded = this.expanded && this.recipe !== null;
  }

  ngOnDestroy(): void {
    this.recipeRequest?.unsubscribe();
  }

  toggleDetails(): void {
    this.expanded = !this.expanded;
    if (this.expanded && !this.recipe && !this.loadingRecipe) this.loadRecipe();
  }

  stepsFor(recipe: Recipe) {
    return recipeInstructionsForLevel(recipe, this.detailLevel);
  }

  beginEdit(): void {
    this.editing = true;
  }

  cancelEdit(): void {
    this.recipe = this.recipeFromDraft();
    this.editing = false;
    this.editInvalid = false;
  }

  saveEdit(): void {
    if (!this.recipe) return;
    const snapshot = recipeSnapshotFromRecipe(this.recipe);
    this.editInvalid = !isCompleteRecipeSnapshot(snapshot);
    if (this.editInvalid) return;
    this.editing = false;
    this.mealChange.emit(proposalMealFromRecipe(snapshot));
  }

  loadRecipe(): void {
    this.loadingRecipe = true;
    this.recipeError = false;
    this.recipeRequest = this.ai
      .generateRecipe(
        proposalRecipeRequest(this.meal, this.householdMemberIds, this.guests, this.detailLevel)
      )
      .pipe(defaultIfEmpty(null))
      .subscribe({
        next: (candidate) => {
          this.loadingRecipe = false;
          this.recipeError = !isCompleteRecipeSnapshot(candidate);
          if (isCompleteRecipeSnapshot(candidate)) {
            this.mealChange.emit(proposalMealFromRecipe(candidate));
          }
        },
        error: () => {
          this.loadingRecipe = false;
          this.recipeError = true;
        }
      });
  }

  private recipeFromDraft(): Recipe | null {
    const recipe = this.meal.recipe;
    return isCompleteRecipeSnapshot(recipe)
      ? recipeFromAiRecipe(
          structuredClone(recipe),
          `draft-${this.date}-${this.mealType}`,
          this.mealType
        )
      : null;
  }
}
