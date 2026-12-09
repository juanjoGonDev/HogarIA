import { CommonModule } from '@angular/common';
import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  signal,
  inject
} from '@angular/core';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { FormsModule } from '@angular/forms';
import { ConfirmService } from '../../core/services/confirm.service';
import { I18nService } from '../../core/services/i18n.service';
import { ToastService } from '../../core/services/toast.service';
import { ButtonComponent } from '../../shared/components/ui/button/button.component';
import { IconComponent } from '../../shared/components/ui/icon/icon.component';
import { Recipe } from '../../shared/models/recipe.model';
import { RecipeInstructionStep } from '../../shared/models/recipe-instructions';
import { TimerComponent, type TimerState } from '../../shared/components/ui/timer/timer.component';
import type { TranslationKey } from '../../core/i18n';
import { scaleRecipeQuantity } from './recipe-detail.util';
import { RecipeStepPhotoComponent } from './recipe-step-photo.component';
import { RecipeStepVideoPlayerComponent } from './recipe-step-video-player.component';

interface TimerSnapshot {
  state: TimerState;
  currentTime: number;
}

interface ActiveRecipeTimer {
  index: number;
  stepNumber: number;
  instruction: string;
  currentTime: number;
}

interface ManualCookingTimer {
  id: number;
  name: string;
  durationSeconds: number;
}

type CookingMobilePanel = 'steps' | 'timers';

@Component({
  selector: 'app-recipe-cooking-view',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    TranslatePipe,
    ButtonComponent,
    IconComponent,
    TimerComponent,
    RecipeStepPhotoComponent,
    RecipeStepVideoPlayerComponent
  ],
  template: `
    <section
      class="recipe-cooking"
      [class.recipe-cooking--timers]="mobilePanel() === 'timers'"
      data-test="recipe-cooking-view"
    >
      <div class="recipe-cooking__sticky" data-test="cooking-sticky-header">
        <div class="recipe-cooking__sticky-progress">
          <p
            class="recipe-cooking__step-progress"
            data-test="cooking-step-progress"
            aria-live="polite"
            aria-atomic="true"
          >
            {{
              'recipes.cooking.step_progress'
                | t: { current: focusedStepIndex() + 1, total: steps.length }
            }}
          </p>
          <div
            class="recipe-cooking__progress-track"
            role="progressbar"
            [attr.aria-label]="'recipes.cooking.step_progress_label' | t"
            [attr.aria-valuemin]="0"
            [attr.aria-valuemax]="steps.length"
            [attr.aria-valuenow]="focusedStepIndex() + 1"
            [attr.aria-valuetext]="
              'recipes.cooking.step_progress'
                | t: { current: focusedStepIndex() + 1, total: steps.length }
            "
          >
            <span [style.width.%]="stepProgressPercent()"></span>
          </div>
        </div>
        <app-button
          variant="ghost"
          size="icon"
          [touchTarget]="true"
          data-test="cooking-exit"
          (onClick)="exit.emit()"
        >
          <app-icon name="close" [size]="18" [label]="null" />
          <span class="recipe-cooking__visually-hidden">{{ 'recipes.cooking.exit' | t }}</span>
        </app-button>
      </div>

      <header class="recipe-cooking__header">
        <div class="recipe-cooking__heading">
          <p class="recipe-cooking__eyebrow">{{ 'recipes.cooking.title' | t }}</p>
          <h1 id="recipe-cooking-title" tabindex="-1" data-test="recipe-cooking-title">
            {{ recipe.name }}
          </h1>
          <p class="recipe-cooking__time">
            <span>{{ 'recipes.total_time' | t }}</span>
            {{ 'recipes.min' | t: { n: recipe.totalTime } }}
          </p>
          <p
            class="recipe-cooking__visually-hidden"
            data-test="cooking-completion-status"
            role="status"
            aria-live="polite"
            aria-atomic="true"
            [attr.aria-label]="'recipes.cooking.completed_progress_label' | t"
          >
            {{
              'recipes.cooking.completed_progress'
                | t: { current: completedSteps().size, total: steps.length }
            }}
          </p>
        </div>

        <div class="recipe-cooking__servings" [attr.aria-label]="'recipes.cooking.servings' | t">
          <span class="recipe-cooking__servings-label">{{ 'recipes.cooking.servings' | t }}</span>
          <div class="recipe-cooking__servings-control">
            <app-button
              variant="outline"
              size="icon"
              [touchTarget]="true"
              [disabled]="servings <= 1"
              (onClick)="adjustServings(-1)"
            >
              <span aria-hidden="true">−</span>
              <span class="recipe-cooking__visually-hidden">{{
                'recipes.cooking.servings_decrease' | t
              }}</span>
            </app-button>
            <input
              type="number"
              min="1"
              step="1"
              [value]="servings"
              [attr.aria-label]="'recipes.cooking.servings' | t"
              (change)="setServingsFromInput($event)"
              data-test="cooking-serving-count"
            />
            <app-button
              variant="outline"
              size="icon"
              [touchTarget]="true"
              [disabled]="servings >= maxSafeInteger"
              (onClick)="adjustServings(1)"
            >
              <span aria-hidden="true">+</span>
              <span class="recipe-cooking__visually-hidden">{{
                'recipes.cooking.servings_increase' | t
              }}</span>
            </app-button>
          </div>
        </div>
      </header>

      <p
        *ngIf="recipe.guidance?.batchCookingWarning"
        class="recipe-cooking__warning"
        data-test="cooking-batch-warning"
        role="note"
      >
        <app-icon name="error_outline" [size]="16" [label]="null" />
        <strong>{{ 'recipes.batch_cooking_warning_heading' | t }}:</strong>
        {{ recipe.guidance?.batchCookingWarning }}
      </p>

      <nav
        class="recipe-cooking__mobile-tabs"
        role="tablist"
        [attr.aria-label]="'recipes.cooking.mobile_tabs' | t"
        data-test="cooking-mobile-tabs"
        (keydown)="onMobileTabKeydown($event)"
      >
        <button
          id="recipe-cooking-tab-steps"
          type="button"
          role="tab"
          [class.recipe-cooking__mobile-tab--active]="mobilePanel() === 'steps'"
          [attr.aria-selected]="mobilePanel() === 'steps'"
          [attr.tabindex]="mobilePanel() === 'steps' ? 0 : -1"
          aria-controls="recipe-cooking-panel-steps"
          data-test="cooking-tab-steps"
          (click)="selectMobilePanel('steps')"
        >
          {{ 'recipes.cooking.tab_steps' | t }}
        </button>
        <button
          id="recipe-cooking-tab-timers"
          type="button"
          role="tab"
          [class.recipe-cooking__mobile-tab--active]="mobilePanel() === 'timers'"
          [attr.aria-selected]="mobilePanel() === 'timers'"
          [attr.tabindex]="mobilePanel() === 'timers' ? 0 : -1"
          aria-controls="recipe-cooking-panel-timers"
          data-test="cooking-tab-timers"
          (click)="selectMobilePanel('timers')"
        >
          {{ 'recipes.cooking.tab_timers' | t }}
        </button>
      </nav>

      <button
        type="button"
        class="recipe-cooking__ingredients-toggle"
        [attr.aria-expanded]="mobileIngredientsExpanded()"
        aria-controls="recipe-cooking-mobile-ingredients"
        (click)="toggleMobileIngredients()"
      >
        <span>{{
          (mobileIngredientsExpanded()
            ? 'recipes.cooking.ingredients_hide'
            : 'recipes.cooking.ingredients_show'
          ) | t
        }}</span>
        <app-icon
          [name]="mobileIngredientsExpanded() ? 'expand_less' : 'expand_more'"
          [size]="18"
          [label]="null"
        />
      </button>
      <section
        *ngIf="mobileIngredientsExpanded()"
        id="recipe-cooking-mobile-ingredients"
        class="recipe-cooking__mobile-ingredients"
        [attr.aria-label]="'dashboard.ingredients' | t"
      >
        <ul class="recipe-cooking__ingredient-list">
          <li *ngFor="let ingredient of recipe.ingredients" data-test="cooking-ingredient">
            <strong>
              {{ scaledQuantity(ingredient.quantity) | number: '1.0-2' }} {{ ingredient.unit }}
            </strong>
            <span>{{ ingredient.name }}</span>
            <span *ngIf="ingredient.isOptional" class="recipe-cooking__optional">{{
              'recipes.optional' | t
            }}</span>
          </li>
        </ul>
      </section>

      <button
        *ngIf="primaryActiveTimer() as pillTimer"
        type="button"
        class="recipe-cooking__timer-pill"
        data-test="cooking-active-timer-pill"
        (click)="selectMobilePanel('timers')"
      >
        <app-icon name="schedule" [size]="20" [label]="null" />
        <span class="recipe-cooking__timer-pill-label">{{
          'recipes.paso_n' | t: { n: pillTimer.stepNumber }
        }}</span>
        <strong>{{ formatTime(pillTimer.currentTime) }}</strong>
        <span class="recipe-cooking__visually-hidden">{{
          'recipes.cooking.timer_pill_open' | t
        }}</span>
      </button>

      <div class="recipe-cooking__layout">
        <section
          id="recipe-cooking-panel-steps"
          class="recipe-cooking__steps"
          [attr.aria-label]="'recipes.cooking.steps_label' | t"
          role="tabpanel"
          aria-labelledby="recipe-cooking-tab-steps"
          data-test="cooking-step-panel"
        >
          <ol class="recipe-cooking__timeline" data-test="cooking-step-list">
            <li
              *ngFor="let step of steps; let index = index"
              class="recipe-cooking__step"
              [class.recipe-cooking__step--focused]="focusedStepIndex() === index"
              [class.recipe-cooking__step--complete]="isStepComplete(index)"
              [attr.data-step-number]="step.stepNumber"
              data-test="recipe-cooking-step"
            >
              <div class="recipe-cooking__marker" aria-hidden="true">
                <span>{{ step.stepNumber }}</span>
              </div>

              <div class="recipe-cooking__step-content">
                <header class="recipe-cooking__step-heading">
                  <button
                    type="button"
                    class="recipe-cooking__step-focus"
                    [attr.aria-current]="focusedStepIndex() === index ? 'step' : null"
                    (click)="focusStep(index)"
                  >
                    <span>{{ 'recipes.paso_n' | t: { n: step.stepNumber } }}</span>
                    <span class="recipe-cooking__visually-hidden">{{
                      'recipes.cooking.focus_step' | t: { n: step.stepNumber }
                    }}</span>
                  </button>
                  <span *ngIf="step.duration" class="recipe-cooking__duration">
                    {{ 'recipes.min' | t: { n: step.duration } }}
                  </span>
                  <label
                    class="recipe-cooking__step-check"
                    [attr.data-test]="'cooking-step-check-' + step.stepNumber"
                  >
                    <input
                      type="checkbox"
                      [checked]="isStepComplete(index)"
                      [attr.aria-label]="'recipes.cooking.check_step' | t: { n: step.stepNumber }"
                      (change)="setStepComplete(index, $event)"
                    />
                    <span aria-hidden="true"></span>
                    <span class="recipe-cooking__step-check-label">{{
                      (isStepComplete(index)
                        ? 'recipes.cooking.step_undo'
                        : 'recipes.cooking.step_done'
                      ) | t
                    }}</span>
                  </label>
                </header>

                <app-recipe-step-video-player
                  *ngIf="
                    cookingModeActive &&
                      focusedStepIndex() === index &&
                      step.videoId &&
                      !isStepVideoFailed(step);
                    else recipeStepPhotoFallback
                  "
                  [recipeId]="recipe.id"
                  [videoId]="step.videoId"
                  [video]="step.video ?? null"
                  (videoUnavailable)="onStepVideoUnavailable(step)"
                />
                <ng-template #recipeStepPhotoFallback>
                  <ng-container *ngIf="cookingModeActive && focusedStepIndex() === index">
                    <app-recipe-step-photo
                      class="recipe-cooking__photo"
                      [instruction]="step.instruction"
                      [image]="step.image"
                      [imageAttribution]="step.imageAttribution ?? null"
                      [cookingMode]="true"
                    />
                    <div
                      *ngIf="step.videoId && isStepVideoFailed(step)"
                      class="recipe-cooking__video-fallback"
                      data-test="recipe-step-video-fallback"
                    >
                      <p role="status" aria-live="polite">
                        {{ 'recipes.cooking.video_fallback' | t }}
                      </p>
                      <app-button
                        variant="outline"
                        data-test="recipe-step-video-fallback-retry"
                        (onClick)="retryStepVideo(step)"
                      >
                        {{ 'recipes.cooking.video_retry' | t }}
                      </app-button>
                    </div>
                  </ng-container>
                </ng-template>
                <p class="recipe-cooking__instruction">{{ step.instruction }}</p>
                <p *ngIf="step.temperature" class="recipe-cooking__temperature">
                  {{
                    'recipes.step_temperature_value'
                      | t: { value: step.temperature.value, unit: step.temperature.unit }
                  }}
                </p>
                <p *ngIf="step.tips" class="recipe-cooking__tip">
                  <app-icon name="help_outline" [size]="16" [label]="null" /> {{ step.tips }}
                </p>
                <p *ngIf="step.warning" class="recipe-cooking__warning">
                  <app-icon name="error_outline" [size]="16" [label]="null" /> {{ step.warning }}
                </p>
              </div>
            </li>
          </ol>

          <ng-container *ngFor="let step of steps; let index = index">
            <section
              *ngIf="step.timerRequired && step.timerDuration"
              class="recipe-cooking__timer"
              [hidden]="focusedStepIndex() !== index"
              [attr.aria-label]="'recipes.timer_paso' | t: { n: step.stepNumber }"
              [attr.data-test]="'cooking-timer-step-' + step.stepNumber"
            >
              <app-timer
                #stepTimer
                [duration]="timerDurationSeconds(step)"
                [label]="'recipes.timer_paso' | t: { n: step.stepNumber }"
                [compact]="true"
                [pauseRequiresConfirmation]="true"
                (timerStart)="onTimerStart(index, step)"
                (timerPauseRequested)="confirmStepTimerPause(stepTimer, step)"
                (timerPause)="onTimerPause(index)"
                (timerReset)="onTimerReset(index, step)"
                (timerTick)="onTimerTick(index, $event)"
                (timerComplete)="onTimerComplete(index, step)"
              />
            </section>
          </ng-container>

          <nav
            class="recipe-cooking__step-navigation"
            data-test="cooking-thumb-bar"
            [attr.aria-label]="'recipes.cooking.step_navigation' | t"
          >
            <app-button
              variant="outline"
              size="icon"
              [touchTarget]="true"
              [disabled]="focusedStepIndex() === 0"
              data-test="cooking-previous-step"
              (onClick)="focusStep(focusedStepIndex() - 1)"
            >
              <app-icon name="chevron_left" [size]="18" [label]="null" />
              <span class="recipe-cooking__visually-hidden">{{
                'recipes.cooking.previous_step' | t
              }}</span>
            </app-button>
            <app-button
              class="recipe-cooking__thumb-done"
              [variant]="isStepComplete(focusedStepIndex()) ? 'outline' : 'primary'"
              [touchTarget]="true"
              data-test="cooking-thumb-done"
              (onClick)="completeFocusedStepAndAdvance()"
            >
              <app-icon name="check" [size]="20" [label]="null" />
              {{
                (isStepComplete(focusedStepIndex())
                  ? 'recipes.cooking.step_completed'
                  : 'recipes.cooking.step_done'
                ) | t
              }}
            </app-button>
            <app-button
              variant="outline"
              size="icon"
              [touchTarget]="true"
              [disabled]="focusedStepIndex() >= steps.length - 1"
              data-test="cooking-next-step"
              (onClick)="focusStep(focusedStepIndex() + 1)"
            >
              <app-icon name="chevron_right" [size]="18" [label]="null" />
              <span class="recipe-cooking__visually-hidden">{{
                'recipes.cooking.next_step' | t
              }}</span>
            </app-button>
          </nav>
        </section>

        <aside
          id="recipe-cooking-panel-timers"
          class="recipe-cooking__rail"
          role="tabpanel"
          aria-labelledby="recipe-cooking-tab-timers"
          data-test="cooking-timer-panel"
        >
          <section
            class="recipe-cooking__manual-timers"
            [attr.aria-label]="'recipes.cooking.timers_title' | t"
            data-test="cooking-manual-timers"
          >
            <div class="recipe-cooking__timer-heading">
              <h3>{{ 'recipes.cooking.timers_title' | t }}</h3>
              <app-button
                variant="outline"
                [touchTarget]="true"
                [expanded]="showManualTimerForm()"
                controls="recipe-cooking-new-timer-form"
                data-test="cooking-add-timer"
                (onClick)="toggleManualTimerForm()"
              >
                <app-icon name="add" [size]="16" [label]="null" />
                {{ 'recipes.cooking.add_timer' | t }}
              </app-button>
            </div>

            <p class="recipe-cooking__notification-help">
              {{ 'recipes.cooking.timer_notification_help' | t }}
              <app-button
                *ngIf="notificationPermission() === 'default'"
                variant="ghost"
                [touchTarget]="true"
                data-test="cooking-enable-notifications"
                (onClick)="enableTimerNotifications()"
              >
                {{ 'recipes.cooking.enable_timer_notifications' | t }}
              </app-button>
            </p>

            <form
              *ngIf="showManualTimerForm()"
              id="recipe-cooking-new-timer-form"
              class="recipe-cooking__timer-form"
              data-test="cooking-new-timer-form"
              (ngSubmit)="addManualTimer()"
            >
              <label for="recipe-cooking-timer-name">{{ 'recipes.cooking.timer_name' | t }}</label>
              <input
                id="recipe-cooking-timer-name"
                name="timerName"
                type="text"
                maxlength="80"
                required
                [placeholder]="'recipes.cooking.timer_name_placeholder' | t"
                [(ngModel)]="manualTimerName"
                [attr.aria-invalid]="manualTimerError() ? 'true' : null"
                [attr.aria-describedby]="manualTimerError() ? 'recipe-cooking-timer-error' : null"
                data-test="cooking-timer-name"
              />
              <div class="recipe-cooking__timer-duration-fields">
                <label>
                  <span>{{ 'recipes.cooking.timer_minutes' | t }}</span>
                  <input
                    name="timerMinutes"
                    type="number"
                    min="0"
                    step="1"
                    required
                    [(ngModel)]="manualTimerMinutes"
                    data-test="cooking-timer-minutes"
                  />
                </label>
                <label>
                  <span>{{ 'recipes.cooking.timer_seconds' | t }}</span>
                  <input
                    name="timerSeconds"
                    type="number"
                    min="0"
                    max="59"
                    step="1"
                    required
                    [(ngModel)]="manualTimerSeconds"
                    data-test="cooking-timer-seconds"
                  />
                </label>
              </div>
              <p
                *ngIf="manualTimerError() as error"
                id="recipe-cooking-timer-error"
                class="recipe-cooking__timer-error"
                role="alert"
                data-test="cooking-timer-error"
              >
                {{ error | t }}
              </p>
              <div class="recipe-cooking__timer-form-actions">
                <app-button
                  variant="ghost"
                  type="button"
                  [touchTarget]="true"
                  (onClick)="toggleManualTimerForm(false)"
                >
                  {{ 'common.cancel' | t }}
                </app-button>
                <app-button variant="primary" type="submit" [touchTarget]="true">
                  {{ 'recipes.cooking.create_timer' | t }}
                </app-button>
              </div>
            </form>

            <p *ngIf="manualTimers().length === 0" class="recipe-cooking__timer-empty">
              {{ 'recipes.cooking.timer_empty' | t }}
            </p>
            <ul
              *ngIf="manualTimers().length > 0"
              class="recipe-cooking__manual-timer-list"
              data-test="cooking-timer-list"
            >
              <li
                *ngFor="let timer of manualTimers(); trackBy: trackManualTimer"
                class="recipe-cooking__manual-timer"
                [attr.data-timer-id]="timer.id"
                data-test="cooking-manual-timer"
              >
                <app-timer
                  #manualTimer
                  [duration]="timer.durationSeconds"
                  [label]="timer.name"
                  [compact]="true"
                  [pauseRequiresConfirmation]="true"
                  (timerStart)="onManualTimerStart()"
                  (timerPauseRequested)="confirmTimerPause(manualTimer, timer.name)"
                  (timerComplete)="onManualTimerComplete(timer)"
                />
                <app-button
                  variant="ghost"
                  size="icon"
                  [touchTarget]="true"
                  data-test="cooking-delete-timer"
                  (onClick)="deleteManualTimer(timer)"
                >
                  <app-icon name="delete" [size]="18" [label]="null" />
                  <span class="recipe-cooking__visually-hidden">{{
                    'recipes.cooking.delete_timer_named' | t: { name: timer.name }
                  }}</span>
                </app-button>
              </li>
            </ul>

            <section
              *ngIf="activeRecipeTimers().length > 0"
              class="recipe-cooking__active-timers"
              data-test="cooking-active-timers"
              [attr.aria-label]="'recipes.cooking.active_timers' | t"
            >
              <h4>{{ 'recipes.cooking.active_timers' | t }}</h4>
              <ul>
                <li *ngFor="let timer of activeRecipeTimers(); trackBy: trackActiveRecipeTimer">
                  <button type="button" (click)="focusTimerStep(timer.index)">
                    <span>{{ 'recipes.paso_n' | t: { n: timer.stepNumber } }}</span>
                    <span>{{ timer.instruction }}</span>
                    <strong>{{ formatTime(timer.currentTime) }}</strong>
                    <span class="recipe-cooking__visually-hidden">{{
                      'recipes.cooking.focus_timer' | t: { n: timer.stepNumber }
                    }}</span>
                  </button>
                </li>
              </ul>
            </section>
          </section>

          <section
            class="recipe-cooking__ingredients"
            [attr.aria-label]="'dashboard.ingredients' | t"
          >
            <h3>{{ 'dashboard.ingredients' | t }}</h3>
            <ul class="recipe-cooking__ingredient-list">
              <li *ngFor="let ingredient of recipe.ingredients" data-test="cooking-ingredient">
                <strong>
                  {{ scaledQuantity(ingredient.quantity) | number: '1.0-2' }} {{ ingredient.unit }}
                </strong>
                <span>{{ ingredient.name }}</span>
                <span *ngIf="ingredient.isOptional" class="recipe-cooking__optional">{{
                  'recipes.optional' | t
                }}</span>
                <span *ngIf="ingredient.preparation" class="recipe-cooking__ingredient-note">
                  {{ ingredient.preparation }}
                </span>
              </li>
            </ul>
          </section>
        </aside>
      </div>
    </section>
  `,
  styles: [
    `
      :host {
        display: block;
        width: 100%;
        min-width: 0;
        max-width: 100%;
      }

      :host([hidden]) {
        display: none !important;
      }

      .recipe-cooking {
        --recipe-cooking-focus: var(--color-primary-700);
        box-sizing: border-box;
        width: 100%;
        min-width: 0;
        max-width: 100%;
        color: var(--text-primary);
      }

      :host-context([data-theme='dark']) .recipe-cooking {
        --recipe-cooking-focus: var(--color-primary-300);
      }

      .recipe-cooking__header {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: start;
        gap: var(--space-4);
        padding-bottom: var(--space-4);
        border-bottom: 1px solid var(--border-default);
      }

      .recipe-cooking__sticky {
        position: sticky;
        top: 0;
        z-index: 5;
        display: grid;
        grid-template-columns: minmax(0, 1fr) 44px;
        align-items: center;
        gap: var(--space-3);
        width: 100%;
        min-width: 0;
        padding: var(--space-2) 0;
        border-bottom: 1px solid var(--border-default);
        background: var(--bg-primary);
      }

      .recipe-cooking__sticky-progress {
        min-width: 0;
      }

      .recipe-cooking__eyebrow {
        margin: 0 0 var(--space-1);
        color: var(--color-primary-700);
        font-size: var(--text-xs);
        font-weight: var(--font-semibold);
        letter-spacing: 0.04em;
        text-transform: uppercase;
      }

      .recipe-cooking__heading h1,
      .recipe-cooking__ingredients h3,
      .recipe-cooking__active-timers h4,
      .recipe-cooking__manual-timers h3 {
        margin: 0;
        font-size: var(--text-lg);
        line-height: var(--leading-tight);
      }

      .recipe-cooking__time {
        margin: var(--space-1) 0 0;
        color: var(--text-secondary);
        font-size: var(--text-sm);
      }

      .recipe-cooking__heading,
      .recipe-cooking__heading h1,
      .recipe-cooking__steps,
      .recipe-cooking__step-content,
      .recipe-cooking__rail,
      .recipe-cooking__manual-timers {
        min-width: 0;
        max-width: 100%;
      }

      .recipe-cooking__heading h1 {
        overflow-wrap: anywhere;
      }

      .recipe-cooking__time span {
        font-weight: var(--font-medium);
      }

      .recipe-cooking__progress-track {
        height: 6px;
        margin-top: var(--space-2);
        overflow: hidden;
        border-radius: var(--radius-full);
        background: var(--bg-tertiary);
      }

      .recipe-cooking__progress-track span {
        display: block;
        height: 100%;
        background: var(--recipe-cooking-focus);
        transition: width var(--transition-fast);
      }

      .recipe-cooking__servings {
        display: grid;
        justify-items: center;
        gap: var(--space-1);
      }

      .recipe-cooking__servings-label {
        font-size: var(--text-sm);
        color: var(--text-secondary);
      }

      .recipe-cooking__servings-control {
        display: grid;
        grid-template-columns: 44px minmax(52px, 5.5rem) 44px;
        align-items: center;
        gap: var(--space-2);
      }

      .recipe-cooking__servings-control input {
        box-sizing: border-box;
        width: 100%;
        min-width: 0;
        height: var(--button-control-height);
        padding: var(--space-2);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        background: var(--bg-primary);
        color: var(--text-primary);
        font: inherit;
        text-align: center;
      }

      .recipe-cooking__servings-control input:focus-visible,
      .recipe-cooking__ingredients-toggle:focus-visible,
      .recipe-cooking__step-focus:focus-visible,
      .recipe-cooking__active-timers button:focus-visible {
        outline: 2px solid var(--recipe-cooking-focus);
        outline-offset: 2px;
      }

      .recipe-cooking__step-check input:focus-visible + span {
        outline: 2px solid var(--recipe-cooking-focus);
        outline-offset: 2px;
      }

      .recipe-cooking__layout {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(280px, 320px);
        gap: var(--space-6);
        padding-top: var(--space-5);
      }

      .recipe-cooking__ingredients {
        min-width: 0;
        align-self: start;
        padding: var(--space-4);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        background: var(--bg-primary);
      }

      .recipe-cooking__steps {
        min-width: 0;
      }

      .recipe-cooking__rail {
        display: grid;
        align-content: start;
        gap: var(--space-4);
        min-width: 0;
      }

      .recipe-cooking__ingredient-list {
        display: grid;
        gap: var(--space-3);
        margin: var(--space-4) 0 0;
        padding: 0;
        list-style: none;
      }

      .recipe-cooking__ingredient-list li {
        display: grid;
        grid-template-columns: max-content minmax(0, 1fr);
        gap: var(--space-1) var(--space-2);
        align-items: baseline;
        padding-bottom: var(--space-2);
        border-bottom: 1px solid var(--border-default);
        overflow-wrap: anywhere;
      }

      .recipe-cooking__ingredient-list li strong {
        white-space: nowrap;
      }

      .recipe-cooking__optional,
      .recipe-cooking__ingredient-note {
        grid-column: 1 / -1;
        color: var(--text-secondary);
        font-size: var(--text-sm);
      }

      .recipe-cooking__steps {
        min-width: 0;
      }

      .recipe-cooking__timeline {
        display: grid;
        gap: var(--space-3);
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .recipe-cooking__step {
        position: relative;
        display: none;
        min-width: 0;
        padding: 0;
        border: 0;
        background: transparent;
      }

      .recipe-cooking__step--focused {
        display: block;
      }

      .recipe-cooking__step-content {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }

      .recipe-cooking__step--complete .recipe-cooking__marker span {
        border-color: var(--color-success-700);
        background: var(--color-success-700);
        color: var(--white);
      }

      .recipe-cooking__marker {
        display: none;
      }

      .recipe-cooking__marker span {
        display: grid;
        place-items: center;
        width: 28px;
        height: 28px;
        border: 1px solid var(--border-strong);
        border-radius: var(--radius-full);
        background: var(--bg-primary);
        color: var(--text-secondary);
        font-size: var(--text-sm);
        font-weight: var(--font-semibold);
      }

      .recipe-cooking__step-heading {
        display: flex;
        align-items: center;
        gap: var(--space-3);
        min-height: 44px;
        order: 2;
      }

      .recipe-cooking__step-focus {
        display: inline-flex;
        align-items: center;
        flex: 0 0 auto;
        min-width: 44px;
        min-height: 44px;
        padding: 0;
        border: 0;
        background: transparent;
        color: var(--text-primary);
        font: inherit;
        font-weight: var(--font-semibold);
        text-align: left;
        cursor: pointer;
      }

      .recipe-cooking__duration {
        color: var(--text-secondary);
        font-size: var(--text-sm);
        white-space: nowrap;
      }

      .recipe-cooking__step-check {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: var(--space-2);
        width: auto;
        min-width: 44px;
        min-height: 44px;
        margin-left: auto;
        padding-inline: var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-md);
        background: var(--bg-primary);
        cursor: pointer;
      }

      .recipe-cooking__step-check input {
        position: absolute;
        width: 1px;
        height: 1px;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        clip-path: inset(50%);
      }

      .recipe-cooking__step-check > span:first-of-type {
        display: grid;
        place-items: center;
        width: 22px;
        height: 22px;
        border: 1px solid var(--border-strong);
        border-radius: var(--radius-full);
        background: var(--bg-primary);
      }

      .recipe-cooking__step-check input:checked + span {
        border-color: var(--color-success-700);
        background: var(--color-success-700);
      }

      .recipe-cooking__step-check input:checked + span::after {
        width: 6px;
        height: 10px;
        border: solid var(--white);
        border-width: 0 2px 2px 0;
        content: '';
        transform: rotate(45deg) translate(-1px, -1px);
      }

      .recipe-cooking__step-check-label {
        color: var(--text-primary);
        font-size: var(--text-sm);
        font-weight: var(--font-medium);
        white-space: nowrap;
      }

      .recipe-cooking__step-check input:checked ~ .recipe-cooking__step-check-label {
        color: var(--color-success-700);
      }

      .recipe-cooking__instruction {
        margin: var(--space-1) 0 0;
        order: 3;
        font-size: var(--text-lg);
        line-height: var(--leading-relaxed);
        overflow-wrap: anywhere;
      }

      .recipe-cooking__temperature {
        margin: var(--space-1) 0 0;
        order: 4;
        color: var(--text-secondary);
        font-size: var(--text-sm);
        line-height: var(--leading-normal);
      }

      .recipe-cooking__tip,
      .recipe-cooking__warning {
        display: flex;
        align-items: flex-start;
        gap: var(--space-2);
        margin: var(--space-3) 0 0;
        font-size: var(--text-sm);
      }

      .recipe-cooking__tip {
        order: 5;
      }

      .recipe-cooking__warning {
        order: 6;
      }

      app-recipe-step-video-player,
      .recipe-cooking__photo {
        display: block;
        width: 100%;
        margin-bottom: var(--space-3);
        order: 1;
      }

      .recipe-cooking__video-fallback {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: var(--space-2) var(--space-3);
        margin: 0 0 var(--space-3);
        color: var(--text-secondary);
        font-size: var(--text-sm);
      }

      .recipe-cooking__video-fallback p {
        margin: 0;
      }

      app-recipe-step-video-player video {
        width: 100%;
        max-width: none;
        aspect-ratio: 16 / 9;
        object-fit: cover;
      }

      .recipe-cooking__photo img {
        max-height: 28rem;
        aspect-ratio: 16 / 9;
      }

      .recipe-cooking__tip {
        color: var(--text-secondary);
      }

      .recipe-cooking__warning {
        color: var(--color-error-700);
      }

      :host-context([data-theme='dark']) .recipe-cooking__warning {
        color: var(--color-error-100);
      }

      .recipe-cooking__timer {
        min-width: 0;
        padding: var(--space-4);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        background: var(--bg-secondary);
      }

      .recipe-cooking__mobile-tabs {
        display: none;
      }

      .recipe-cooking__timer-heading {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2);
        margin-bottom: var(--space-3);
      }

      .recipe-cooking__notification-help {
        margin: 0 0 var(--space-3);
        color: var(--text-secondary);
        font-size: var(--text-sm);
        line-height: var(--leading-normal);
      }

      .recipe-cooking__timer-form {
        display: grid;
        gap: var(--space-2);
        min-width: 0;
        margin-bottom: var(--space-3);
        padding: var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        background: var(--bg-primary);
      }

      .recipe-cooking__timer-form > label,
      .recipe-cooking__timer-duration-fields label {
        display: grid;
        gap: var(--space-1);
        color: var(--text-secondary);
        font-size: var(--text-sm);
      }

      .recipe-cooking__timer-form input {
        box-sizing: border-box;
        width: 100%;
        min-width: 0;
        min-height: var(--button-control-height);
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-md);
        background: var(--bg-primary);
        color: var(--text-primary);
        font: inherit;
      }

      .recipe-cooking__timer-form input:focus-visible {
        outline: 2px solid var(--recipe-cooking-focus);
        outline-offset: 2px;
      }

      .recipe-cooking__timer-duration-fields {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: var(--space-2);
      }

      .recipe-cooking__timer-form-actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: var(--space-2);
        margin-top: var(--space-2);
      }

      .recipe-cooking__timer-error {
        margin: 0;
        color: var(--color-error-700);
        font-size: var(--text-sm);
      }

      :host-context([data-theme='dark']) .recipe-cooking__timer-error {
        color: var(--color-error-100);
      }

      .recipe-cooking__timer-empty {
        margin: 0;
        color: var(--text-secondary);
        font-size: var(--text-sm);
      }

      .recipe-cooking__manual-timer-list {
        display: grid;
        max-height: min(55vh, 34rem);
        gap: var(--space-2);
        overflow-x: hidden;
        overflow-y: auto;
        overscroll-behavior: contain;
        margin: 0;
        padding: 0 var(--space-1) 0 0;
        list-style: none;
      }

      .recipe-cooking__manual-timer {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 44px;
        align-items: start;
        gap: var(--space-2);
        min-width: 0;
        padding-bottom: var(--space-2);
        border-bottom: 1px solid var(--border-default);
      }

      .recipe-cooking__manual-timer app-timer {
        display: block;
        min-width: 0;
        max-width: 100%;
      }

      .recipe-cooking__active-timers {
        min-width: 0;
        padding-top: var(--space-3);
        border-top: 1px solid var(--border-default);
      }

      .recipe-cooking__active-timers h4 {
        margin-bottom: var(--space-2);
      }

      .recipe-cooking__active-timers ul {
        display: grid;
        gap: var(--space-2);
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .recipe-cooking__active-timers button {
        display: grid;
        grid-template-columns: max-content minmax(0, 1fr) max-content;
        align-items: center;
        width: 100%;
        min-height: var(--button-control-height);
        gap: var(--space-2);
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-md);
        background: var(--bg-primary);
        color: var(--text-primary);
        font: inherit;
        text-align: left;
      }

      .recipe-cooking__ingredients-toggle,
      .recipe-cooking__mobile-ingredients {
        display: none;
      }

      .recipe-cooking__step-navigation {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-3);
        margin-top: var(--space-4);
      }

      .recipe-cooking__step-navigation app-button {
        flex: 0 0 44px;
        min-width: 0;
      }

      .recipe-cooking__thumb-done,
      .recipe-cooking__timer-pill {
        display: none;
      }

      @media (max-width: 1024px) {
        .recipe-cooking__layout {
          grid-template-columns: minmax(0, 1fr);
        }
      }

      .recipe-cooking__visually-hidden {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
      }

      @media (max-width: 760px) {
        .recipe-cooking__header {
          grid-template-columns: minmax(0, 1fr);
          align-items: center;
          gap: var(--space-3);
        }

        .recipe-cooking__heading {
          grid-column: 1 / -1;
        }

        .recipe-cooking__servings {
          grid-column: 1;
          grid-row: 2;
          justify-items: start;
        }

        .recipe-cooking {
          padding-bottom: calc(84px + env(safe-area-inset-bottom, 0px));
        }

        .recipe-cooking__mobile-tabs {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: var(--space-1);
          box-sizing: border-box;
          margin-top: var(--space-3);
          padding: 3px;
          border: 1px solid var(--border-default);
          border-radius: var(--radius-lg);
          background: var(--bg-tertiary);
        }

        .recipe-cooking__timer-pill {
          display: flex;
          align-items: center;
          gap: var(--space-2);
          width: 100%;
          min-height: 48px;
          margin-top: var(--space-3);
          padding: 0 var(--space-3);
          border: 1px solid var(--color-primary-200);
          border-radius: var(--radius-lg);
          background: var(--primary-subtle);
          color: var(--color-primary-900);
          font: inherit;
          cursor: pointer;
        }

        .recipe-cooking__timer-pill:hover {
          border-color: var(--color-primary-300);
          background: var(--color-primary-100);
        }

        .recipe-cooking__timer-pill:focus-visible {
          outline: 2px solid var(--primary-dark);
          outline-offset: 2px;
        }

        .recipe-cooking__timer-pill-label {
          flex: 1;
          min-width: 0;
          overflow: hidden;
          font-size: var(--text-sm);
          font-weight: var(--font-medium);
          text-align: left;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .recipe-cooking__timer-pill strong {
          font-family: var(--font-mono);
          font-size: var(--text-lg);
        }

        .recipe-cooking--timers .recipe-cooking__timer-pill {
          display: none;
        }

        .recipe-cooking__mobile-tabs button {
          min-width: 0;
          min-height: 44px;
          padding: var(--space-2) var(--space-3);
          border: 1px solid transparent;
          border-radius: var(--radius-md);
          background: transparent;
          color: var(--text-secondary);
          font: inherit;
          font-weight: var(--font-medium);
        }

        .recipe-cooking__mobile-tabs button.recipe-cooking__mobile-tab--active {
          border-color: var(--border-default);
          background: var(--bg-secondary);
          color: var(--text-primary);
        }

        .recipe-cooking__ingredients-toggle {
          display: flex;
          align-items: center;
          justify-content: space-between;
          width: 100%;
          min-height: var(--button-control-height);
          margin-top: var(--space-3);
          padding: var(--space-2) var(--space-3);
          border: 1px solid var(--border-default);
          border-radius: var(--radius-md);
          background: var(--bg-primary);
          color: var(--text-primary);
          font: inherit;
          text-align: left;
          cursor: pointer;
        }

        .recipe-cooking__mobile-ingredients {
          display: block;
          padding: 0 var(--space-3) var(--space-3);
          border: 1px solid var(--border-default);
          border-top: 0;
          border-radius: 0 0 var(--radius-md) var(--radius-md);
        }

        .recipe-cooking__layout {
          display: block;
          padding-top: var(--space-4);
        }

        .recipe-cooking__rail {
          display: none;
          margin-top: var(--space-4);
        }

        .recipe-cooking--timers .recipe-cooking__steps {
          display: none;
        }

        .recipe-cooking--timers .recipe-cooking__rail {
          display: grid;
        }

        .recipe-cooking--timers .recipe-cooking__ingredients-toggle,
        .recipe-cooking--timers .recipe-cooking__mobile-ingredients {
          display: none;
        }

        .recipe-cooking__ingredients {
          display: none;
        }

        .recipe-cooking__step {
          display: none;
          padding: 0;
        }

        .recipe-cooking__step--focused {
          display: block;
        }

        .recipe-cooking__step-navigation {
          position: fixed;
          inset-inline: 0;
          bottom: 0;
          z-index: 20;
          display: flex;
          align-items: center;
          gap: var(--space-2);
          box-sizing: border-box;
          margin: 0;
          padding: var(--space-2) var(--container-padding)
            calc(var(--space-2) + env(safe-area-inset-bottom, 0px));
          border-top: 1px solid var(--border-default);
          background: var(--bg-primary);
        }

        .recipe-cooking__step-navigation app-button {
          flex: 0 0 44px;
        }

        .recipe-cooking__step-navigation .recipe-cooking__thumb-done {
          display: block;
          flex: 1 1 auto;
          min-width: 0;
        }

        .recipe-cooking__manual-timer-list {
          max-height: 55vh;
        }

        .recipe-cooking__active-timers button {
          grid-template-columns: minmax(0, 1fr) max-content;
        }

        .recipe-cooking__active-timers button span:nth-child(2) {
          grid-column: 1 / -1;
          grid-row: 2;
        }
      }

      @media (max-width: 360px) {
        .recipe-cooking__header {
          grid-template-columns: minmax(0, 1fr);
        }

        .recipe-cooking__servings {
          grid-column: 1;
          grid-row: auto;
        }

        .recipe-cooking__servings-control {
          grid-template-columns: 44px minmax(48px, 5rem) 44px;
        }
      }
    `
  ]
})
export class RecipeCookingViewComponent implements OnChanges {
  @Input({ required: true }) recipe!: Recipe;
  @Input() steps: RecipeInstructionStep[] = [];
  @Input() servings = 2;
  @Input() cookingModeActive = true;

  @Output() servingsChange = new EventEmitter<number>();
  @Output() exit = new EventEmitter<void>();

  private readonly confirmService = inject(ConfirmService);
  private readonly i18n = inject(I18nService);
  private readonly toastService = inject(ToastService);

  readonly maxSafeInteger = Number.MAX_SAFE_INTEGER;
  readonly focusedStepIndex = signal(0);
  readonly completedSteps = signal<ReadonlySet<number>>(new Set<number>());
  readonly mobileIngredientsExpanded = signal(false);
  readonly failedStepVideoKeys = signal<ReadonlySet<string>>(new Set<string>());
  readonly timerProgress = signal<Readonly<Record<number, TimerSnapshot>>>({});
  readonly completedTimerStep = signal<number | null>(null);
  readonly manualTimers = signal<ManualCookingTimer[]>([]);
  readonly showManualTimerForm = signal(false);
  readonly mobilePanel = signal<CookingMobilePanel>('steps');
  readonly manualTimerError = signal<TranslationKey | null>(null);
  readonly notificationPermission = signal<NotificationPermission | 'unsupported'>(
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  );

  manualTimerName = '';
  manualTimerMinutes: number | null = 1;
  manualTimerSeconds: number | null = 0;

  private nextManualTimerId = 1;

  ngOnChanges(changes: SimpleChanges): void {
    const recipeChange = changes['recipe'];
    const previousRecipe = recipeChange?.previousValue as Recipe | undefined;
    const currentRecipe = recipeChange?.currentValue as Recipe | undefined;
    if (recipeChange && !recipeChange.firstChange && previousRecipe?.id !== currentRecipe?.id) {
      this.manualTimers.set([]);
      this.showManualTimerForm.set(false);
      this.manualTimerError.set(null);
      this.mobilePanel.set('steps');
    }

    if (!changes['steps'] || changes['steps'].firstChange) return;
    // A level switch supplies a different instruction sequence. Its step indexes must not inherit
    // checklist/timer state from the previous sequence; hiding and reopening the same input keeps it.
    this.focusedStepIndex.set(0);
    this.completedSteps.set(new Set<number>());
    this.timerProgress.set({});
    this.completedTimerStep.set(null);
  }

  completionPercent(): number {
    return this.steps.length ? (this.completedSteps().size / this.steps.length) * 100 : 0;
  }

  stepProgressPercent(): number {
    return this.steps.length ? ((this.focusedStepIndex() + 1) / this.steps.length) * 100 : 0;
  }

  isStepComplete(index: number): boolean {
    return this.completedSteps().has(index);
  }

  setStepComplete(index: number, event: Event): void {
    const isComplete = (event.target as HTMLInputElement).checked;
    const nextCompleted = new Set(this.completedSteps());
    if (isComplete) nextCompleted.add(index);
    else nextCompleted.delete(index);
    this.completedSteps.set(nextCompleted);
  }

  focusStep(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.steps.length) return;
    this.focusedStepIndex.set(index);
  }

  /** Acción principal de la barra del pulgar (dirección A): da el paso por hecho y pasa al siguiente. */
  completeFocusedStepAndAdvance(): void {
    const index = this.focusedStepIndex();
    if (index < 0 || index >= this.steps.length) return;
    this.completedSteps.set(new Set(this.completedSteps()).add(index));
    this.focusStep(index + 1);
  }

  /** Temporizador que resume la píldora: el primero en marcha; si no, el primero en pausa. */
  primaryActiveTimer(): ActiveRecipeTimer | null {
    const timers = this.activeRecipeTimers();
    const progress = this.timerProgress();
    return timers.find((timer) => progress[timer.index]?.state === 'running') ?? timers[0] ?? null;
  }

  focusTimerStep(index: number): void {
    this.focusStep(index);
    this.selectMobilePanel('steps');
  }

  isStepVideoFailed(step: RecipeInstructionStep): boolean {
    return Boolean(step.videoId && this.failedStepVideoKeys().has(this.stepVideoKey(step)));
  }

  onStepVideoUnavailable(step: RecipeInstructionStep): void {
    if (!step.videoId) return;
    this.failedStepVideoKeys.update((keys) => new Set(keys).add(this.stepVideoKey(step)));
  }

  retryStepVideo(step: RecipeInstructionStep): void {
    if (!step.videoId) return;
    const key = this.stepVideoKey(step);
    this.failedStepVideoKeys.update((keys) => {
      if (!keys.has(key)) return keys;
      const next = new Set(keys);
      next.delete(key);
      return next;
    });
  }

  private stepVideoKey(step: RecipeInstructionStep): string {
    return JSON.stringify([this.recipe?.id ?? '', step.stepNumber, step.videoId ?? '']);
  }

  toggleMobileIngredients(): void {
    this.mobileIngredientsExpanded.update((expanded) => !expanded);
  }

  selectMobilePanel(panel: CookingMobilePanel): void {
    this.mobilePanel.set(panel);
  }

  onMobileTabKeydown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const nextPanel = this.mobilePanel() === 'steps' ? 'timers' : 'steps';
    this.selectMobilePanel(nextPanel);
    const tabName = nextPanel === 'steps' ? 'cooking-tab-steps' : 'cooking-tab-timers';
    (event.currentTarget as HTMLElement)
      .querySelector<HTMLButtonElement>(`[data-test="${tabName}"]`)
      ?.focus();
  }

  toggleManualTimerForm(open = !this.showManualTimerForm()): void {
    this.showManualTimerForm.set(open);
    this.manualTimerError.set(null);
  }

  addManualTimer(): boolean {
    const name = this.manualTimerName.trim();
    if (!name) {
      this.manualTimerError.set('recipes.cooking.timer_name_required');
      return false;
    }
    if (name.length > 80) {
      this.manualTimerError.set('recipes.cooking.timer_name_too_long');
      return false;
    }

    const minutes = Number(this.manualTimerMinutes);
    const seconds = Number(this.manualTimerSeconds);
    const totalSeconds = minutes * 60 + seconds;
    if (
      !Number.isSafeInteger(minutes) ||
      minutes < 0 ||
      !Number.isSafeInteger(seconds) ||
      seconds < 0 ||
      seconds > 59 ||
      !Number.isSafeInteger(totalSeconds) ||
      totalSeconds <= 0
    ) {
      this.manualTimerError.set('recipes.cooking.timer_duration_invalid');
      return false;
    }

    this.manualTimers.update((timers) => [
      ...timers,
      { id: this.nextManualTimerId++, name, durationSeconds: totalSeconds }
    ]);
    this.manualTimerName = '';
    this.manualTimerMinutes = 1;
    this.manualTimerSeconds = 0;
    this.manualTimerError.set(null);
    this.showManualTimerForm.set(false);
    return true;
  }

  trackManualTimer(_index: number, timer: ManualCookingTimer): number {
    return timer.id;
  }

  async deleteManualTimer(timer: ManualCookingTimer): Promise<void> {
    if (!this.manualTimers().some((candidate) => candidate.id === timer.id)) return;
    const accepted = await this.confirmService.confirm({
      title: this.i18n.t('recipes.cooking.delete_timer_title', { name: timer.name }),
      message: this.i18n.t('recipes.cooking.delete_timer_message'),
      confirmText: this.i18n.t('recipes.cooking.delete_timer'),
      variant: 'danger'
    });
    if (!accepted) return;
    this.manualTimers.update((timers) => timers.filter((candidate) => candidate.id !== timer.id));
  }

  async confirmTimerPause(timer: TimerComponent, name: string): Promise<void> {
    if (timer.state !== 'running') return;
    const accepted = await this.confirmService.confirm({
      title: this.i18n.t('recipes.cooking.pause_timer_title', { name }),
      message: this.i18n.t('recipes.cooking.pause_timer_message'),
      confirmText: this.i18n.t('ui.pausar'),
      variant: 'primary'
    });
    if (accepted && timer.state === 'running') timer.pause();
  }

  async confirmStepTimerPause(timer: TimerComponent, step: RecipeInstructionStep): Promise<void> {
    await this.confirmTimerPause(timer, this.i18n.t('recipes.timer_paso', { n: step.stepNumber }));
  }

  async enableTimerNotifications(): Promise<void> {
    if (typeof Notification === 'undefined') {
      this.notificationPermission.set('unsupported');
      return;
    }
    try {
      this.notificationPermission.set(await Notification.requestPermission());
    } catch {
      this.notificationPermission.set('denied');
    }
  }

  onManualTimerStart(): void {
    this.completedTimerStep.set(null);
  }

  onManualTimerComplete(timer: ManualCookingTimer): void {
    this.announceTimerComplete(timer.name);
  }

  scaledQuantity(quantity: number): number {
    return scaleRecipeQuantity(quantity, this.recipe.servings || 2, this.servings);
  }

  adjustServings(delta: -1 | 1): void {
    const servings = this.servings + delta;
    if (Number.isSafeInteger(servings) && servings >= 1) this.servingsChange.emit(servings);
  }

  setServingsFromInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = Number(input.value);
    if (Number.isSafeInteger(value) && value >= 1) {
      this.servingsChange.emit(value);
      return;
    }
    input.value = String(this.servings);
  }

  timerDurationSeconds(step: RecipeInstructionStep): number {
    return Math.max(0, Math.round((step.timerDuration ?? 0) * 60));
  }

  activeRecipeTimers(): ActiveRecipeTimer[] {
    const progress = this.timerProgress();
    return this.steps.flatMap((step, index) => {
      const timer = progress[index];
      if (timer?.state !== 'running' && timer?.state !== 'paused') return [];
      return [
        {
          index,
          stepNumber: step.stepNumber,
          instruction: step.instruction,
          currentTime: timer.currentTime
        }
      ];
    });
  }

  trackActiveRecipeTimer(_index: number, timer: ActiveRecipeTimer): number {
    return timer.index;
  }

  formatTime(seconds: number): string {
    const safeSeconds = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(safeSeconds / 60);
    const secs = safeSeconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }

  onTimerStart(index: number, step: RecipeInstructionStep): void {
    this.completedTimerStep.set(null);
    const previous = this.timerProgress()[index];
    this.updateTimer(index, {
      state: 'running',
      currentTime:
        previous?.state === 'paused' ? previous.currentTime : this.timerDurationSeconds(step)
    });
  }

  onTimerPause(index: number): void {
    this.updateTimer(index, { state: 'paused' });
  }

  onTimerReset(index: number, step: RecipeInstructionStep): void {
    this.updateTimer(index, {
      state: 'idle',
      currentTime: this.timerDurationSeconds(step)
    });
  }

  onTimerTick(index: number, currentTime: number): void {
    this.updateTimer(index, { currentTime });
  }

  onTimerComplete(index: number, step: RecipeInstructionStep): void {
    this.updateTimer(index, { state: 'finished', currentTime: 0 });
    this.completedTimerStep.set(step.stepNumber);
    this.announceTimerComplete(this.i18n.t('recipes.timer_paso', { n: step.stepNumber }));
  }

  private announceTimerComplete(name: string): void {
    const title = this.i18n.t('recipes.cooking.timer_finished_title');
    const message = this.i18n.t('recipes.cooking.timer_finished_named', { name });
    this.toastService.info(title, message, { duration: 6_000, position: 'top' });
    if (
      this.notificationPermission() !== 'granted' ||
      typeof document === 'undefined' ||
      document.visibilityState !== 'hidden'
    ) {
      return;
    }
    try {
      new Notification(title, { body: message });
    } catch {
      // In-app aria-live announcement remains available if the browser suppresses the notification.
    }
  }

  private updateTimer(index: number, update: Partial<TimerSnapshot>): void {
    const step = this.steps[index];
    const current =
      this.timerProgress()[index] ??
      ({ state: 'idle', currentTime: this.timerDurationSeconds(step) } satisfies TimerSnapshot);
    this.timerProgress.update((progress) => ({
      ...progress,
      [index]: { ...current, ...update }
    }));
  }
}
