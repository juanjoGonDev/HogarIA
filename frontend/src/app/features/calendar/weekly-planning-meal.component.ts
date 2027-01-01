import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { CalendarService } from '../../core/services/calendar.service';
import { I18nService } from '../../core/services/i18n.service';
import { RecipeService } from '../../core/services/recipe.service';
import { ToastService } from '../../core/services/toast.service';
import { dateLocale } from '../../core/time';
import { PlanningNavigationService } from './planning-navigation';
import { MEAL_LABEL_KEYS } from '../../core/i18n/labels';
import { IconComponent } from '../../shared/components/ui/icon/icon.component';
import type { CalendarMeal, Meal, MealType } from '../../shared/models/calendar.model';
import type { Recipe } from '../../shared/models/recipe.model';
import type {
  RecipeDetailLevel,
  RecipeInstructionStep
} from '../../shared/models/recipe-instructions';
import { addDays, parseISODate, startOfWeek, toISODate } from './calendar.util';
import { CalendarReplanComponent } from './calendar-replan.component';
import {
  RecipeDetailViewComponent,
  type RecipeDetailSection
} from '../recipes/recipe-detail-view.component';
import { DifficultyPipe } from '../../shared/pipes/difficulty.pipe';
import { recipeFromSnapshot, recipeSnapshotFromRecipe } from './calendar-recipe.util';
import { RECIPE_MEASUREMENT_UNITS } from '../recipes/recipe-detail.util';

@Component({
  selector: 'app-weekly-planning-meal',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    TranslatePipe,
    IconComponent,
    CalendarReplanComponent,
    RecipeDetailViewComponent,
    DifficultyPipe
  ],
  template: `
    <main class="planning-detail" data-test="planning-meal-detail">
      <a
        class="planning-detail__back"
        data-app-bar="back"
        [routerLink]="['/calendar/planning']"
        [queryParams]="{ tab: 'list' }"
      >
        <app-icon name="chevron_left" [size]="18" [label]="null" />
        {{ 'calendar.planning.detail.back' | t }}
      </a>
      <p *ngIf="interrupted()" class="planning-detail__notice" role="status">
        {{ 'calendar.planning.interrupted' | t }}
      </p>
      <p *ngIf="loading()" class="planning-detail__status" role="status">
        {{ 'calendar.planning.detail.loading' | t }}
      </p>
      <p *ngIf="loadFailed()" class="planning-detail__alert" role="alert">
        {{ 'calendar.planning.detail.load_failed' | t }}
      </p>
      <p *ngIf="notFound()" class="planning-detail__alert" role="alert">
        {{ 'calendar.planning.detail.not_found' | t }}
      </p>

      <ng-container *ngIf="meal() as current">
        <header class="planning-detail__header">
          <div>
            <p class="planning-detail__eyebrow">
              {{ formatDate(current.date) }} · {{ mealLabel(current.mealType) }}
            </p>
            <h1 *ngIf="!editing()">{{ current.title }}</h1>
            <label *ngIf="editing()" class="planning-detail__title-field">
              <span>{{ 'calendar.planning.detail.recipe' | t }}</span>
              <input
                name="mealName"
                [(ngModel)]="editName"
                required
                maxlength="200"
                data-test="planning-meal-name"
              />
            </label>
          </div>
          <div class="planning-detail__actions">
            <button
              type="button"
              class="planning-detail__button"
              *ngIf="!editing() && !current.isShared"
              (click)="beginEdit()"
            >
              {{ 'calendar.planning.detail.edit' | t }}
            </button>
            <button
              type="button"
              class="planning-detail__button planning-detail__button--primary"
              *ngIf="recipe() && !current.isShared && !current.completed && !editing()"
              data-test="planning-detail-replan"
              (click)="replan()"
            >
              {{ 'calendar.planning.detail.replan' | t }}
            </button>
            <ng-container *ngIf="editing()">
              <button
                type="button"
                class="planning-detail__button"
                [disabled]="saving()"
                (click)="cancelEdit()"
              >
                {{ 'calendar.planning.detail.cancel' | t }}
              </button>
              <button
                type="button"
                class="planning-detail__button planning-detail__button--primary"
                [disabled]="saving() || !editName.trim() || !validServings() || !isRecipeValid()"
                [attr.aria-busy]="saving()"
                data-test="planning-meal-save"
                (click)="saveEdits()"
              >
                {{
                  saving()
                    ? ('calendar.planning.detail.saving' | t)
                    : ('calendar.planning.detail.save' | t)
                }}
              </button>
            </ng-container>
          </div>
        </header>

        <p *ngIf="current.isShared" class="planning-detail__notice">
          {{ 'calendar.planning.detail.shared_readonly' | t }}
        </p>
        <section
          class="planning-detail__facts"
          [attr.aria-label]="'calendar.planning.detail.title' | t"
        >
          <div>
            <span>{{ 'calendar.planning.detail.date' | t }}</span
            ><strong>{{ formatDate(current.date) }}</strong>
          </div>
          <div>
            <span>{{ 'calendar.planning.detail.meal_type' | t }}</span
            ><strong>{{ mealLabel(current.mealType) }}</strong>
          </div>
          <div>
            <span>{{ 'calendar.planning.detail.time' | t }}</span
            ><strong *ngIf="!editing()">{{ current.time || '—' }}</strong>
            <input *ngIf="editing()" name="mealTime" type="time" [(ngModel)]="editTime" />
          </div>
          <div>
            <span>{{ 'calendar.planning.detail.servings' | t }}</span
            ><strong *ngIf="!editing()">{{ current.servings }}</strong>
            <input
              *ngIf="editing()"
              name="mealServings"
              type="number"
              min="1"
              max="100"
              step="1"
              [(ngModel)]="editServings"
              required
            />
          </div>
          <div>
            <span>{{ 'calendar.planning.detail.status' | t }}</span
            ><strong>{{
              current.completed
                ? ('calendar.planning.detail.completed' | t)
                : ('calendar.planning.detail.pending' | t)
            }}</strong>
          </div>
        </section>

        <section class="planning-detail__content">
          <article class="planning-detail__card" *ngIf="current.notes || editing()">
            <h2>{{ 'calendar.planning.detail.notes' | t }}</h2>
            <p *ngIf="!editing()" class="planning-detail__notes">{{ current.notes }}</p>
            <textarea
              *ngIf="editing()"
              name="mealNotes"
              rows="3"
              maxlength="4000"
              [(ngModel)]="editNotes"
              [attr.aria-describedby]="'planning-meal-notes-hint'"
              data-test="planning-meal-notes"
            ></textarea>
            <small *ngIf="editing()" id="planning-meal-notes-hint">{{
              'calendar.planning.detail.notes_hint' | t
            }}</small>
          </article>
          <app-recipe-detail-view
            *ngIf="recipeForDisplay() as fullRecipe; else missingRecipe"
            [recipe]="fullRecipe"
            [embedded]="true"
            [showEmbeddedTitle]="false"
            [showServingsControl]="false"
            [inlineEditing]="editing()"
            [servings]="editing() ? editServings : current.servings"
            [detailLevel]="detailLevel"
            [detailSection]="detailSection"
            [steps]="recipeSteps(fullRecipe)"
            [difficultyLabel]="fullRecipe.difficulty | difficulty"
            (servingsChanged)="setServings($event)"
            (detailSectionChanged)="detailSection = $event"
            (detailLevelChanged)="detailLevel = $event"
            (detailTabKeydown)="handleRecipeDetailTabKeydown($event.event, $event.index)"
          />
          <ng-template #missingRecipe>
            <article class="planning-detail__card planning-detail__empty-recipe">
              <h2>{{ 'calendar.planning.detail.recipe' | t }}</h2>
              <p>{{ 'calendar.planning.detail.recipe_unavailable' | t }}</p>
              <button
                *ngIf="!editing() && !current.completed && !current.isShared"
                type="button"
                class="planning-detail__button planning-detail__button--primary"
                data-test="planning-detail-replan-missing"
                (click)="replan()"
              >
                {{ 'calendar.planning.detail.replan' | t }}
              </button>
            </article>
          </ng-template>
        </section>
        <p *ngIf="saveFailed()" class="planning-detail__alert" role="alert">
          {{ 'calendar.planning.detail.save_failed' | t }}
        </p>
      </ng-container>
    </main>
    <app-calendar-replan
      *ngIf="isReplanModalOpen()"
      [weekStart]="replanRange().start"
      [weekEnd]="replanRange().end"
      [initialSelectedIds]="replanMealIds()"
      [initialFeedback]="replanFeedback"
      [navigationReturnUrl]="detailReturnUrl()"
      (feedbackChange)="replanFeedback = $event"
      (closed)="closeReplanModal()"
      (applied)="onReplanApplied()"
    />
  `,
  styles: [
    `
      :host {
        display: block;
        min-width: 0;
      }
      .planning-detail {
        width: min(100%, 1000px);
        min-width: 0;
        margin: 0 auto;
        padding: 20px 24px 48px;
        color: var(--text-primary);
      }
      .planning-detail__back {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        min-height: 44px;
        margin-bottom: 18px;
        color: var(--text-secondary);
        text-decoration: none;
        font-weight: 650;
      }
      .planning-detail__header {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 18px;
        margin-bottom: 22px;
      }
      .planning-detail__eyebrow {
        margin: 0 0 6px;
        color: var(--primary-dark);
        font-size: 0.84rem;
        font-weight: 750;
        text-transform: capitalize;
      }
      .planning-detail h1 {
        margin: 0;
        font-size: clamp(1.45rem, 3vw, 2rem);
        overflow-wrap: anywhere;
      }
      .planning-detail__title-field {
        display: grid;
        gap: var(--space-1);
        min-width: 0;
        color: var(--text-secondary);
        font-size: var(--text-xs);
        font-weight: var(--font-medium);
      }
      .planning-detail__title-field input,
      .planning-detail__facts input,
      .planning-detail__card textarea {
        box-sizing: border-box;
        width: 100%;
        min-width: 0;
        min-height: 44px;
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        background: var(--bg-primary);
        color: var(--text-primary);
        font: inherit;
      }
      .planning-detail__card textarea {
        min-height: 90px;
        resize: vertical;
      }
      .planning-detail__title-field input:focus-visible,
      .planning-detail__facts input:focus-visible,
      .planning-detail__card textarea:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }
      .planning-detail__actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .planning-detail__button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-height: var(--button-control-height);
        padding: 8px 14px;
        border: 1px solid var(--border-default);
        border-radius: 10px;
        background: var(--bg-secondary);
        color: var(--text-primary);
        font: inherit;
        font-weight: 700;
        cursor: pointer;
      }
      .planning-detail__button:focus-visible,
      .planning-detail__back:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }
      .planning-detail__button:disabled {
        opacity: 0.6;
        cursor: not-allowed;
      }
      .planning-detail__button--primary {
        border-color: var(--primary);
        background: var(--primary-fill);
        color: #fff;
      }
      .planning-detail__facts {
        display: grid;
        grid-template-columns: repeat(5, minmax(0, 1fr));
        gap: 10px;
        margin-bottom: 18px;
      }
      .planning-detail__facts > div {
        display: grid;
        gap: 6px;
        min-width: 0;
        padding: 13px;
        border: 1px solid var(--border-default);
        border-radius: 12px;
        background: var(--bg-secondary);
      }
      .planning-detail__facts span {
        color: var(--text-secondary);
        font-size: 0.82rem;
      }
      .planning-detail__facts strong {
        overflow-wrap: anywhere;
      }
      .planning-detail__content {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 14px;
      }
      .planning-detail__card {
        min-width: 0;
        padding: 18px;
        border: 1px solid var(--border-default);
        border-radius: 14px;
        background: var(--bg-secondary);
      }
      .planning-detail__card h2 {
        margin: 0 0 10px;
        font-size: 1rem;
      }
      .planning-detail__card p {
        margin: 0;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        color: var(--text-secondary);
      }
      .planning-detail__card p + p {
        margin-top: 10px;
      }
      .planning-detail__card ul,
      .planning-detail__card ol {
        margin: 0;
        padding-left: 22px;
      }
      .planning-detail__card li + li {
        margin-top: 7px;
      }
      .planning-detail__card dl {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin: 0;
      }
      .planning-detail__card dl > div {
        display: flex;
        gap: 5px;
        padding: 8px 10px;
        border-radius: 8px;
        background: var(--bg-tertiary);
      }
      .planning-detail__card dt {
        color: var(--text-secondary);
      }
      .planning-detail__card dd {
        margin: 0;
        font-weight: 700;
      }
      .planning-detail__card small {
        color: var(--text-secondary);
      }
      app-recipe-detail-view {
        display: block;
        min-width: 0;
      }
      .planning-detail__notice,
      .planning-detail__status {
        padding: 13px;
        border-radius: 10px;
        background: var(--bg-tertiary);
        color: var(--text-secondary);
      }
      .planning-detail__alert {
        padding: 12px;
        border: 1px solid var(--color-error-100);
        border-radius: 10px;
        background: var(--color-error-50);
        color: var(--color-error-700);
      }
      @media (max-width: 760px) {
        .planning-detail {
          padding: 14px 14px 28px;
        }
        .planning-detail__header {
          flex-direction: column;
        }
        .planning-detail__facts {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .planning-detail__content {
          grid-template-columns: 1fr;
        }
        .planning-detail__actions {
          width: 100%;
        }
        .planning-detail__actions > button {
          flex: 1 1 auto;
        }
      }
      @media (max-width: 389px) {
        .planning-detail {
          padding-inline: 10px;
        }
        .planning-detail__facts {
          gap: 7px;
        }
        .planning-detail__facts > div {
          padding: 10px;
        }
      }
    `
  ]
})
export class WeeklyPlanningMealComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly calendar = inject(CalendarService);
  private readonly recipes = inject(RecipeService);
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(ToastService);
  private readonly planningNavigation = inject(PlanningNavigationService);
  readonly interrupted = signal(this.planningNavigation.consumeInterruptedOperation());
  readonly meal = signal<CalendarMeal | null>(null);
  readonly recipe = signal<Recipe | null>(null);
  readonly editRecipe = signal<Recipe | null>(null);
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
  readonly notFound = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly saveFailed = signal(false);
  readonly isReplanModalOpen = signal(false);
  detailLevel: RecipeDetailLevel = 'intermediate';
  detailSection: RecipeDetailSection = 'preparation';
  editName = '';
  editTime = '';
  editServings = 2;
  editNotes = '';
  replanFeedback = '';
  private request?: Subscription;
  private routeSubscription?: Subscription;

  ngOnInit(): void {
    this.routeSubscription = this.route.paramMap.subscribe((params) => {
      const mealId = params.get('mealId');
      if (mealId) this.loadMeal(mealId);
      else this.notFound.set(true);
    });
  }

  ngOnDestroy(): void {
    this.request?.unsubscribe();
    this.routeSubscription?.unsubscribe();
  }

  mealLabel(type: MealType): string {
    return this.i18n.t(MEAL_LABEL_KEYS[type]);
  }

  formatDate(iso: string): string {
    const date = parseISODate(iso);
    return date
      ? new Intl.DateTimeFormat(dateLocale(), {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric'
        }).format(date)
      : iso;
  }

  beginEdit(): void {
    const current = this.meal();
    if (!current || current.isShared) return;
    this.editName = current.title;
    this.editTime = current.time ?? '';
    this.editServings = current.servings;
    this.editNotes = current.notes ?? '';
    this.editRecipe.set(this.recipe() ? structuredClone(this.recipe()!) : null);
    this.saveFailed.set(false);
    this.editing.set(true);
  }

  cancelEdit(): void {
    if (this.saving()) return;
    this.editing.set(false);
    this.editRecipe.set(null);
    this.saveFailed.set(false);
  }

  validServings(): boolean {
    return (
      Number.isInteger(Number(this.editServings)) &&
      Number(this.editServings) >= 1 &&
      Number(this.editServings) <= 100
    );
  }

  isRecipeValid(): boolean {
    const draft = this.editRecipe();
    return (
      !draft ||
      (this.hasValidRecipeBasics(draft) &&
        this.hasValidIngredients(draft) &&
        this.hasValidInstructions(draft) &&
        this.hasValidRecipeExtras(draft))
    );
  }

  recipeForDisplay(): Recipe | null {
    return this.editing() ? this.editRecipe() : this.recipe();
  }

  recipeSteps(recipe: Recipe): RecipeInstructionStep[] {
    return recipe.instructionsByLevel?.[this.detailLevel] ?? recipe.steps ?? [];
  }

  setServings(value: number | string): void {
    if (!this.editing()) return;
    const servings = Number(value);
    if (Number.isInteger(servings) && servings >= 1 && servings <= 100) {
      this.editServings = servings;
    }
  }

  handleRecipeDetailTabKeydown(event: KeyboardEvent, index: number): void {
    const sections: RecipeDetailSection[] = ['preparation', 'ingredients', 'guidance', 'storage'];
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % sections.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + sections.length) % sections.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = sections.length - 1;
    else return;

    event.preventDefault();
    this.detailSection = sections[nextIndex]!;
    const tabList = (event.currentTarget as HTMLElement).closest('[role="tablist"]');
    tabList?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
  }

  saveEdits(): void {
    const current = this.meal();
    const name = this.editName.trim();
    if (
      !current ||
      current.isShared ||
      this.saving() ||
      !name ||
      !this.validServings() ||
      !this.isRecipeValid()
    ) {
      return;
    }
    this.saving.set(true);
    this.saveFailed.set(false);
    const recipeDraft = this.editRecipe();
    if (recipeDraft) recipeDraft.name = name;
    const update: Partial<Meal> = {
      customMeal: name,
      time: this.editTime.trim() || null,
      servings: Number(this.editServings),
      notes: this.editNotes.trim() || null
    };
    if (recipeDraft) {
      update.recipeId = null;
      update.recipeSnapshot = recipeSnapshotFromRecipe(recipeDraft) as unknown as Record<
        string,
        unknown
      >;
    }
    this.calendar.updateMeal(current.id, update).subscribe(
      (saved) => {
        this.saving.set(false);
        if (!saved) {
          this.saveFailed.set(true);
          return;
        }
        this.editing.set(false);
        this.editRecipe.set(null);
        this.toast.success(this.i18n.t('calendar.planning.detail.saved'));
        this.loadMeal(current.id);
      },
      () => {
        this.saving.set(false);
        this.saveFailed.set(true);
      }
    );
  }

  replan(): void {
    const current = this.meal();
    if (!current || current.isShared || current.completed) return;
    this.isReplanModalOpen.set(true);
  }

  replanRange(): { start: string; end: string } {
    const current = this.meal();
    const monday = startOfWeek(parseISODate(current?.date ?? '') ?? new Date());
    return { start: toISODate(monday), end: toISODate(addDays(monday, 6)) };
  }

  replanMealIds(): string[] {
    const current = this.meal();
    return current ? [current.id] : [];
  }

  detailReturnUrl(): string {
    const current = this.meal();
    return current
      ? `/calendar/planning/meals/${encodeURIComponent(current.id)}`
      : '/calendar/planning';
  }

  closeReplanModal(): void {
    this.isReplanModalOpen.set(false);
  }

  onReplanApplied(): void {
    this.isReplanModalOpen.set(false);
    const current = this.meal();
    if (current) this.loadMeal(current.id);
  }

  private loadMeal(id: string): void {
    this.request?.unsubscribe();
    this.loading.set(true);
    this.loadFailed.set(false);
    this.notFound.set(false);
    this.meal.set(null);
    this.recipe.set(null);
    this.request = this.calendar.getMealById(id).subscribe({
      next: (meal) => {
        this.loading.set(false);
        this.meal.set(meal);
        this.notFound.set(!meal);
        if (!meal) return;
        const snapshotRecipe = recipeFromSnapshot(
          meal.recipeSnapshot,
          `meal-${meal.id}`,
          meal.mealType
        );
        if (snapshotRecipe) {
          this.recipe.set(snapshotRecipe);
          return;
        }
        if (meal.recipeId && !meal.isShared) {
          this.request = this.recipes.getRecipe(meal.recipeId).subscribe((recipe) => {
            this.recipe.set(recipe);
          });
        }
      },
      error: () => {
        this.loading.set(false);
        this.loadFailed.set(true);
      }
    });
  }

  private isValidDuration(value: number, allowZero: boolean): boolean {
    return Number.isInteger(value) && value >= (allowZero ? 0 : 1) && value <= 1440;
  }

  private hasValidRecipeBasics(recipe: Recipe): boolean {
    const calories = recipe.calories ?? recipe.nutrition?.calories ?? null;
    return (
      !!recipe.name.trim() &&
      !!recipe.description.trim() &&
      (recipe.cuisine == null || !!recipe.cuisine.trim()) &&
      ['easy', 'medium', 'hard'].includes(recipe.difficulty) &&
      this.isValidDuration(recipe.totalTime, false) &&
      this.isValidDuration(recipe.prepTime, false) &&
      this.isValidDuration(recipe.cookTime, true) &&
      (recipe.restTime == null || this.isValidDuration(recipe.restTime, true)) &&
      (calories == null || (Number.isFinite(calories) && calories > 0))
    );
  }

  private hasValidIngredients(recipe: Recipe): boolean {
    return (
      recipe.ingredients.length >= 1 &&
      recipe.ingredients.length <= 80 &&
      recipe.ingredients.every(
        (ingredient) =>
          !!ingredient.name.trim() &&
          Number.isFinite(ingredient.quantity) &&
          ingredient.quantity > 0 &&
          RECIPE_MEASUREMENT_UNITS.includes(ingredient.unit) &&
          (ingredient.substitutes?.length ?? 0) <= 10 &&
          (ingredient.substitutes ?? []).every((substitute) => !!substitute.trim())
      )
    );
  }

  private hasValidInstructions(recipe: Recipe): boolean {
    const levels = recipe.instructionsByLevel
      ? [
          recipe.instructionsByLevel.basic,
          recipe.instructionsByLevel.intermediate,
          recipe.instructionsByLevel.expert
        ]
      : [recipe.steps ?? []];
    return levels.every(
      (steps) =>
        steps.length >= 1 &&
        steps.length <= 30 &&
        steps.every(
          (step) =>
            !!step.instruction.trim() &&
            (step.duration == null || this.isValidDuration(step.duration, false)) &&
            (step.timerDuration == null || this.isValidDuration(step.timerDuration, false)) &&
            (!step.temperature || Number.isFinite(step.temperature.value))
        )
    );
  }

  private hasValidRecipeExtras(recipe: Recipe): boolean {
    const guidance = recipe.guidance;
    const nutritionValues = recipe.nutrition ? Object.values(recipe.nutrition) : [];
    return (
      recipe.utensils.length <= 30 &&
      recipe.tags.length <= 30 &&
      this.validStringList(guidance?.appliances, 10) &&
      this.validStringList(guidance?.parallelTasks, 10) &&
      this.validStringList(guidance?.tipsAndVariations, 10) &&
      (!recipe.storage || (!!recipe.storage.method.trim() && !!recipe.storage.duration.trim())) &&
      nutritionValues.every((value) => value == null || (Number.isFinite(value) && value >= 0))
    );
  }

  private validStringList(values: string[] | undefined, limit: number): boolean {
    return !values || (values.length <= limit && values.every((value) => !!value.trim()));
  }
}
