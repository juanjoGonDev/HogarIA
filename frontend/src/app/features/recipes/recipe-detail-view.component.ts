import { UnitLabelPipe } from '../../shared/pipes/unit-label.pipe';
import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import type {
  Difficulty,
  MeasurementUnit,
  Recipe,
  RecipeGuidance,
  RecipeIngredient
} from '../../shared/models/recipe.model';
import type { RecipeInstructionStep } from '../../shared/models/recipe-instructions';
import type { DetailLevel } from '../../shared/models/ai-config.model';
import {
  RECIPE_MEASUREMENT_UNITS,
  recipeDetailLevelLabelKey,
  scaleRecipeQuantity
} from './recipe-detail.util';
import { ButtonComponent } from '../../shared/components/ui/button/button.component';
import {
  BadgeComponent,
  type BadgeVariant
} from '../../shared/components/ui/badge/badge.component';
import { IconComponent } from '../../shared/components/ui/icon/icon.component';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { RecipeCookingViewComponent } from './recipe-cooking-view.component';
import type { TranslationKey } from '../../core/i18n';
import { I18nService } from '../../core/services/i18n.service';
import {
  PickerComponent,
  type PickerOption
} from '../../shared/components/ui/picker/picker.component';

export type RecipeDetailSection = 'preparation' | 'ingredients' | 'guidance' | 'storage';

@Component({
  selector: 'app-recipe-detail-view',
  standalone: true,
  imports: [
    UnitLabelPipe,
    CommonModule,
    FormsModule,
    ButtonComponent,
    BadgeComponent,
    IconComponent,
    PickerComponent,
    TranslatePipe,
    RecipeCookingViewComponent
  ],
  template: `
    <section
      class="recipe-detail-page"
      [class.recipe-detail-page--cooking]="isCookingMode"
      [class.recipe-detail-page--embedded]="embedded"
      [class.recipe-detail-page--inline-editing]="inlineEditing"
      data-test="recipe-detail-page"
      [attr.aria-labelledby]="
        isCookingMode
          ? 'recipe-cooking-title'
          : embedded
            ? 'recipe-embedded-title'
            : 'recipe-detail-title'
      "
    >
      <header *ngIf="!embedded" class="recipe-detail-page__header">
        <app-button
          class="recipe-detail-page__back"
          data-app-bar="back"
          variant="ghost"
          (onClick)="closeRequested.emit()"
        >
          <app-icon name="chevron_left" [size]="18" [label]="null" />
          <span>{{ 'recipes.return_to_list' | t }}</span>
        </app-button>
        <h1
          *ngIf="!isCookingMode"
          id="recipe-detail-title"
          data-test="recipe-detail-title"
          tabindex="-1"
        >
          {{ recipe.name }}
        </h1>
        <div *ngIf="!isCookingMode" class="recipe-detail-page__actions">
          <app-button
            class="recipe-detail-page__favorite"
            variant="ghost"
            size="icon"
            [touchTarget]="true"
            data-test="recipe-favorite-toggle"
            (onClick)="favoriteToggled.emit()"
          >
            <app-icon
              [name]="recipe.isFavorite ? 'favorite' : 'star_outline'"
              [size]="18"
              [label]="null"
            />
            <span class="visually-hidden">{{
              (recipe.isFavorite ? 'recipes.remove_from_favorites' : 'recipes.add_to_favorites') | t
            }}</span>
          </app-button>
          <app-button
            *ngIf="canEdit"
            class="recipe-detail-page__edit"
            variant="outline"
            data-test="recipe-edit-action"
            (onClick)="editRequested.emit()"
          >
            <app-icon name="edit" [size]="16" [label]="null" />
            <span class="recipe-detail-page__edit-label">{{ 'recipes.edit_recipe' | t }}</span>
          </app-button>
          <app-button
            *ngIf="canDelete"
            class="recipe-detail-page__delete"
            variant="ghost"
            size="icon"
            [touchTarget]="true"
            [loading]="deleting"
            [disabled]="deleting"
            data-test="recipe-delete-action"
            (onClick)="deleteRequested.emit()"
          >
            <app-icon name="delete" [size]="18" [label]="null" />
            <span class="visually-hidden">{{ 'recipes.delete_recipe' | t }}</span>
          </app-button>
        </div>
      </header>
      <h2
        *ngIf="embedded && showEmbeddedTitle && !inlineEditing"
        id="recipe-embedded-title"
        class="recipe-detail__embedded-title"
      >
        {{ recipe.name }}
      </h2>
      <label
        *ngIf="embedded && showEmbeddedTitle && inlineEditing"
        class="recipe-detail__inline-field recipe-detail__embedded-title-editor"
      >
        <span>{{ 'recipes.editor.name' | t }}</span>
        <input [(ngModel)]="recipe.name" required maxlength="200" data-test="recipe-name-input" />
      </label>
      <article
        class="recipe-detail"
        [class.recipe-detail--preparation]="detailSection === 'preparation' && !inlineEditing"
        [class.recipe-detail--no-cover]="!imageUrl"
        [class.recipe-detail--has-batch-warning]="
          !isCookingMode && !!recipe.guidance?.batchCookingWarning
        "
        data-test="recipe-full-detail"
      >
        <app-recipe-cooking-view
          *ngIf="hasCookingSession"
          [hidden]="!isCookingMode"
          [cookingModeActive]="isCookingMode"
          [recipe]="recipe"
          [steps]="steps"
          [servings]="servings"
          [detailLevel]="detailLevel"
          (detailLevelChange)="selectDetailLevel($event)"
          (servingsChange)="servingsChanged.emit($event)"
          (exit)="cookingModeExited.emit()"
        />
        <header
          *ngIf="!isCookingMode"
          class="recipe-detail__hero"
          [class.recipe-detail__hero--no-cover]="!imageUrl"
        >
          <div *ngIf="imageUrl as resolvedImageUrl" class="recipe-detail__cover">
            <img
              [src]="resolvedImageUrl"
              [alt]="
                recipe.imageAttribution?.altText ||
                ('recipes.book.cover_alt' | t: { name: recipe.name })
              "
            />
            <p *ngIf="recipe.imageAttribution as credit" class="recipe-detail__image-credit">
              <span>{{ 'recipes.step_photo_credit' | t: { author: credit.author } }}</span>
              <a [href]="credit.licenseUrl" target="_blank" rel="noopener noreferrer">{{
                credit.licenseName
              }}</a>
              <a [href]="credit.sourceUrl" target="_blank" rel="noopener noreferrer">{{
                'recipes.step_photo_source' | t
              }}</a>
            </p>
          </div>
          <div
            *ngIf="!imageUrl && !inlineEditing"
            class="recipe-detail__cover recipe-detail__cover--empty"
            aria-hidden="true"
          >
            <app-icon name="kitchen" [size]="56" [label]="null" />
          </div>
          <div class="recipe-detail__header">
            <div class="recipe-detail__meta">
              <span *ngIf="recipe.countryCode">{{ countryLabel }}</span>
              <span *ngIf="recipe.cuisine">{{ recipe.cuisine }}</span>
              <app-badge *ngIf="!inlineEditing" [variant]="difficultyVariant">
                {{ difficultyLabel }}
              </app-badge>
              <label *ngIf="inlineEditing" class="recipe-detail__inline-field">
                <span>{{ 'recipes.editor.difficulty' | t }}</span>
                <app-picker
                  [options]="difficultyOptions"
                  [value]="recipe.difficulty"
                  [label]="'recipes.editor.difficulty' | t"
                  data-test="recipe-difficulty-input"
                  (valueChange)="setDifficulty($event)"
                />
              </label>
            </div>
            <p *ngIf="!inlineEditing" class="recipe-detail__description">
              {{ recipe.description }}
            </p>
            <label *ngIf="inlineEditing" class="recipe-detail__inline-field">
              <span>{{ 'recipes.editor.description' | t }}</span>
              <textarea
                [(ngModel)]="recipe.description"
                rows="3"
                maxlength="4000"
                required
                data-test="recipe-description-input"
              ></textarea>
            </label>
            <div class="recipe-detail__timings" [attr.aria-label]="'recipes.total_time' | t">
              <span>
                <strong>{{ 'recipes.total_time' | t }}</strong>
                <input
                  *ngIf="inlineEditing; else totalTimeValue"
                  type="number"
                  min="1"
                  max="1440"
                  [(ngModel)]="recipe.totalTime"
                  [attr.aria-label]="'recipes.editor.total_time' | t"
                  data-test="recipe-total-time-input"
                />
                <ng-template #totalTimeValue>{{
                  'recipes.min' | t: { n: recipe.totalTime }
                }}</ng-template>
              </span>
              <span *ngIf="inlineEditing || recipe.prepTime">
                <strong>{{ 'recipes.prep_time' | t }}</strong>
                <input
                  *ngIf="inlineEditing; else prepTimeValue"
                  type="number"
                  min="1"
                  max="1440"
                  [(ngModel)]="recipe.prepTime"
                  [attr.aria-label]="'recipes.editor.prep_time' | t"
                  data-test="recipe-prep-time-input"
                />
                <ng-template #prepTimeValue>{{
                  'recipes.min' | t: { n: recipe.prepTime }
                }}</ng-template>
              </span>
              <span *ngIf="inlineEditing || recipe.cookTime">
                <strong>{{ 'recipes.cook_time' | t }}</strong>
                <input
                  *ngIf="inlineEditing; else cookTimeValue"
                  type="number"
                  min="0"
                  max="1440"
                  [(ngModel)]="recipe.cookTime"
                  [attr.aria-label]="'recipes.editor.cook_time' | t"
                  data-test="recipe-cook-time-input"
                />
                <ng-template #cookTimeValue>{{
                  'recipes.min' | t: { n: recipe.cookTime }
                }}</ng-template>
              </span>
              <span *ngIf="inlineEditing || recipe.restTime">
                <strong>{{ 'recipes.rest_time' | t }}</strong>
                <input
                  *ngIf="inlineEditing; else restTimeValue"
                  type="number"
                  min="0"
                  max="1440"
                  [ngModel]="recipe.restTime ?? 0"
                  (ngModelChange)="recipe.restTime = $event"
                  [attr.aria-label]="'recipes.editor.rest_time' | t"
                  data-test="recipe-rest-time-input"
                />
                <ng-template #restTimeValue>{{
                  'recipes.min' | t: { n: recipe.restTime }
                }}</ng-template>
              </span>
            </div>
          </div>
        </header>

        <section
          *ngIf="!isCookingMode && (inlineEditing || recipe.guidance?.batchCookingWarning)"
          class="recipe-detail__section recipe-detail__panel recipe-detail__batch-warning"
          data-test="recipe-batch-warning"
          role="note"
        >
          <h3>{{ 'recipes.batch_cooking_warning_heading' | t }}</h3>
          <textarea
            class="recipe-detail__batch-input"
            *ngIf="inlineEditing"
            [ngModel]="recipe.guidance?.batchCookingWarning ?? ''"
            (ngModelChange)="updateBatchCookingWarning($event)"
            rows="2"
            maxlength="1000"
            [attr.aria-label]="'recipes.batch_cooking_warning_heading' | t"
            data-test="recipe-batch-warning-input"
          ></textarea>
          <p *ngIf="!inlineEditing">{{ recipe.guidance?.batchCookingWarning }}</p>
        </section>

        <div *ngIf="!isCookingMode" class="recipe-detail__workspace">
          <section
            *ngIf="showServingsControl || recipe.instructionsByLevel"
            class="recipe-detail__controls"
            [attr.aria-label]="'recipes.detail.controls_label' | t"
            data-test="recipe-detail-controls"
          >
            <div *ngIf="showServingsControl" class="recipe-detail__servings">
              <label for="saved-recipe-servings">{{ 'recipes.porciones' | t }}</label>
              <div class="recipe-detail__servings-stepper">
                <app-button
                  variant="outline"
                  size="icon"
                  [touchTarget]="true"
                  [disabled]="servings <= 1"
                  data-test="recipe-servings-decrease"
                  (onClick)="adjustServings(-1)"
                >
                  <app-icon name="remove" [size]="18" [label]="null" />
                  <span class="visually-hidden">{{ 'recipes.detail.servings_decrease' | t }}</span>
                </app-button>
                <input
                  id="saved-recipe-servings"
                  class="form-input"
                  type="number"
                  min="1"
                  inputmode="numeric"
                  [ngModel]="servings"
                  (ngModelChange)="servingsChanged.emit($event)"
                  data-test="recipe-serving-count"
                />
                <app-button
                  variant="outline"
                  size="icon"
                  [touchTarget]="true"
                  data-test="recipe-servings-increase"
                  (onClick)="adjustServings(1)"
                >
                  <app-icon name="add" [size]="18" [label]="null" />
                  <span class="visually-hidden">{{ 'recipes.detail.servings_increase' | t }}</span>
                </app-button>
              </div>
            </div>
            <div
              *ngIf="recipe.instructionsByLevel"
              class="recipe-detail__detail-level"
              role="group"
              [attr.aria-label]="'recipes.detalle' | t"
              data-test="recipe-detail-level"
            >
              <button
                type="button"
                data-test="recipe-detail-level-basic"
                [attr.aria-pressed]="detailLevel === 'basic'"
                [class.is-active]="detailLevel === 'basic'"
                (click)="selectDetailLevel('basic')"
              >
                {{ detailLevelLabel('basic') | t }}
              </button>
              <button
                type="button"
                data-test="recipe-detail-level-intermediate"
                [attr.aria-pressed]="detailLevel === 'intermediate'"
                [class.is-active]="detailLevel === 'intermediate'"
                (click)="selectDetailLevel('intermediate')"
              >
                {{ detailLevelLabel('intermediate') | t }}
              </button>
              <button
                type="button"
                data-test="recipe-detail-level-expert"
                [attr.aria-pressed]="detailLevel === 'expert'"
                [class.is-active]="detailLevel === 'expert'"
                (click)="selectDetailLevel('expert')"
              >
                {{ detailLevelLabel('expert') | t }}
              </button>
            </div>
            <app-button
              *ngIf="!embedded && !inlineEditing"
              class="recipe-detail__ingredients-start recipe-detail__hero-cta"
              variant="primary"
              [fullWidth]="true"
              data-test="recipe-cooking-open-sidebar"
              (onClick)="cookingModeEntered.emit()"
            >
              <app-icon name="kitchen" [size]="16" [label]="null" />
              {{ (hasCookingSession ? 'recipes.cooking.mode_open' : 'recipes.cooking.start') | t }}
            </app-button>
          </section>
          <nav
            class="recipe-detail__tabs"
            role="tablist"
            [attr.aria-label]="'recipes.detail.tabs_label' | t"
            data-test="recipe-detail-tabs"
          >
            <button
              type="button"
              role="tab"
              id="recipe-detail-tab-preparation"
              aria-controls="recipe-detail-panel-preparation"
              data-test="recipe-detail-tab-preparation"
              [attr.aria-selected]="detailSection === 'preparation'"
              [attr.tabindex]="detailSection === 'preparation' ? 0 : -1"
              [class.is-active]="detailSection === 'preparation'"
              (click)="detailSectionChanged.emit('preparation')"
              (keydown)="handleDetailTabKeydown($event, 0)"
            >
              <span class="recipe-detail__tab-label--full">{{ 'recipes.preparacion' | t }}</span>
              <span class="recipe-detail__tab-label--compact">{{
                'recipes.detail.mobile_preparation' | t
              }}</span>
            </button>
            <button
              type="button"
              role="tab"
              id="recipe-detail-tab-ingredients"
              aria-controls="recipe-detail-panel-ingredients"
              data-test="recipe-detail-tab-ingredients"
              [attr.aria-selected]="detailSection === 'ingredients'"
              [attr.tabindex]="detailSection === 'ingredients' ? 0 : -1"
              [class.is-active]="detailSection === 'ingredients'"
              (click)="detailSectionChanged.emit('ingredients')"
              (keydown)="handleDetailTabKeydown($event, 1)"
            >
              {{ 'dashboard.ingredients' | t }}
            </button>
            <button
              type="button"
              role="tab"
              id="recipe-detail-tab-guidance"
              aria-controls="recipe-detail-panel-guidance"
              data-test="recipe-detail-tab-guidance"
              [attr.aria-selected]="detailSection === 'guidance'"
              [attr.tabindex]="detailSection === 'guidance' ? 0 : -1"
              [class.is-active]="detailSection === 'guidance'"
              (click)="detailSectionChanged.emit('guidance')"
              (keydown)="handleDetailTabKeydown($event, 2)"
            >
              <span class="recipe-detail__tab-label--full">{{
                'recipes.detail.guidance' | t
              }}</span>
              <span class="recipe-detail__tab-label--compact">{{
                'recipes.detail.mobile_guidance' | t
              }}</span>
            </button>
            <button
              type="button"
              role="tab"
              id="recipe-detail-tab-storage"
              aria-controls="recipe-detail-panel-storage"
              data-test="recipe-detail-tab-storage"
              [attr.aria-selected]="detailSection === 'storage'"
              [attr.tabindex]="detailSection === 'storage' ? 0 : -1"
              [class.is-active]="detailSection === 'storage'"
              (click)="detailSectionChanged.emit('storage')"
              (keydown)="handleDetailTabKeydown($event, 3)"
            >
              <span class="recipe-detail__tab-label--full">{{ 'recipes.conservacion' | t }}</span>
              <span class="recipe-detail__tab-label--compact">{{
                'recipes.detail.mobile_storage' | t
              }}</span>
            </button>
          </nav>

          <div
            class="recipe-detail__tab-layout"
            [class.recipe-detail__tab-layout--preparation]="detailSection === 'preparation'"
          >
            <section
              [hidden]="detailSection !== 'preparation'"
              id="recipe-detail-panel-preparation"
              role="tabpanel"
              tabindex="0"
              aria-labelledby="recipe-detail-tab-preparation"
              class="recipe-detail__tab-panel recipe-detail__section"
              data-test="recipe-preparation"
            >
              <div class="recipe-detail__section-header">
                <h3>{{ 'recipes.preparacion' | t }}</h3>
              </div>
              <div
                id="recipe-detail-steps"
                class="recipe-detail__steps"
                [class.is-expanded]="showAllPreparationSteps"
              >
                <article
                  *ngFor="let step of steps; let index = index"
                  class="step-card"
                  [class.recipe-detail__step--mobile-preview-extra]="index > 0"
                  [class.recipe-detail__step--desktop-preview-extra]="index > 2"
                  [attr.data-step-number]="step.stepNumber"
                >
                  <ng-container *ngIf="inlineEditing; else stepDisplay">
                    <label class="recipe-detail__inline-field">
                      <span>{{ 'recipes.editor.step_instruction' | t }}</span>
                      <textarea
                        [(ngModel)]="step.instruction"
                        rows="3"
                        maxlength="2000"
                        required
                        [attr.data-test]="'recipe-step-instruction-' + index"
                      ></textarea>
                    </label>
                    <div class="recipe-detail__inline-grid">
                      <label class="recipe-detail__inline-field">
                        <span>{{ 'recipes.editor.step_duration' | t }}</span>
                        <input type="number" min="1" max="1440" [(ngModel)]="step.duration" />
                      </label>
                      <label class="recipe-detail__inline-field">
                        <span>{{ 'recipes.editor.timer_duration' | t }}</span>
                        <input
                          type="number"
                          min="1"
                          max="1440"
                          [ngModel]="step.timerDuration ?? 0"
                          (ngModelChange)="step.timerDuration = $event"
                        />
                      </label>
                    </div>
                    <label class="recipe-detail__inline-check">
                      <input type="checkbox" [(ngModel)]="step.timerRequired" />
                      {{ 'recipes.editor.timer_required' | t }}
                    </label>
                    <div class="recipe-detail__inline-grid">
                      <label class="recipe-detail__inline-field">
                        <span>{{ 'recipes.editor.step_temperature' | t }}</span>
                        <input
                          *ngIf="step.temperature as temperature; else noStepTemperature"
                          type="number"
                          min="0"
                          max="500"
                          [ngModel]="temperature.value"
                          (ngModelChange)="setStepTemperature(step, $event)"
                        />
                        <ng-template #noStepTemperature>
                          <button
                            type="button"
                            class="recipe-detail__inline-add"
                            (click)="setStepTemperature(step, 180)"
                          >
                            {{ 'recipes.editor.add_temperature' | t }}
                          </button>
                        </ng-template>
                      </label>
                      <label *ngIf="step.temperature" class="recipe-detail__inline-field">
                        <span>{{ 'recipes.editor.step_temperature' | t }}</span>
                        <app-picker
                          [options]="temperatureUnitOptions"
                          [value]="step.temperature.unit"
                          [label]="'recipes.editor.step_temperature' | t"
                          (valueChange)="setTemperatureUnit(step, $event)"
                        />
                      </label>
                    </div>
                    <label class="recipe-detail__inline-field">
                      <span>{{ 'recipes.editor.step_tips' | t }}</span>
                      <textarea
                        [ngModel]="step.tips ?? ''"
                        (ngModelChange)="step.tips = $event || null"
                        rows="2"
                      ></textarea>
                    </label>
                    <label class="recipe-detail__inline-field">
                      <span>{{ 'recipes.editor.step_warning' | t }}</span>
                      <textarea
                        [ngModel]="step.warning ?? ''"
                        (ngModelChange)="step.warning = $event || null"
                        rows="2"
                      ></textarea>
                    </label>
                    <button
                      type="button"
                      class="recipe-detail__inline-remove"
                      [attr.aria-label]="'recipes.editor.remove_step' | t"
                      (click)="removeStep(index)"
                    >
                      {{ 'recipes.editor.remove_step' | t }}
                    </button>
                  </ng-container>
                  <ng-template #stepDisplay>
                    <div class="step-card__header">
                      <span class="step-card__number" [attr.data-n]="step.stepNumber">{{
                        'recipes.paso_n' | t: { n: step.stepNumber }
                      }}</span>
                      <div class="step-card__metrics">
                        <span *ngIf="step.duration" class="step-card__time">{{
                          'recipes.min' | t: { n: step.duration }
                        }}</span>
                        <span *ngIf="step.temperature" class="step-card__temperature">
                          {{
                            'recipes.step_temperature_value'
                              | t: { value: step.temperature.value, unit: step.temperature.unit }
                          }}
                        </span>
                      </div>
                    </div>
                    <p class="step-card__instruction">{{ step.instruction }}</p>
                    <div *ngIf="step.tips" class="step-card__tip">
                      <app-icon name="help_outline" [size]="16" [label]="null" /> {{ step.tips }}
                    </div>
                    <div *ngIf="step.warning" class="step-card__warning">
                      <app-icon name="error_outline" [size]="16" [label]="null" />
                      {{ step.warning }}
                    </div>
                  </ng-template>
                </article>
              </div>
              <app-button
                *ngIf="inlineEditing"
                variant="outline"
                [fullWidth]="true"
                data-test="recipe-add-step"
                (onClick)="addStep()"
              >
                {{ 'recipes.editor.add_step' | t }}
              </app-button>
              <button
                *ngIf="steps.length > 1"
                type="button"
                class="recipe-detail__show-steps recipe-detail__show-steps--mobile"
                data-test="recipe-expand-steps-mobile"
                aria-controls="recipe-detail-steps"
                [attr.aria-expanded]="showAllPreparationSteps"
                (click)="showAllPreparationSteps = !showAllPreparationSteps"
              >
                {{
                  (showAllPreparationSteps
                    ? 'recipes.detail.show_fewer_steps'
                    : 'recipes.detail.show_all_steps'
                  ) | t
                }}
                <app-icon
                  [name]="showAllPreparationSteps ? 'expand_less' : 'expand_more'"
                  [size]="18"
                  [label]="null"
                />
              </button>
              <button
                *ngIf="steps.length > 3"
                type="button"
                class="recipe-detail__show-steps recipe-detail__show-steps--desktop"
                data-test="recipe-expand-steps-desktop"
                aria-controls="recipe-detail-steps"
                [attr.aria-expanded]="showAllPreparationSteps"
                (click)="showAllPreparationSteps = !showAllPreparationSteps"
              >
                {{
                  (showAllPreparationSteps
                    ? 'recipes.detail.show_fewer_steps'
                    : 'recipes.detail.show_all_steps'
                  ) | t
                }}
                <app-icon
                  [name]="showAllPreparationSteps ? 'expand_less' : 'expand_more'"
                  [size]="18"
                  [label]="null"
                />
              </button>
            </section>

            <section
              [hidden]="detailSection !== 'preparation' && detailSection !== 'ingredients'"
              id="recipe-detail-panel-ingredients"
              role="tabpanel"
              tabindex="0"
              aria-labelledby="recipe-detail-tab-ingredients"
              class="recipe-detail__tab-panel recipe-detail__section recipe-detail__tab-panel--ingredients recipe-detail__panel"
              data-test="recipe-ingredients"
            >
              <div class="recipe-detail__ingredients-heading">
                <h3>{{ 'dashboard.ingredients' | t }}</h3>
              </div>
              <span class="recipe-detail__hint">{{ 'recipes.scaled_only' | t }}</span>
              <ul class="recipe-detail__ingredients">
                <li *ngFor="let ing of recipe.ingredients; let index = index">
                  <div
                    *ngIf="inlineEditing; else ingredientDisplay"
                    class="recipe-detail__ingredient-editor"
                  >
                    <label class="recipe-detail__inline-field">
                      <span>{{ 'recipes.editor.ingredient_name' | t }}</span>
                      <input
                        [(ngModel)]="ing.name"
                        required
                        maxlength="160"
                        [attr.data-test]="'recipe-ingredient-name-' + index"
                      />
                    </label>
                    <div class="recipe-detail__ingredient-amount">
                      <label class="recipe-detail__inline-field">
                        <span>{{ 'recipes.editor.quantity' | t }}</span>
                        <input type="number" min="0.01" step="0.01" [(ngModel)]="ing.quantity" />
                      </label>
                      <label class="recipe-detail__inline-field">
                        <span>{{ 'recipes.editor.unit' | t }}</span>
                        <app-picker
                          [options]="measurementUnitOptions"
                          [value]="ing.unit"
                          [label]="'recipes.editor.unit' | t"
                          (valueChange)="setMeasurementUnit(ing, $event)"
                        />
                      </label>
                    </div>
                    <label class="recipe-detail__inline-field">
                      <span>{{ 'recipes.editor.preparation' | t }}</span>
                      <input [(ngModel)]="ing.preparation" maxlength="240" />
                    </label>
                    <label class="recipe-detail__inline-field">
                      <span>{{ 'recipes.editor.notes' | t }}</span>
                      <input [(ngModel)]="ing.notes" maxlength="500" />
                    </label>
                    <label class="recipe-detail__inline-field">
                      <span>{{ 'recipes.editor.substitutes' | t }}</span>
                      <input
                        [ngModel]="ing.substitutes?.join(', ') ?? ''"
                        (ngModelChange)="updateSubstitutes(ing, $event)"
                        maxlength="500"
                      />
                    </label>
                    <label class="recipe-detail__inline-check">
                      <input type="checkbox" [(ngModel)]="ing.isOptional" />
                      {{ 'recipes.editor.optional' | t }}
                    </label>
                    <button
                      type="button"
                      class="recipe-detail__inline-remove"
                      [attr.aria-label]="'recipes.editor.remove_ingredient' | t"
                      (click)="removeIngredient(index)"
                    >
                      {{ 'recipes.editor.remove_ingredient' | t }}
                    </button>
                  </div>
                  <ng-template #ingredientDisplay>
                    <label class="recipe-detail__ingredient-check">
                      <input
                        type="checkbox"
                        [checked]="checkedIngredients.has(index)"
                        [attr.aria-label]="ing.name"
                        data-test="recipe-ingredient-check"
                        (change)="ingredientChecked.emit({ index, event: $event })"
                      />
                      <span class="recipe-detail__ingredient-content">
                        <span class="recipe-detail__ingredient-line">
                          <strong
                            >{{ scaledIngredientQuantity(ing.quantity) | number: '1.0-2' }}
                            {{ ing.unit | unit }}</strong
                          >
                          {{ ing.name }}
                          <span *ngIf="ing.isOptional" class="recipe-detail__optional">{{
                            'recipes.optional' | t
                          }}</span>
                        </span>
                        <span *ngIf="ing.preparation" class="recipe-detail__ingredient-note">{{
                          ing.preparation
                        }}</span>
                        <span *ngIf="ing.notes" class="recipe-detail__ingredient-note">{{
                          ing.notes
                        }}</span>
                        <span
                          *ngIf="ing.substitutes?.length"
                          class="recipe-detail__ingredient-note"
                        >
                          <strong>{{ 'recipes.substitutes' | t }}:</strong>
                          {{ ing.substitutes?.join(', ') }}
                        </span>
                      </span>
                    </label>
                  </ng-template>
                </li>
              </ul>
              <app-button
                *ngIf="inlineEditing"
                variant="outline"
                [fullWidth]="true"
                data-test="recipe-add-ingredient"
                (onClick)="addIngredient()"
              >
                {{ 'recipes.editor.add_ingredient' | t }}
              </app-button>
              <div *ngIf="!embedded" class="recipe-detail__ingredients-actions">
                <app-button
                  variant="outline"
                  [fullWidth]="true"
                  data-test="recipe-cooking-mark-done"
                  [disabled]="cookingRecipeId === recipe.id"
                  (onClick)="cookRequested.emit()"
                  >{{ 'recipes.cocinar_ahora' | t }}</app-button
                >
              </div>
            </section>

            <section
              [hidden]="detailSection !== 'guidance'"
              id="recipe-detail-panel-guidance"
              role="tabpanel"
              tabindex="0"
              aria-labelledby="recipe-detail-tab-guidance"
              class="recipe-detail__tab-panel recipe-detail__section"
              data-test="recipe-guidance"
            >
              <section
                *ngIf="inlineEditing"
                class="recipe-detail__panel recipe-detail__inline-groups"
              >
                <h3>{{ 'recipes.editor.section_equipment' | t }}</h3>
                <label class="recipe-detail__inline-field">
                  <span>{{ 'recipes.editor.appliances' | t }}</span>
                  <textarea
                    [ngModel]="
                      recipe.guidance?.appliances?.join(
                        '
'
                      ) ?? ''
                    "
                    (ngModelChange)="setGuidanceList('appliances', $event)"
                    rows="3"
                  ></textarea>
                </label>
                <label class="recipe-detail__inline-field">
                  <span>{{ 'recipes.utensils' | t }}</span>
                  <textarea
                    [ngModel]="
                      recipe.utensils.join(
                        '
'
                      )
                    "
                    (ngModelChange)="setRecipeList('utensils', $event)"
                    rows="3"
                  ></textarea>
                </label>
                <label class="recipe-detail__inline-field">
                  <span>{{ 'recipes.editor.parallel_tasks' | t }}</span>
                  <textarea
                    [ngModel]="
                      recipe.guidance?.parallelTasks?.join(
                        '
'
                      ) ?? ''
                    "
                    (ngModelChange)="setGuidanceList('parallelTasks', $event)"
                    rows="3"
                  ></textarea>
                </label>
                <label class="recipe-detail__inline-field">
                  <span>{{ 'recipes.editor.tips_variations' | t }}</span>
                  <textarea
                    [ngModel]="
                      recipe.guidance?.tipsAndVariations?.join(
                        '
'
                      ) ?? ''
                    "
                    (ngModelChange)="setGuidanceList('tipsAndVariations', $event)"
                    rows="3"
                  ></textarea>
                </label>
              </section>
              <section
                *ngIf="
                  !inlineEditing && (recipe.guidance?.appliances?.length || recipe.utensils.length)
                "
                class="recipe-detail__panel"
                data-test="recipe-equipment"
              >
                <h3>{{ 'recipes.appliances' | t }}</h3>
                <ul *ngIf="recipe.guidance?.appliances?.length" class="recipe-detail__plain-list">
                  <li *ngFor="let appliance of recipe.guidance?.appliances">{{ appliance }}</li>
                </ul>
                <h4 *ngIf="recipe.utensils.length">{{ 'recipes.utensils' | t }}</h4>
                <ul *ngIf="recipe.utensils.length" class="recipe-detail__plain-list">
                  <li *ngFor="let utensil of recipe.utensils">{{ utensil }}</li>
                </ul>
              </section>
              <section
                *ngIf="!inlineEditing && recipe.guidance?.parallelTasks?.length"
                class="recipe-detail__panel"
                data-test="recipe-parallel-tasks"
              >
                <h3>{{ 'recipes.parallel_tasks' | t }}</h3>
                <ul class="recipe-detail__plain-list">
                  <li *ngFor="let task of recipe.guidance?.parallelTasks">{{ task }}</li>
                </ul>
              </section>
              <section
                *ngIf="!inlineEditing && recipe.guidance?.tipsAndVariations?.length"
                class="recipe-detail__panel"
                data-test="recipe-tips-variations"
              >
                <h3>{{ 'recipes.tips_variations' | t }}</h3>
                <ul class="recipe-detail__plain-list">
                  <li *ngFor="let tip of recipe.guidance?.tipsAndVariations">{{ tip }}</li>
                </ul>
              </section>
              <section
                *ngIf="!inlineEditing && recipe.sourceAttribution as source"
                class="recipe-detail__source"
              >
                <h3>{{ 'recipes.book.source' | t }}</h3>
                <strong>{{ source.publisher }}</strong>
                <p *ngIf="source.title">{{ source.title }}</p>
                <p *ngIf="source.note">{{ source.note }}</p>
                <a
                  *ngIf="sourceUrl as sourceUrl"
                  [href]="sourceUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  >{{ 'recipes.book.open_source' | t }}</a
                >
              </section>
              <p
                *ngIf="
                  !inlineEditing &&
                  !recipe.guidance?.appliances?.length &&
                  !recipe.utensils.length &&
                  !recipe.guidance?.parallelTasks?.length &&
                  !recipe.guidance?.tipsAndVariations?.length &&
                  !recipe.sourceAttribution
                "
                class="recipe-detail__empty"
              >
                {{ 'recipes.detail.empty_guidance' | t }}
              </p>
            </section>

            <section
              [hidden]="detailSection !== 'storage'"
              id="recipe-detail-panel-storage"
              role="tabpanel"
              tabindex="0"
              aria-labelledby="recipe-detail-tab-storage"
              class="recipe-detail__tab-panel recipe-detail__section recipe-detail__panel"
              data-test="recipe-storage"
            >
              <ng-container *ngIf="inlineEditing; else storageView">
                <h3>{{ 'recipes.conservacion' | t }}</h3>
                <button
                  *ngIf="!recipe.storage"
                  type="button"
                  class="recipe-detail__inline-add"
                  (click)="addStorage()"
                >
                  {{ 'recipes.editor.enable_storage' | t }}
                </button>
                <div *ngIf="recipe.storage as storage" class="recipe-detail__inline-groups">
                  <label class="recipe-detail__inline-field">
                    <span>{{ 'recipes.editor.storage_method' | t }}</span>
                    <input [(ngModel)]="storage.method" maxlength="300" required />
                  </label>
                  <label class="recipe-detail__inline-field">
                    <span>{{ 'recipes.editor.storage_container' | t }}</span>
                    <input [(ngModel)]="storage.container" maxlength="160" />
                  </label>
                  <label class="recipe-detail__inline-field">
                    <span>{{ 'recipes.editor.storage_duration' | t }}</span>
                    <input [(ngModel)]="storage.duration" maxlength="160" required />
                  </label>
                  <label class="recipe-detail__inline-field">
                    <span>{{ 'recipes.editor.storage_reheating' | t }}</span>
                    <textarea [(ngModel)]="storage.reheatingInstructions" rows="2"></textarea>
                  </label>
                  <label class="recipe-detail__inline-check">
                    <input type="checkbox" [(ngModel)]="storage.freezingPossible" />
                    {{ 'recipes.editor.storage_freezing' | t }}
                  </label>
                  <label *ngIf="storage.freezingPossible" class="recipe-detail__inline-field">
                    <span>{{ 'recipes.editor.storage_freezing_duration' | t }}</span>
                    <input [(ngModel)]="storage.freezingDuration" maxlength="160" />
                  </label>
                </div>
              </ng-container>
              <ng-template #storageView>
                <ng-container *ngIf="recipe.storage; else noRecipeStorage">
                  <h3>{{ 'recipes.conservacion' | t }}</h3>
                  <p>
                    {{ recipe.storage.method }} ·
                    {{ 'recipes.storage_fridge' | t: { duration: recipe.storage.duration } }}
                  </p>
                  <p *ngIf="recipe.storage.container">
                    {{ 'recipes.container' | t: { name: recipe.storage.container } }}
                  </p>
                  <p *ngIf="recipe.storage.freezingPossible && recipe.storage.freezingDuration">
                    {{
                      'recipes.freezing_duration' | t: { duration: recipe.storage.freezingDuration }
                    }}
                  </p>
                  <p *ngIf="recipe.storage.freezingPossible === false">
                    {{ 'recipes.no_freezing' | t }}
                  </p>
                  <p *ngIf="recipe.storage.reheatingInstructions">
                    {{ 'recipes.recalentar' | t: { text: recipe.storage.reheatingInstructions } }}
                  </p>
                </ng-container>
                <ng-template #noRecipeStorage>
                  <h3>{{ 'recipes.conservacion' | t }}</h3>
                  <p class="recipe-detail__empty">{{ 'recipes.detail.empty_storage' | t }}</p>
                </ng-template>
              </ng-template>
              <section
                *ngIf="inlineEditing || recipe.nutrition || recipe.calories"
                class="recipe-detail__nutrition-section"
                data-test="recipe-nutrition"
              >
                <h4>{{ 'recipes.nutrition' | t }}</h4>
                <label *ngIf="inlineEditing" class="recipe-detail__inline-field">
                  <span>{{ 'recipes.editor.calories' | t }}</span>
                  <input
                    type="number"
                    min="0.01"
                    max="10000"
                    [ngModel]="recipe.calories ?? recipe.nutrition?.calories ?? 0"
                    (ngModelChange)="setRecipeCalories($event)"
                  />
                </label>
                <p *ngIf="!inlineEditing && recipe.calories" class="recipe-detail__calories">
                  {{ 'recipes.kcal_per_serving' | t: { n: recipe.calories } }}
                </p>
                <ng-container *ngIf="inlineEditing; else nutritionDisplay">
                  <button
                    *ngIf="!recipe.nutrition"
                    type="button"
                    class="recipe-detail__inline-add"
                    (click)="addNutrition()"
                  >
                    {{ 'recipes.editor.enable_nutrition' | t }}
                  </button>
                  <div
                    *ngIf="recipe.nutrition as editableNutrition"
                    class="recipe-detail__nutrition-editor"
                  >
                    <label class="recipe-detail__inline-field">
                      <span>{{ 'recipes.editor.protein' | t }}</span>
                      <input type="number" min="0" [(ngModel)]="editableNutrition.protein" />
                    </label>
                    <label class="recipe-detail__inline-field">
                      <span>{{ 'recipes.editor.carbs' | t }}</span>
                      <input type="number" min="0" [(ngModel)]="editableNutrition.carbs" />
                    </label>
                    <label class="recipe-detail__inline-field">
                      <span>{{ 'recipes.editor.fat' | t }}</span>
                      <input type="number" min="0" [(ngModel)]="editableNutrition.fat" />
                    </label>
                    <label class="recipe-detail__inline-field">
                      <span>{{ 'recipes.editor.fiber' | t }}</span>
                      <input
                        type="number"
                        min="0"
                        [ngModel]="editableNutrition.fiber ?? 0"
                        (ngModelChange)="editableNutrition.fiber = $event"
                      />
                    </label>
                  </div>
                </ng-container>
                <ng-template #nutritionDisplay>
                  <dl *ngIf="recipe.nutrition as nutrition" class="recipe-detail__nutrition">
                    <div *ngIf="nutrition.protein !== undefined">
                      <dt>{{ 'recipes.protein' | t }}</dt>
                      <dd>{{ nutrition.protein }} g</dd>
                    </div>
                    <div *ngIf="nutrition.carbs !== undefined">
                      <dt>{{ 'recipes.carbs' | t }}</dt>
                      <dd>{{ nutrition.carbs }} g</dd>
                    </div>
                    <div *ngIf="nutrition.fat !== undefined">
                      <dt>{{ 'recipes.fat' | t }}</dt>
                      <dd>{{ nutrition.fat }} g</dd>
                    </div>
                    <div *ngIf="nutrition.fiber !== undefined && nutrition.fiber !== null">
                      <dt>{{ 'recipes.fiber' | t }}</dt>
                      <dd>{{ nutrition.fiber }} g</dd>
                    </div>
                    <div *ngIf="nutrition.sugar !== undefined">
                      <dt>{{ 'recipes.sugar' | t }}</dt>
                      <dd>{{ nutrition.sugar }} g</dd>
                    </div>
                    <div *ngIf="nutrition.sodium !== undefined">
                      <dt>{{ 'recipes.sodium' | t }}</dt>
                      <dd>{{ nutrition.sodium }} mg</dd>
                    </div>
                  </dl>
                </ng-template>
              </section>
            </section>
          </div>
        </div>

        <footer *ngIf="!isCookingMode && !embedded" class="recipe-detail__actions">
          <app-button
            variant="primary"
            [fullWidth]="true"
            data-test="recipe-cooking-open"
            (onClick)="cookingModeEntered.emit()"
          >
            <app-icon name="kitchen" [size]="16" [label]="null" />
            {{ (hasCookingSession ? 'recipes.cooking.mode_open' : 'recipes.cooking.start') | t }}
          </app-button>
        </footer>
      </article>
    </section>
  `,
  styleUrls: ['./recipe-detail-view.component.css']
})
export class RecipeDetailViewComponent {
  private readonly i18n = inject(I18nService);

  @Input({ required: true }) recipe!: Recipe;
  @Input() isCookingMode = false;
  @Input() hasCookingSession = false;
  @Input() servings = 2;
  @Input() detailSection: RecipeDetailSection = 'preparation';
  @Input() checkedIngredients: ReadonlySet<number> = new Set<number>();
  @Input() detailLevel: DetailLevel = 'intermediate';
  @Input() cookingRecipeId: string | null = null;
  @Input() canEdit = false;
  @Input() canDelete = false;
  @Input() deleting = false;
  @Input() embedded = false;
  @Input() showEmbeddedTitle = true;
  @Input() showServingsControl = true;
  @Input() inlineEditing = false;
  @Input() imageUrl: string | null = null;
  @Input() difficultyLabel = '';
  @Input() difficultyVariant: BadgeVariant = 'warning';
  @Input() countryLabel = '';
  @Input() sourceUrl: string | null = null;
  @Input() steps: RecipeInstructionStep[] = [];

  readonly measurementUnitOptions: PickerOption[] = RECIPE_MEASUREMENT_UNITS.map((value) => ({
    value,
    label: value
  }));
  readonly temperatureUnitOptions: PickerOption[] = [
    { value: 'C', label: '°C' },
    { value: 'F', label: '°F' }
  ];

  get difficultyOptions(): PickerOption[] {
    return [
      { value: 'easy', label: this.i18n.t('recipes.facil') },
      { value: 'medium', label: this.i18n.t('recipes.medio') },
      { value: 'hard', label: this.i18n.t('recipes.dificil') }
    ];
  }

  showAllPreparationSteps = false;

  @Output() closeRequested = new EventEmitter<void>();
  @Output() editRequested = new EventEmitter<void>();
  @Output() deleteRequested = new EventEmitter<void>();
  @Output() servingsChanged = new EventEmitter<number | string>();
  @Output() detailSectionChanged = new EventEmitter<RecipeDetailSection>();
  @Output() detailLevelChanged = new EventEmitter<DetailLevel>();
  @Output() detailTabKeydown = new EventEmitter<{ event: KeyboardEvent; index: number }>();
  @Output() ingredientChecked = new EventEmitter<{ index: number; event: Event }>();
  @Output() cookingModeEntered = new EventEmitter<void>();
  @Output() cookRequested = new EventEmitter<void>();
  @Output() favoriteToggled = new EventEmitter<void>();
  @Output() cookingModeExited = new EventEmitter<void>();

  selectDetailLevel(level: DetailLevel): void {
    this.showAllPreparationSteps = false;
    this.detailLevelChanged.emit(level);
  }

  adjustServings(delta: number): void {
    const current = Number(this.servings);
    const base = Number.isFinite(current) && current >= 1 ? Math.floor(current) : 1;
    this.servingsChanged.emit(Math.max(1, base + delta));
  }

  detailLevelLabel(level: DetailLevel): TranslationKey {
    return recipeDetailLevelLabelKey(level);
  }

  handleDetailTabKeydown(event: KeyboardEvent, index: number): void {
    this.detailTabKeydown.emit({ event, index });
  }

  scaledIngredientQuantity(quantity: number): number {
    return scaleRecipeQuantity(quantity, this.recipe.servings || 2, this.servings);
  }

  updateSubstitutes(ingredient: RecipeIngredient, value: string): void {
    ingredient.substitutes = value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  addIngredient(): void {
    this.recipe.ingredients.push({
      name: '',
      quantity: 1,
      unit: 'g',
      preparation: null,
      isOptional: false,
      substitutes: [],
      notes: null
    });
  }

  removeIngredient(index: number): void {
    this.recipe.ingredients.splice(index, 1);
  }

  addStep(): void {
    const steps = this.mutableSteps();
    steps.push({
      stepNumber: steps.length + 1,
      instruction: '',
      duration: null,
      tips: null,
      warning: null,
      timerRequired: false,
      timerDuration: null
    });
    this.steps = steps;
  }

  removeStep(index: number): void {
    const steps = this.mutableSteps();
    steps.splice(index, 1);
    steps.forEach((step, stepIndex) => (step.stepNumber = stepIndex + 1));
    this.steps = steps;
  }

  setStepTemperature(step: RecipeInstructionStep, value: number): void {
    step.temperature = { value: Number(value) || 0, unit: step.temperature?.unit ?? 'C' };
  }

  setGuidanceList(key: 'appliances' | 'parallelTasks' | 'tipsAndVariations', value: string): void {
    const guidance = this.mutableGuidance();
    guidance[key] = value
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  setRecipeList(key: 'utensils', value: string): void {
    this.recipe[key] = value
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  setDifficulty(value: string | null): void {
    if (value === 'easy' || value === 'medium' || value === 'hard') {
      const difficulty: Difficulty = value;
      this.recipe.difficulty = difficulty;
    }
  }

  setMeasurementUnit(ingredient: RecipeIngredient, value: string | null): void {
    if (value && RECIPE_MEASUREMENT_UNITS.includes(value as MeasurementUnit)) {
      ingredient.unit = value as MeasurementUnit;
    }
  }

  setTemperatureUnit(step: RecipeInstructionStep, value: string | null): void {
    if (step.temperature && (value === 'C' || value === 'F')) {
      step.temperature.unit = value;
    }
  }

  updateBatchCookingWarning(value: string): void {
    this.mutableGuidance().batchCookingWarning = value.trim() ? value : null;
  }

  addStorage(): void {
    this.recipe.storage = {
      method: '',
      duration: '',
      freezingPossible: false
    };
  }

  addNutrition(): void {
    this.recipe.nutrition = {
      calories: Number(this.recipe.calories ?? 0),
      protein: 0,
      carbs: 0,
      fat: 0,
      fiber: 0
    };
  }

  setRecipeCalories(value: number): void {
    this.recipe.calories = Number(value) || 0;
    if (this.recipe.nutrition) this.recipe.nutrition.calories = this.recipe.calories;
  }

  private mutableSteps(): RecipeInstructionStep[] {
    if (this.recipe.instructionsByLevel) return this.recipe.instructionsByLevel[this.detailLevel];
    this.recipe.steps ??= [];
    return this.recipe.steps;
  }

  private mutableGuidance(): RecipeGuidance {
    this.recipe.guidance ??= {
      appliances: [],
      parallelTasks: [],
      tipsAndVariations: []
    };
    return this.recipe.guidance;
  }
}
