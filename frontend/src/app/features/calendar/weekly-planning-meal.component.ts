import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { CalendarService } from '../../core/services/calendar.service';
import { I18nService } from '../../core/services/i18n.service';
import { RecipeService } from '../../core/services/recipe.service';
import { ToastService } from '../../core/services/toast.service';
import { dateLocale } from '../../core/time';
import { PlanningNavigationService } from './planning-navigation';
import { MEAL_LABEL_KEYS } from '../../core/i18n/labels';
import type { TranslationKey } from '../../core/i18n';
import { IconComponent } from '../../shared/components/ui/icon/icon.component';
import type { CalendarMeal, Meal, MealType } from '../../shared/models/calendar.model';
import type { Recipe } from '../../shared/models/recipe.model';
import { addDays, parseISODate, startOfWeek, toISODate } from './calendar.util';

type RecipeSnapshot = Record<string, unknown>;

@Component({
  selector: 'app-weekly-planning-meal',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, TranslatePipe, IconComponent],
  template: `
    <main class="planning-detail" data-test="planning-meal-detail">
      <a
        class="planning-detail__back"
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
            <h1>{{ current.title }}</h1>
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
              *ngIf="!current.isShared && !current.completed && !editing()"
              (click)="replan()"
            >
              {{ 'calendar.planning.detail.replan' | t }}
            </button>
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
            ><strong>{{ current.time || '—' }}</strong>
          </div>
          <div>
            <span>{{ 'calendar.planning.detail.servings' | t }}</span
            ><strong>{{ current.servings }}</strong>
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

        <form
          *ngIf="editing()"
          class="planning-detail__editor"
          (ngSubmit)="saveEdits()"
          data-test="planning-meal-editor"
        >
          <label>
            <span>{{ 'calendar.planning.detail.recipe' | t }}</span>
            <input
              name="mealName"
              [(ngModel)]="editName"
              required
              maxlength="200"
              data-test="planning-meal-name"
            />
          </label>
          <div class="planning-detail__editor-grid">
            <label>
              <span>{{ 'calendar.planning.detail.time' | t }}</span>
              <input name="mealTime" type="time" [(ngModel)]="editTime" />
            </label>
            <label>
              <span>{{ 'calendar.planning.detail.servings' | t }}</span>
              <input
                name="mealServings"
                type="number"
                min="1"
                max="100"
                step="1"
                [(ngModel)]="editServings"
                required
              />
            </label>
          </div>
          <label>
            <span>{{ 'calendar.planning.detail.notes' | t }}</span>
            <textarea
              name="mealNotes"
              rows="5"
              maxlength="4000"
              [(ngModel)]="editNotes"
              [attr.aria-describedby]="'planning-meal-notes-hint'"
            ></textarea>
            <small id="planning-meal-notes-hint">{{
              'calendar.planning.detail.notes_hint' | t
            }}</small>
          </label>
          <p *ngIf="saveFailed()" class="planning-detail__alert" role="alert">
            {{ 'calendar.planning.detail.save_failed' | t }}
          </p>
          <div class="planning-detail__actions">
            <button
              type="button"
              class="planning-detail__button"
              [disabled]="saving()"
              (click)="cancelEdit()"
            >
              {{ 'calendar.planning.detail.cancel' | t }}
            </button>
            <button
              type="submit"
              class="planning-detail__button planning-detail__button--primary"
              [disabled]="saving() || !editName.trim() || !validServings()"
              [attr.aria-busy]="saving()"
            >
              {{
                saving()
                  ? ('calendar.planning.detail.saving' | t)
                  : ('calendar.planning.detail.save' | t)
              }}
            </button>
          </div>
        </form>

        <section *ngIf="!editing()" class="planning-detail__content">
          <article class="planning-detail__card" *ngIf="recipeDescription() || current.notes">
            <h2>
              {{
                recipeDescription()
                  ? ('calendar.planning.detail.description' | t)
                  : ('calendar.planning.detail.notes' | t)
              }}
            </h2>
            <p *ngIf="recipeDescription()">{{ recipeDescription() }}</p>
            <p *ngIf="current.notes" class="planning-detail__notes">{{ current.notes }}</p>
          </article>
          <article class="planning-detail__card" *ngIf="recipeIngredients().length">
            <h2>{{ 'calendar.planning.detail.ingredients' | t }}</h2>
            <ul>
              <li *ngFor="let ingredient of recipeIngredients()">{{ ingredient }}</li>
            </ul>
          </article>
          <article class="planning-detail__card" *ngIf="recipeInstructions().length">
            <h2>{{ 'calendar.planning.detail.instructions' | t }}</h2>
            <ol>
              <li *ngFor="let instruction of recipeInstructions()">{{ instruction }}</li>
            </ol>
          </article>
          <article class="planning-detail__card" *ngIf="nutrition() as facts">
            <h2>{{ 'calendar.planning.detail.nutrition' | t }}</h2>
            <dl>
              <div *ngFor="let fact of facts">
                <dt>{{ fact.label }}</dt>
                <dd>{{ fact.value }}</dd>
              </div>
            </dl>
          </article>
        </section>
      </ng-container>
    </main>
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
      .planning-detail__actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .planning-detail__button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-height: 42px;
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
        background: var(--primary);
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
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 14px;
      }
      .planning-detail__card,
      .planning-detail__editor {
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
      .planning-detail__editor {
        display: grid;
        gap: 14px;
      }
      .planning-detail__editor label {
        display: grid;
        gap: 6px;
        min-width: 0;
        font-weight: 650;
      }
      .planning-detail__editor input,
      .planning-detail__editor textarea {
        box-sizing: border-box;
        width: 100%;
        min-width: 0;
        min-height: 42px;
        padding: 9px 11px;
        border: 1px solid var(--border-default);
        border-radius: 9px;
        background: var(--bg-primary);
        color: var(--text-primary);
        font: inherit;
        font-weight: 400;
      }
      .planning-detail__editor textarea {
        resize: vertical;
      }
      .planning-detail__editor small {
        color: var(--text-secondary);
        font-weight: 400;
      }
      .planning-detail__editor-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 12px;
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
      @media (max-width: 380px) {
        .planning-detail {
          padding-inline: 10px;
        }
        .planning-detail__facts {
          gap: 7px;
        }
        .planning-detail__facts > div {
          padding: 10px;
        }
        .planning-detail__editor-grid {
          grid-template-columns: 1fr;
        }
      }
    `
  ]
})
export class WeeklyPlanningMealComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly calendar = inject(CalendarService);
  private readonly recipes = inject(RecipeService);
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(ToastService);
  private readonly planningNavigation = inject(PlanningNavigationService);
  readonly interrupted = signal(this.planningNavigation.consumeInterruptedOperation());
  readonly meal = signal<CalendarMeal | null>(null);
  readonly recipe = signal<Recipe | null>(null);
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
  readonly notFound = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly saveFailed = signal(false);
  editName = '';
  editTime = '';
  editServings = 2;
  editNotes = '';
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
    this.saveFailed.set(false);
    this.editing.set(true);
  }

  cancelEdit(): void {
    if (this.saving()) return;
    this.editing.set(false);
    this.saveFailed.set(false);
  }

  validServings(): boolean {
    return (
      Number.isInteger(Number(this.editServings)) &&
      Number(this.editServings) >= 1 &&
      Number(this.editServings) <= 100
    );
  }

  saveEdits(): void {
    const current = this.meal();
    const name = this.editName.trim();
    if (!current || current.isShared || this.saving() || !name || !this.validServings()) return;
    this.saving.set(true);
    this.saveFailed.set(false);
    const update: Partial<Meal> = {
      recipeId: null,
      customMeal: name,
      time: this.editTime.trim() || null,
      servings: Number(this.editServings),
      notes: this.editNotes.trim() || null
    };
    this.calendar.updateMeal(current.id, update).subscribe(
      (saved) => {
        this.saving.set(false);
        if (!saved) {
          this.saveFailed.set(true);
          return;
        }
        this.editing.set(false);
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
    const monday = startOfWeek(parseISODate(current.date) ?? new Date());
    const startDate = toISODate(monday);
    const endDate = toISODate(addDays(monday, 6));
    void this.router.navigate(['/calendar/planning/replan'], {
      queryParams: {
        startDate,
        endDate,
        mealIds: current.id,
        returnUrl: `/calendar/planning/meals/${encodeURIComponent(current.id)}`
      }
    });
  }

  recipeDescription(): string | null {
    return this.recipe()?.description ?? this.snapshotString('description');
  }

  recipeIngredients(): string[] {
    const ingredients = this.recipe()?.ingredients;
    if (ingredients?.length)
      return ingredients.map((item) => `${item.quantity} ${item.unit} ${item.name}`.trim());
    return this.snapshotList('ingredients');
  }

  recipeInstructions(): string[] {
    const recipe = this.recipe();
    const recipeSteps = recipe?.instructionsByLevel?.basic ?? recipe?.steps;
    if (recipeSteps?.length) return recipeSteps.map((step) => step.instruction);
    return this.snapshotList('instructions');
  }

  nutrition(): Array<{ label: string; value: string }> | null {
    const raw = (this.recipe()?.nutrition ?? this.snapshotRecord('nutrition')) as
      Record<string, unknown> | undefined;
    if (!raw) return null;
    const labels: Record<string, TranslationKey> = {
      calories: 'calendar.planning.detail.calories',
      protein: 'calendar.planning.detail.protein',
      carbs: 'calendar.planning.detail.carbs',
      fat: 'calendar.planning.detail.fat',
      fiber: 'calendar.planning.detail.fiber'
    };
    const units: Record<string, string> = {
      calories: 'kcal',
      protein: 'g',
      carbs: 'g',
      fat: 'g',
      fiber: 'g'
    };
    return Object.entries(labels)
      .filter(([key]) => typeof raw[key] === 'number')
      .map(([key, label]) => ({ label: this.i18n.t(label), value: `${raw[key]} ${units[key]}` }));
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
        if (meal?.recipeId && !meal.isShared) {
          this.request = this.recipes
            .getRecipe(meal.recipeId)
            .subscribe((recipe) => this.recipe.set(recipe));
        }
      },
      error: () => {
        this.loading.set(false);
        this.loadFailed.set(true);
      }
    });
  }

  private snapshotRecord(key: string): RecipeSnapshot | undefined {
    const value = this.meal()?.recipeSnapshot?.[key];
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as RecipeSnapshot)
      : undefined;
  }

  private snapshotString(key: string): string | null {
    const value = this.meal()?.recipeSnapshot?.[key];
    return typeof value === 'string' && value.trim() ? value : null;
  }

  private snapshotList(key: string): string[] {
    const value = this.meal()?.recipeSnapshot?.[key];
    if (!Array.isArray(value)) return [];
    return value.flatMap((item) => (typeof item === 'string' ? [item] : []));
  }
}
