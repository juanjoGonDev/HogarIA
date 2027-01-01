import type { RecipeDetailLevel } from '../../shared/models/recipe-instructions';
import { UnitLabelPipe } from '../../shared/pipes/unit-label.pipe';
import { recipeDetailLevelLabelKey } from './recipe-detail.util';
import { CommonModule } from '@angular/common';
import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  signal,
  inject,
  HostListener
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
    UnitLabelPipe,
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
      [class.recipe-cooking--sheet-open]="mobilePanel() === 'timers'"
      data-test="recipe-cooking-view"
    >
      <header class="recipe-cooking__topbar" data-test="cooking-sticky-header">
        <div class="recipe-cooking__topbar-row">
          <app-button
            variant="ghost"
            size="icon"
            [touchTarget]="true"
            data-test="cooking-exit"
            (onClick)="exit.emit()"
          >
            <app-icon name="close" [size]="20" [label]="null" />
            <span class="recipe-cooking__visually-hidden">{{ 'recipes.cooking.exit' | t }}</span>
          </app-button>
          <div class="recipe-cooking__heading">
            <h1 id="recipe-cooking-title" tabindex="-1" data-test="recipe-cooking-title">
              {{ recipe.name }}
            </h1>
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
          </div>
          <button
            type="button"
            class="recipe-cooking__chip"
            data-test="cooking-ingredients-toggle"
            [attr.aria-pressed]="mobileIngredientsExpanded()"
            aria-controls="recipe-cooking-ingredients"
            (click)="toggleMobileIngredients()"
          >
            <app-icon name="filter_list" [size]="18" [label]="null" />
            <span class="recipe-cooking__chip-label">{{ 'dashboard.ingredients' | t }}</span>
          </button>
        </div>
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
      </header>

      <button
        type="button"
        class="recipe-cooking__timer-pill"
        data-test="cooking-active-timer-pill"
        [attr.aria-expanded]="mobilePanel() === 'timers'"
        aria-controls="recipe-cooking-panel-timers"
        (click)="selectMobilePanel('timers')"
      >
        <app-icon name="schedule" [size]="20" [label]="null" />
        <ng-container *ngIf="primaryActiveTimer() as pillTimer; else noActiveTimer">
          <span class="recipe-cooking__timer-pill-label">{{
            'recipes.paso_n' | t: { n: pillTimer.stepNumber }
          }}</span>
          <strong>{{ formatTime(pillTimer.currentTime) }}</strong>
        </ng-container>
        <ng-template #noActiveTimer>
          <span class="recipe-cooking__timer-pill-label">{{
            'recipes.cooking.timers_title' | t
          }}</span>
        </ng-template>
        <span class="recipe-cooking__timer-count">{{
          activeRecipeTimers().length + manualTimers().length
        }}</span>
        <span class="recipe-cooking__visually-hidden">{{
          'recipes.cooking.timer_pill_open' | t
        }}</span>
      </button>

      <div class="recipe-cooking__body">
        <p
          *ngIf="recipe.guidance?.batchCookingWarning"
          class="recipe-cooking__note recipe-cooking__note--warning"
          data-test="cooking-batch-warning"
          role="note"
        >
          <strong>{{ 'recipes.batch_cooking_warning_heading' | t }}:</strong>
          {{ recipe.guidance?.batchCookingWarning }}
        </p>

        <section
          *ngIf="mobileIngredientsExpanded()"
          id="recipe-cooking-ingredients"
          class="recipe-cooking__card"
          data-test="cooking-ingredients"
          [attr.aria-label]="'dashboard.ingredients' | t"
        >
          <div class="recipe-cooking__servings">
            <span>{{ 'recipes.cooking.servings' | t }}</span>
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
          <ul class="recipe-cooking__ingredient-list">
            <li *ngFor="let ingredient of recipe.ingredients" data-test="cooking-ingredient">
              <strong>
                {{ scaledQuantity(ingredient.quantity) | number: '1.0-2' }}
                {{ ingredient.unit | unit }}
              </strong>
              <span>{{ ingredient.name }}</span>
              <span *ngIf="ingredient.isOptional" class="recipe-cooking__muted">{{
                'recipes.optional' | t
              }}</span>
              <span *ngIf="ingredient.preparation" class="recipe-cooking__muted">
                {{ ingredient.preparation }}
              </span>
            </li>
          </ul>
        </section>

        <section
          id="recipe-cooking-panel-steps"
          class="recipe-cooking__steps"
          [attr.aria-label]="'recipes.cooking.steps_label' | t"
          data-test="cooking-step-panel"
        >
          <ol class="recipe-cooking__timeline" data-test="cooking-step-list">
            <li
              *ngFor="let step of steps; let index = index"
              class="recipe-cooking__step"
              [hidden]="focusedStepIndex() !== index"
              [class.recipe-cooking__step--focused]="focusedStepIndex() === index"
              [class.recipe-cooking__step--complete]="isStepComplete(index)"
              [attr.aria-current]="focusedStepIndex() === index ? 'step' : null"
              [attr.data-step-number]="step.stepNumber"
              data-test="recipe-cooking-step"
            >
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

              <div
                *ngIf="focusedStepIndex() === index"
                class="recipe-cooking__levels"
                role="radiogroup"
                [attr.aria-label]="'recipes.detalle' | t"
                data-test="cooking-detail-level"
              >
                <button
                  *ngFor="let level of detailLevels"
                  type="button"
                  role="radio"
                  [attr.aria-checked]="detailLevel === level"
                  [class.is-active]="detailLevel === level"
                  [attr.data-test]="'cooking-level-' + level"
                  (click)="selectDetailLevel(level)"
                >
                  {{ detailLevelLabelKey(level) | t }}
                </button>
              </div>

              <p class="recipe-cooking__instruction">{{ step.instruction }}</p>
              <p *ngIf="step.temperature" class="recipe-cooking__temperature">
                {{
                  'recipes.step_temperature_value'
                    | t: { value: step.temperature.value, unit: step.temperature.unit }
                }}
              </p>
              <p *ngIf="step.tips" class="recipe-cooking__note recipe-cooking__note--tip">
                {{ step.tips }}
              </p>
              <p *ngIf="step.warning" class="recipe-cooking__note recipe-cooking__note--warning">
                {{ step.warning }}
              </p>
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
        </section>
      </div>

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
          <app-icon name="chevron_left" [size]="20" [label]="null" />
          <span class="recipe-cooking__visually-hidden">{{
            'recipes.cooking.previous_step' | t
          }}</span>
        </app-button>
        <app-button
          class="recipe-cooking__thumb-done"
          variant="outline"
          [fullWidth]="true"
          [touchTarget]="true"
          [class.is-complete]="isStepComplete(focusedStepIndex())"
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
          variant="primary"
          size="icon"
          [touchTarget]="true"
          [disabled]="focusedStepIndex() >= steps.length - 1"
          data-test="cooking-next-step"
          (onClick)="focusStep(focusedStepIndex() + 1)"
        >
          <app-icon name="chevron_right" [size]="20" [label]="null" />
          <span class="recipe-cooking__visually-hidden">{{ 'recipes.cooking.next_step' | t }}</span>
        </app-button>
      </nav>

      <div
        class="recipe-cooking__sheet-backdrop"
        [hidden]="mobilePanel() !== 'timers'"
        (click)="selectMobilePanel('steps')"
      ></div>
      <aside
        id="recipe-cooking-panel-timers"
        class="recipe-cooking__sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="recipe-cooking-timers-title"
        [hidden]="mobilePanel() !== 'timers'"
        data-test="cooking-timer-panel"
      >
        <section
          class="recipe-cooking__manual-timers"
          [attr.aria-label]="'recipes.cooking.timers_title' | t"
          data-test="cooking-manual-timers"
        >
          <div class="recipe-cooking__timer-heading">
            <h2 id="recipe-cooking-timers-title">{{ 'recipes.cooking.timers_title' | t }}</h2>
            <app-button
              variant="ghost"
              size="icon"
              [touchTarget]="true"
              data-test="cooking-timers-close"
              (onClick)="selectMobilePanel('steps')"
            >
              <app-icon name="close" [size]="20" [label]="null" />
              <span class="recipe-cooking__visually-hidden">{{
                'recipes.cooking.timers_close' | t
              }}</span>
            </app-button>
          </div>
          <section
            *ngIf="activeRecipeTimers().length > 0"
            class="recipe-cooking__active-timers"
            data-test="cooking-active-timers"
            [attr.aria-label]="'recipes.cooking.active_timers' | t"
          >
            <h3>{{ 'recipes.cooking.active_timers' | t }}</h3>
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
          <p *ngIf="manualTimers().length === 0" class="recipe-cooking__muted">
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
          <app-button
            *ngIf="!showManualTimerForm()"
            class="recipe-cooking__add-timer"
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
          <p class="recipe-cooking__muted">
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
        </section>
      </aside>
    </section>
  `,
  styles: [
    `
      :host {
        display: block;
        width: 100%;
        min-width: 0;
      }

      :host([hidden]) {
        display: none !important;
      }

      .recipe-cooking {
        --recipe-cooking-focus: var(--color-primary-700);
        --recipe-cooking-accent: var(--color-primary-700);
        position: relative;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        gap: var(--space-3);
        width: 100%;
        max-width: 760px;
        min-width: 0;
        margin: 0 auto;
        min-height: calc(100dvh - var(--space-8, 4rem));
        color: var(--text-primary);
      }

      :host-context([data-theme='dark']) .recipe-cooking {
        --recipe-cooking-focus: var(--color-primary-300);
        --recipe-cooking-accent: var(--color-primary-300);
      }

      .recipe-cooking__topbar {
        position: sticky;
        top: 0;
        z-index: 5;
        display: grid;
        gap: var(--space-2);
        padding: var(--space-2) 0;
        background: var(--bg-primary);
        border-bottom: 1px solid var(--border-default);
      }

      .recipe-cooking__topbar-row {
        display: flex;
        align-items: center;
        gap: var(--space-2);
        min-width: 0;
      }

      .recipe-cooking__heading {
        flex: 1;
        min-width: 0;
      }

      .recipe-cooking__heading h1 {
        margin: 0;
        overflow: hidden;
        color: var(--text-secondary);
        font-family: inherit;
        font-size: var(--text-sm);
        font-weight: var(--font-medium);
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .recipe-cooking__step-progress {
        margin: 0;
        font-weight: var(--font-semibold);
      }

      .recipe-cooking__chip,
      .recipe-cooking__timer-pill,
      .recipe-cooking__levels button,
      .recipe-cooking__active-timers button {
        font: inherit;
        cursor: pointer;
      }

      .recipe-cooking__chip {
        display: inline-flex;
        flex: none;
        align-items: center;
        gap: var(--space-2);
        min-height: var(--button-control-height);
        padding: 0 var(--space-3);
        border: 1px solid var(--border-strong);
        border-radius: var(--radius-md);
        background: var(--bg-secondary);
        color: var(--text-primary);
        font-size: var(--text-sm);
      }

      .recipe-cooking__chip:hover,
      .recipe-cooking__chip:focus-visible,
      .recipe-cooking__timer-pill:hover,
      .recipe-cooking__timer-pill:focus-visible {
        border-color: var(--recipe-cooking-accent);
      }

      .recipe-cooking__chip[aria-pressed='true'] {
        border-color: var(--recipe-cooking-accent);
        color: var(--recipe-cooking-accent);
      }

      .recipe-cooking__progress-track {
        height: 6px;
        overflow: hidden;
        border-radius: var(--radius-full);
        background: var(--bg-tertiary);
      }

      .recipe-cooking__progress-track span {
        display: block;
        height: 100%;
        border-radius: inherit;
        background: var(--recipe-cooking-accent);
        transition: width var(--transition-fast);
      }

      .recipe-cooking__timer-pill {
        display: flex;
        align-items: center;
        gap: var(--space-2);
        min-height: 48px;
        padding: 0 var(--space-3);
        border: 1px solid var(--color-primary-200);
        border-radius: var(--radius-md);
        background: var(--primary-subtle);
        color: var(--primary-dark);
      }

      .recipe-cooking__timer-pill-label {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-align: left;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .recipe-cooking__timer-pill strong {
        font-family: var(--font-mono);
        font-size: var(--text-lg);
      }

      .recipe-cooking__timer-count {
        padding: 0 var(--space-2);
        border-radius: var(--radius-full);
        background: var(--color-primary-700);
        color: var(--white);
        font-size: var(--text-xs);
      }

      .recipe-cooking__body {
        flex: 1;
      }

      .recipe-cooking__body,
      .recipe-cooking__steps,
      .recipe-cooking__step:not([hidden]) {
        display: flex;
        flex-direction: column;
        gap: var(--space-3);
        min-width: 0;
      }

      .recipe-cooking__card,
      .recipe-cooking__manual-timer {
        padding: var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-md);
        background: var(--bg-secondary);
      }

      .recipe-cooking__servings {
        display: flex;
        align-items: center;
        gap: var(--space-2);
        margin-bottom: var(--space-2);
        font-weight: var(--font-semibold);
      }

      .recipe-cooking__servings span:first-child {
        flex: 1;
      }

      .recipe-cooking__servings input,
      .recipe-cooking__timer-form input {
        box-sizing: border-box;
        min-height: var(--button-control-height);
        padding: 0 var(--space-2);
        border: 1px solid var(--border-strong);
        border-radius: var(--radius-lg);
        background: var(--bg-primary);
        color: var(--text-primary);
        font: inherit;
      }

      .recipe-cooking__servings input {
        width: 64px;
        text-align: center;
      }

      .recipe-cooking__ingredient-list,
      .recipe-cooking__timeline,
      .recipe-cooking__manual-timer-list,
      .recipe-cooking__active-timers ul {
        display: grid;
        gap: var(--space-2);
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .recipe-cooking__ingredient-list li {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-1) var(--space-2);
        padding-bottom: var(--space-2);
        border-bottom: 1px solid var(--border-default);
      }

      .recipe-cooking__muted {
        margin: 0;
        color: var(--text-secondary);
        font-size: var(--text-sm);
      }

      .recipe-cooking__photo {
        display: block;
        overflow: hidden;
        border-radius: var(--radius-md);
      }

      .recipe-cooking__video-fallback {
        display: grid;
        gap: var(--space-2);
      }

      .recipe-cooking__video-fallback p {
        margin: 0;
      }

      .recipe-cooking__levels {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        padding: 3px;
        border: 1px solid var(--border-default);
        border-radius: var(--radius-full);
        background: var(--bg-tertiary);
      }

      .recipe-cooking__levels button {
        min-height: 38px;
        border: 0;
        border-radius: var(--radius-full);
        background: transparent;
        color: var(--text-secondary);
        font-size: var(--text-sm);
        font-weight: var(--font-medium);
      }

      .recipe-cooking__levels button.is-active {
        background: var(--bg-primary);
        color: var(--recipe-cooking-accent);
        font-weight: var(--font-semibold);
      }

      .recipe-cooking__instruction {
        margin: 0;
        font-size: var(--text-xl, 1.25rem);
        font-weight: var(--font-medium);
        line-height: var(--leading-relaxed);
      }

      .recipe-cooking__temperature {
        margin: 0;
        color: var(--text-secondary);
      }

      .recipe-cooking__note {
        margin: 0;
        padding: var(--space-2) var(--space-3);
        border-radius: var(--radius-md);
        font-size: var(--text-sm);
      }

      .recipe-cooking__note--tip {
        background: var(--color-info-50, var(--bg-tertiary));
        color: var(--color-info-700, var(--text-primary));
      }

      .recipe-cooking__note--warning {
        background: var(--color-warning-50, var(--bg-tertiary));
        color: var(--color-warning-700, var(--text-primary));
      }

      .recipe-cooking__step-navigation {
        position: sticky;
        bottom: 0;
        z-index: 4;
        display: flex;
        gap: var(--space-2);
        padding: var(--space-2) var(--assistant-clearance)
          calc(var(--space-2) + env(safe-area-inset-bottom, 0px)) 0;
        border-top: 1px solid var(--border-default);
        background: var(--bg-primary);
      }

      .recipe-cooking__thumb-done {
        flex: 1;
      }

      .recipe-cooking__thumb-done.is-complete {
        --button-border: var(--color-success-700);
        color: var(--color-success-700);
      }

      .recipe-cooking__sheet-backdrop {
        position: fixed;
        inset: 0;
        z-index: 95;
        background: rgb(12 10 9 / 45%);
        cursor: pointer;
      }

      .recipe-cooking__sheet {
        position: fixed;
        right: 0;
        bottom: 0;
        left: 0;
        z-index: 96;
        box-sizing: border-box;
        width: min(100%, 560px);
        max-height: 85dvh;
        margin: 0 auto;
        overflow-y: auto;
        padding: var(--space-3) var(--space-4)
          calc(var(--space-4) + env(safe-area-inset-bottom, 0px));
        border-radius: var(--radius-lg) var(--radius-lg) 0 0;
        background: var(--bg-primary);
      }

      .recipe-cooking__sheet-backdrop[hidden],
      .recipe-cooking__sheet[hidden] {
        display: none;
      }

      .recipe-cooking__manual-timers {
        display: grid;
        gap: var(--space-3);
      }

      .recipe-cooking__timer-heading {
        display: flex;
        align-items: center;
        justify-content: space-between;
      }

      .recipe-cooking__timer-heading h2,
      .recipe-cooking__active-timers h3 {
        margin: 0;
        font-size: var(--text-lg);
      }

      .recipe-cooking__manual-timer-list {
        max-height: 40dvh;
        overflow-y: auto;
      }

      .recipe-cooking__manual-timer {
        display: flex;
        align-items: center;
        gap: var(--space-2);
      }

      .recipe-cooking__manual-timer app-timer {
        flex: 1;
        min-width: 0;
      }

      .recipe-cooking__active-timers button {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) auto;
        gap: var(--space-2);
        width: 100%;
        min-height: 44px;
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-md);
        background: var(--bg-secondary);
        color: var(--text-primary);
        text-align: left;
      }

      .recipe-cooking__active-timers span:nth-child(2) {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .recipe-cooking__timer-form {
        display: grid;
        gap: var(--space-2);
      }

      .recipe-cooking__timer-duration-fields {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: var(--space-2);
      }

      .recipe-cooking__timer-duration-fields label {
        display: grid;
        gap: var(--space-1);
      }

      .recipe-cooking__timer-form-actions {
        display: flex;
        justify-content: flex-end;
        gap: var(--space-2);
      }

      .recipe-cooking__timer-error {
        margin: 0;
        color: var(--color-error-700);
        font-size: var(--text-sm);
      }

      .recipe-cooking__add-timer {
        justify-self: start;
      }

      .recipe-cooking :focus-visible {
        outline: 2px solid var(--recipe-cooking-focus);
        outline-offset: 2px;
      }

      .recipe-cooking__visually-hidden {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
        white-space: nowrap;
      }

      @media (max-width: 360px) {
        .recipe-cooking__chip-label {
          position: absolute;
          width: 1px;
          height: 1px;
          overflow: hidden;
          clip: rect(0 0 0 0);
        }

        .recipe-cooking__instruction {
          font-size: var(--text-lg);
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .recipe-cooking__progress-track span {
          transition: none;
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

  @Input() detailLevel: RecipeDetailLevel = 'intermediate';
  @Output() servingsChange = new EventEmitter<number>();
  @Output() detailLevelChange = new EventEmitter<RecipeDetailLevel>();
  readonly detailLevels: readonly RecipeDetailLevel[] = ['basic', 'intermediate', 'expert'];

  detailLevelLabelKey(level: RecipeDetailLevel): TranslationKey {
    return recipeDetailLevelLabelKey(level);
  }

  async selectDetailLevel(level: RecipeDetailLevel): Promise<void> {
    if (level === this.detailLevel) return;
    const wouldLoseProgress = this.activeRecipeTimers().length || this.completedSteps().size;
    if (
      wouldLoseProgress &&
      !(await this.confirmService.confirm({
        title: this.i18n.t('recipes.cooking.change_level_title'),
        message: this.i18n.t('recipes.cooking.change_level_message'),
        confirmText: this.i18n.t('recipes.cooking.change_level_confirm'),
        variant: 'danger'
      }))
    ) {
      return;
    }
    this.detailLevelChange.emit(level);
  }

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

    const stepsChange = changes['steps'];
    if (!stepsChange || stepsChange.firstChange) return;
    // Parents may hand over a fresh array with the same sequence (e.g. after re-scaling servings);
    // only a different instruction sequence invalidates the checklist and timers.
    const sequence = (steps: readonly RecipeInstructionStep[] | undefined) =>
      (steps ?? []).map((step) => step.instruction).join('|');
    if (sequence(stepsChange.previousValue) === sequence(stepsChange.currentValue)) return;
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
    if (this.mobilePanel() === panel) return;
    this.mobilePanel.set(panel);
    const target =
      panel === 'timers'
        ? '[data-test="cooking-timers-close"] button'
        : '[data-test="cooking-active-timer-pill"]';
    setTimeout(() =>
      document
        .querySelector<HTMLElement>(`[data-test="recipe-cooking-view"]:not([hidden]) ${target}`)
        ?.focus()
    );
  }

  @HostListener('document:keydown.escape')
  closeTimerSheet(): void {
    if (this.mobilePanel() === 'timers') this.selectMobilePanel('steps');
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
