import { onHouseholdContextChange } from '../../core/utils/household-context';
import { CommonModule } from '@angular/common';
import { Component, computed, effect, inject, OnDestroy, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { CalendarService, WeeklyPlanGenerationParams } from '../../core/services/calendar.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { HouseholdService } from '../../core/services/household.service';
import { I18nService } from '../../core/services/i18n.service';
import { PantryService } from '../../core/services/pantry.service';
import { TasteProfileService } from '../../core/services/taste-profile.service';
import { ToastService } from '../../core/services/toast.service';
import { dateLocale } from '../../core/time';
import type { TranslationKey } from '../../core/i18n';
import { AiParticipantsComponent } from '../../shared/components/ai-participants.component';
import { IconComponent } from '../../shared/components/ui/icon/icon.component';
import type { AIGuestPreferences } from '../../shared/models/ai-config.model';
import { CalendarMeal, MealType, MEAL_ORDER } from '../../shared/models/calendar.model';
import { GOAL_OPTIONS, TasteGoal, toggleTasteGoal } from '../../shared/models/taste-profile';
import { MEAL_LABEL_KEYS } from '../../core/i18n/labels';
import { plannedMealTypes } from '../../core/meal-times';
import { addDays, parseISODate, startOfWeek, toISODate } from './calendar.util';
import { readCalendarErrorCode } from './calendar-error';
import {
  clearWeeklyPlanningState,
  readWeeklyPlanningState,
  saveWeeklyPlanningState,
  WeeklyPlanProposal,
  WeeklyPlanProposalDay,
  WeeklyPlanProposalMeal,
  WeeklyPlanningSession
} from './weekly-planning.state';
import { PlanningNavigationService } from './planning-navigation';
import { CalendarReplanComponent } from './calendar-replan.component';
import {
  ProposalChatResult,
  ProposalChatTarget,
  WeeklyPlanProposalChatComponent
} from './weekly-plan-proposal-chat.component';
import { WeeklyPlanProposalMealComponent } from './weekly-plan-proposal-meal.component';
import {
  emptyProposalMeal,
  knownDayCalories,
  proposalMealFromRecipe,
  proposalShoppingList
} from './weekly-plan-proposal.util';
import { isCompleteRecipeSnapshot } from './calendar-recipe.util';
import { clearTabParam } from '../../core/utils/tab-url';
import { canReplanMeal } from './calendar-view.util';

const MEAL_TYPES: MealType[] = [...MEAL_ORDER];
const MAX_CHAT_MEALS = 28;

@Component({
  selector: 'app-weekly-planning',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    TranslatePipe,
    IconComponent,
    AiParticipantsComponent,
    CalendarReplanComponent,
    WeeklyPlanProposalChatComponent,
    WeeklyPlanProposalMealComponent
  ],
  template: `
    <main class="weekly-planning" data-test="weekly-planning-page">
      <header class="weekly-planning__header">
        <a
          class="planning-back"
          data-app-bar="back"
          routerLink="/calendar"
          [attr.aria-disabled]="isBusy()"
        >
          <app-icon name="chevron_left" [size]="18" [label]="null" />
          <span>{{ 'calendar.planning.back_to_calendar' | t }}</span>
        </a>
        <div>
          <p class="planning-eyebrow">{{ 'calendar.planning.eyebrow' | t }}</p>
          <h1 class="app-bar-title">{{ 'calendar.planning.title' | t }}</h1>
          <p class="planning-lede">{{ 'calendar.planning.intro' | t }}</p>
        </div>
      </header>

      <nav class="planning-tabs" role="tablist" [attr.aria-label]="'calendar.planning.title' | t">
        <button
          type="button"
          role="tab"
          id="planning-tab-create"
          aria-controls="planning-panel-create"
          [attr.aria-selected]="tab() === 'plan'"
          [class.is-active]="tab() === 'plan'"
          [disabled]="isBusy()"
          (click)="selectTab('plan')"
        >
          {{ 'calendar.planning.plan_tab' | t }}
        </button>
        <button
          type="button"
          role="tab"
          id="planning-tab-list"
          aria-controls="planning-panel-list"
          [attr.aria-selected]="tab() === 'list'"
          [class.is-active]="tab() === 'list'"
          [disabled]="isBusy()"
          (click)="selectTab('list')"
        >
          {{ 'calendar.planning.list_tab' | t }}
          <span class="planning-tabs__count" *ngIf="meals().length">{{ meals().length }}</span>
        </button>
      </nav>

      <section
        *ngIf="tab() === 'plan'"
        id="planning-panel-create"
        role="tabpanel"
        aria-labelledby="planning-tab-create"
        class="planning-panel"
        data-test="planning-wizard"
      >
        <ol class="planning-steps" [attr.aria-label]="'calendar.planning.steps' | t">
          <li [class.is-current]="step() === 1" [class.is-done]="step() > 1">
            <span>1</span><span>{{ 'calendar.planning.step_setup' | t }}</span>
          </li>
          <li [class.is-current]="step() === 2" [class.is-done]="step() > 2">
            <span>2</span><span>{{ 'calendar.planning.step_review' | t }}</span>
          </li>
          <li [class.is-current]="step() === 3">
            <span>3</span><span>{{ 'calendar.planning.step_save' | t }}</span>
          </li>
        </ol>

        <section *ngIf="step() === 1" class="planning-card" data-test="planning-step-setup">
          <ng-container *ngIf="setupPart() === 'meals'">
            <div class="planning-card__heading">
              <div>
                <h2>{{ 'calendar.planning.setup_title' | t }}</h2>
                <p>{{ 'calendar.planning.setup_hint' | t }}</p>
              </div>
              <span class="planning-week-tag">{{ planRangeLabel() }}</span>
            </div>
            <p *ngIf="caducanPronto().length" class="planning-hint" data-test="gen-caducidades">
              {{ 'calendar.caducan_pronto' | t: { productos: caducanPronto().join(', ') } }}
            </p>

            <div class="planning-form-grid">
              <label class="planning-field">
                <span>{{ 'calendar.planning.range_start' | t }}</span>
                <input
                  type="date"
                  name="planStartDate"
                  [(ngModel)]="planStartDate"
                  (ngModelChange)="onPlanningRangeChanged()"
                  [disabled]="isBusy()"
                  data-test="planning-range-start"
                />
              </label>
              <label class="planning-field">
                <span>{{ 'calendar.planning.range_end' | t }}</span>
                <input
                  type="date"
                  name="planEndDate"
                  [min]="planStartDate"
                  [(ngModel)]="planEndDate"
                  (ngModelChange)="onPlanningRangeChanged()"
                  [disabled]="isBusy()"
                  data-test="planning-range-end"
                />
              </label>
              <label class="planning-field">
                <span>{{ 'calendar.calorias_diarias_opcional' | t }}</span>
                <input
                  type="number"
                  name="planCalories"
                  min="800"
                  max="6000"
                  step="50"
                  [(ngModel)]="caloriesTarget"
                  (ngModelChange)="saveSession()"
                  [disabled]="isBusy()"
                />
              </label>
            </div>
            <p
              *ngIf="!isValidPlanningRange()"
              class="planning-hint"
              role="alert"
              data-test="planning-range-error"
            >
              {{ 'calendar.planning.range_limit' | t }}
            </p>

            <fieldset class="planning-fieldset">
              <legend>{{ 'calendar.objetivo' | t }}</legend>
              <div class="planning-option-grid">
                <button
                  *ngFor="let goal of goalOptions"
                  type="button"
                  class="planning-choice"
                  [attr.data-test]="'planning-goal-' + goal.value"
                  [class.is-selected]="goalTypes.includes(goal.value)"
                  [attr.aria-pressed]="goalTypes.includes(goal.value)"
                  [disabled]="isBusy()"
                  (click)="toggleGoal(goal.value)"
                >
                  <app-icon [name]="goal.icon" [size]="18" [label]="null" />
                  <span>{{ goal.labelKey | t }}</span>
                </button>
              </div>
              <label class="planning-field" *ngIf="goalTypes.includes('custom')">
                <span>{{ 'calendar.describe_tu_objetivo' | t }}</span>
                <textarea
                  name="planningGoalFeedback"
                  rows="3"
                  [(ngModel)]="customInstructions"
                  (ngModelChange)="saveSession()"
                  [disabled]="isBusy()"
                  [placeholder]="'calendar.ej_cenas_ligeras_y' | t"
                ></textarea>
              </label>
            </fieldset>

            <fieldset class="planning-fieldset">
              <legend>{{ 'calendar.que_comidas_quieres_en' | t }}</legend>
              <p class="planning-hint">{{ 'calendar.planning.meal_selection_hint' | t }}</p>
              <div class="planning-meal-grid">
                <label *ngFor="let meal of allowedMealTypes()" class="planning-check">
                  <input
                    type="checkbox"
                    [attr.data-test]="'planning-meal-' + meal"
                    [checked]="mealTypes.includes(meal)"
                    [disabled]="isBusy()"
                    (change)="toggleMealType(meal, $any($event.target).checked)"
                  />
                  <span>{{ mealLabel(meal) }}</span>
                </label>
              </div>
            </fieldset>
          </ng-container>

          <app-ai-participants
            *ngIf="setupPart() === 'people'"
            [members]="members()"
            [selectedMemberIds]="householdMemberIds"
            (selectedMemberIdsChange)="updateMembers($event)"
            [guests]="guests"
            (guestsChange)="updateGuests($event)"
          />

          <p
            *ngIf="errorKey() as key"
            class="planning-alert"
            role="alert"
            data-test="planning-error"
          >
            {{ key | t }}
          </p>
          <div class="planning-actions planning-actions--sticky">
            <ng-container *ngIf="setupPart() === 'meals'; else peopleActions">
              <button
                type="button"
                class="planning-button planning-button--quiet"
                (click)="discardWorkflow()"
                [disabled]="isBusy()"
              >
                {{ 'calendar.planning.discard' | t }}
              </button>
              <button
                type="button"
                class="planning-button planning-button--primary"
                [disabled]="!canGenerate()"
                data-test="planning-people"
                (click)="setupPart.set('people')"
              >
                {{ 'calendar.planning.continue' | t }}
              </button>
            </ng-container>
            <ng-template #peopleActions>
              <button
                type="button"
                class="planning-button planning-button--quiet"
                data-test="planning-people-back"
                (click)="setupPart.set('meals')"
                [disabled]="isBusy()"
              >
                {{ 'calendar.planning.previous' | t }}
              </button>
              <button
                type="button"
                class="planning-button planning-button--primary"
                [disabled]="!canGenerate()"
                [attr.aria-busy]="isGenerating()"
                data-test="planning-generate"
                (click)="generateWeeklyPlan()"
              >
                <span *ngIf="!isGenerating()">{{ 'calendar.planning.generate' | t }}</span>
                <span *ngIf="isGenerating()" role="status">{{
                  'calendar.planning.generating' | t
                }}</span>
                <span class="planning-spinner" *ngIf="isGenerating()" aria-hidden="true"></span>
              </button>
            </ng-template>
          </div>
        </section>

        <section *ngIf="step() === 2" class="planning-card" data-test="planning-step-review">
          <div class="planning-card__heading">
            <div>
              <h2>{{ 'calendar.planning.review_title' | t }}</h2>
              <p>{{ 'calendar.planning.review_hint' | t }}</p>
            </div>
            <button
              type="button"
              class="planning-button planning-button--quiet"
              (click)="stepBackToSetup()"
            >
              {{ 'calendar.planning.edit_criteria' | t }}
            </button>
          </div>
          <p *ngIf="!proposal()" class="planning-alert" role="alert">
            {{ 'calendar.planning.no_proposal' | t }}
          </p>
          <div class="planning-selection-actions" data-test="proposal-selection-actions">
            <span>{{
              'calendar.planning.selected_count' | t: { count: selectedProposalMealIds.length }
            }}</span>
            <div>
              <button
                type="button"
                class="planning-link-button"
                (click)="selectAllProposalMeals()"
                [disabled]="
                  !proposalMealCount() || selectedProposalMealIds.length === proposalMealCount()
                "
              >
                {{ 'calendar.planning.select_all' | t }}
              </button>
              <button
                type="button"
                class="planning-link-button"
                (click)="clearProposalSelection()"
                [disabled]="!selectedProposalMealIds.length"
              >
                {{ 'calendar.planning.clear_selection' | t }}
              </button>
              <button
                type="button"
                class="planning-link-button"
                (click)="removeSelectedProposalMeals()"
                [disabled]="!selectedProposalMealIds.length"
              >
                {{ 'calendar.planning.proposal.remove_selected' | t }}
              </button>
              <button
                type="button"
                class="planning-link-button"
                data-test="proposal-chat-selected"
                (click)="openProposalChat(selectedProposalMealIds)"
                [disabled]="
                  !selectedProposalMealIds.length || selectedProposalMealIds.length > maxChatMeals
                "
              >
                {{ 'calendar.planning.proposal.chat_selected' | t }}
              </button>
            </div>
          </div>
          <p
            *ngIf="selectedProposalMealIds.length > maxChatMeals"
            class="planning-hint"
            role="status"
          >
            {{ 'calendar.planning.proposal.chat_limit' | t: { max: maxChatMeals } }}
          </p>
          <article *ngFor="let day of proposal()?.days; trackBy: trackDay" class="planning-day">
            <header class="planning-day__header">
              <h3>{{ formatDate(day.date) }}</h3>
              <span *ngIf="day.totalCalories">{{ day.totalCalories | number }} kcal</span>
            </header>
            <app-weekly-plan-proposal-meal
              *ngFor="let entry of draftMeals(day); trackBy: trackDraftMeal"
              [meal]="entry[1]"
              [mealType]="entry[0]"
              [date]="day.date"
              [dateLabel]="formatDate(day.date)"
              [householdMemberIds]="householdMemberIds"
              [guests]="guests"
              [selected]="selectedProposalMealIds.includes(proposalMealId(day.date, entry[0]))"
              [canMoveEarlier]="canMoveProposal(day.date, -1)"
              [canMoveLater]="canMoveProposal(day.date, 1)"
              (mealChange)="updateProposalMeal(day.date, entry[0], $event)"
              (chatRequested)="openProposalChat([proposalMealId(day.date, entry[0])])"
              (selectedChange)="toggleProposalMealSelection(day.date, entry[0], $event)"
              (moveRequested)="moveProposalMeal(day.date, entry[0], $event)"
            />
          </article>
          <section *ngIf="proposal()?.shoppingList?.length" class="planning-shopping-list">
            <h3>{{ 'calendar.planning.shopping_list' | t }}</h3>
            <ul>
              <li *ngFor="let item of proposal()?.shoppingList">{{ item }}</li>
            </ul>
          </section>
          <p *ngIf="errorKey() as key" class="planning-alert" role="alert">{{ key | t }}</p>
          <div class="planning-actions">
            <button
              type="button"
              class="planning-button planning-button--quiet"
              (click)="setStep(1)"
            >
              {{ 'calendar.planning.previous' | t }}
            </button>
            <button
              type="button"
              class="planning-button planning-button--primary"
              [disabled]="!proposal() || proposalMealCount() === 0"
              (click)="setStep(3)"
            >
              {{ 'calendar.planning.continue' | t }}
            </button>
          </div>
        </section>

        <section *ngIf="step() === 3" class="planning-card" data-test="planning-step-confirm">
          <h2>{{ 'calendar.planning.confirm_title' | t }}</h2>
          <p>
            {{
              'calendar.planning.confirm_hint'
                | t: { period: planRangeLabel(), count: proposalMealCount() }
            }}
          </p>
          <div class="planning-confirm-summary">
            <span>{{ 'calendar.planning.confirm_meals' | t }}</span>
            <strong>{{ proposalMealCount() }}</strong>
          </div>
          <p *ngIf="errorKey() as key" class="planning-alert" role="alert">{{ key | t }}</p>
          <div class="planning-actions">
            <button
              type="button"
              class="planning-button planning-button--quiet"
              [disabled]="isBusy()"
              (click)="setStep(2)"
            >
              {{ 'calendar.planning.review_again' | t }}
            </button>
            <button
              type="button"
              class="planning-button planning-button--primary"
              [disabled]="!canApply()"
              [attr.aria-busy]="isApplying()"
              data-test="planning-apply"
              (click)="applyDraft()"
            >
              {{
                isApplying() ? ('calendar.planning.saving' | t) : ('calendar.planning.apply' | t)
              }}
            </button>
          </div>
        </section>
      </section>

      <section
        *ngIf="tab() === 'list'"
        id="planning-panel-list"
        role="tabpanel"
        aria-labelledby="planning-tab-list"
        class="planning-panel"
        data-test="planning-list"
      >
        <div class="planning-card planning-card--list">
          <div class="planning-card__heading planning-card__heading--list">
            <div>
              <h2>{{ 'calendar.planning.list_title' | t }}</h2>
              <p>{{ 'calendar.planning.list_hint' | t }}</p>
            </div>
            <div
              class="planning-week-controls"
              role="group"
              [attr.aria-label]="'calendar.planning.week_start' | t"
            >
              <button
                type="button"
                class="planning-icon-button"
                [attr.aria-label]="'calendar.planning.previous_week' | t"
                (click)="shiftListWeek(-1)"
              >
                <app-icon name="chevron_left" [size]="18" [label]="null" />
              </button>
              <label class="planning-field planning-field--week">
                <span class="visually-hidden">{{ 'calendar.planning.week_start' | t }}</span>
                <input type="date" [(ngModel)]="weekStart" (ngModelChange)="onWeekStartChanged()" />
              </label>
              <button
                type="button"
                class="planning-icon-button"
                [attr.aria-label]="'calendar.planning.next_week' | t"
                (click)="shiftListWeek(1)"
              >
                <app-icon name="chevron_right" [size]="18" [label]="null" />
              </button>
            </div>
          </div>

          <div class="planning-selection-actions">
            <span>{{
              'calendar.planning.selected_count' | t: { count: selectedMealIds.length }
            }}</span>
            <div>
              <button
                type="button"
                class="planning-link-button"
                (click)="selectAllMeals()"
                [disabled]="isLoadingMeals() || !eligibleMeals().length"
              >
                {{ 'calendar.planning.select_all' | t }}
              </button>
              <button
                type="button"
                class="planning-link-button"
                (click)="clearSelection()"
                [disabled]="!selectedMealIds.length"
              >
                {{ 'calendar.planning.clear_selection' | t }}
              </button>
            </div>
          </div>

          <p *ngIf="isLoadingMeals()" class="planning-status" role="status">
            {{ 'calendar.planning.loading' | t }}
          </p>
          <p *ngIf="loadFailed()" class="planning-alert" role="alert">
            {{ 'calendar.planning.load_failed' | t }}
          </p>
          <p *ngIf="!isLoadingMeals() && !loadFailed() && !meals().length" class="planning-empty">
            {{ 'calendar.planning.empty' | t }}
          </p>
          <article
            *ngFor="let meal of meals(); trackBy: trackMeal"
            class="planning-list-item"
            [class.is-completed]="meal.completed"
            [attr.data-test]="'planning-list-item-' + meal.id"
          >
            <label class="planning-check planning-list-item__check">
              <input
                type="checkbox"
                [checked]="selectedMealIds.includes(meal.id)"
                [disabled]="!canReplan(meal)"
                [attr.aria-label]="
                  'calendar.planning.select_meal'
                    | t: { meal: meal.title, date: formatDate(meal.date) }
                "
                (change)="toggleMealSelection(meal.id, $any($event.target).checked)"
              />
            </label>
            <div class="planning-list-item__main">
              <p class="planning-list-item__date">
                {{ formatDate(meal.date) }} · {{ mealLabel(meal.mealType) }}
              </p>
              <h3>{{ meal.title }}</h3>
              <p class="planning-list-item__meta">
                <span *ngIf="meal.time">{{ meal.time }}</span>
                <span>{{ 'calendar.raciones' | t }}: {{ meal.servings }}</span>
                <span *ngIf="meal.completed">{{ 'calendar.planning.completed' | t }}</span>
              </p>
            </div>
            <button
              type="button"
              class="planning-button planning-button--quiet"
              (click)="openMeal(meal)"
            >
              {{ 'calendar.planning.details' | t }}
            </button>
          </article>

          <p *ngIf="isInterrupted()" class="planning-alert" role="alert">
            {{ 'calendar.planning.interrupted' | t }}
          </p>
          <div class="planning-actions planning-actions--sticky">
            <button
              type="button"
              class="planning-button planning-button--primary"
              [disabled]="
                selectedMealIds.length === 0 || selectedMealIds.length > 28 || isLoadingMeals()
              "
              data-test="planning-replan-selected"
              (click)="replanSelected()"
            >
              {{ 'calendar.planning.replan_selected' | t: { count: selectedMealIds.length } }}
            </button>
          </div>
        </div>
      </section>
    </main>
    <app-calendar-replan
      *ngIf="isReplanModalOpen"
      [weekStart]="weekStart"
      [weekEnd]="weekEnd"
      [initialSelectedIds]="selectedMealIds"
      [initialFeedback]="feedback"
      [navigationReturnUrl]="planningReturnUrl"
      (feedbackChange)="onReplanFeedbackChange($event)"
      (closed)="closeReplanModal()"
      (applied)="onReplanApplied()"
    />
    <app-weekly-plan-proposal-chat
      *ngIf="proposalChatTargets.length"
      [targets]="proposalChatTargets"
      [householdMemberIds]="householdMemberIds"
      [guests]="guests"
      (closed)="proposalChatTargets = []"
      (applied)="applyProposalChat($event)"
    />
  `,
  styles: [
    `
      :host {
        display: block;
        min-width: 0;
      }
      .weekly-planning {
        width: min(100%, 1120px);
        margin: 0 auto;
        padding-block: var(--container-padding);
        color: var(--text-primary);
      }
      .weekly-planning__header {
        display: grid;
        gap: 16px;
        margin-bottom: 22px;
      }
      .planning-back {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        width: fit-content;
        color: var(--text-secondary);
        text-decoration: none;
        font-weight: 600;
      }
      .planning-back[aria-disabled='true'] {
        pointer-events: none;
        opacity: 0.55;
      }
      .planning-eyebrow {
        margin: 0 0 5px;
        color: var(--primary-dark);
        font-size: 0.76rem;
        font-weight: 800;
        letter-spacing: 0.08em;
        text-transform: uppercase;
      }
      .weekly-planning h1 {
        margin: 0;
        font-size: clamp(1.5rem, 3vw, 2rem);
        line-height: 1.2;
      }
      .planning-lede {
        max-width: 68ch;
        margin: 8px 0 0;
        color: var(--text-secondary);
      }
      @media (max-width: 1023px) {
        .planning-lede {
          margin-top: 0;
        }
      }
      .planning-tabs {
        display: flex;
        gap: 8px;
        border-bottom: 1px solid var(--border-default);
        margin-bottom: 18px;
      }
      .planning-tabs button {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-height: 46px;
        padding: 0 16px;
        border: 0;
        border-bottom: 3px solid transparent;
        background: transparent;
        color: var(--text-secondary);
        font: inherit;
        font-weight: 700;
        cursor: pointer;
      }
      .planning-tabs button.is-active {
        border-bottom-color: var(--primary);
        color: var(--text-primary);
      }
      .planning-tabs button:focus-visible,
      .planning-button:focus-visible,
      .planning-icon-button:focus-visible,
      .planning-link-button:focus-visible,
      .planning-choice:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }
      .planning-tabs button:disabled {
        cursor: not-allowed;
        opacity: 0.6;
      }
      .planning-tabs__count {
        display: inline-grid;
        place-items: center;
        min-width: 22px;
        height: 22px;
        padding: 0 5px;
        border-radius: 20px;
        background: var(--bg-tertiary);
        font-size: 0.75rem;
      }
      .planning-panel {
        min-width: 0;
      }
      .planning-steps {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 10px;
        margin: 0 0 16px;
        padding: 0;
        list-style: none;
      }
      .planning-steps li {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        padding: 10px 12px;
        border-radius: 12px;
        background: var(--bg-tertiary);
        color: var(--text-secondary);
        font-size: 0.9rem;
        font-weight: 650;
      }
      .planning-steps li > span:first-child {
        display: grid;
        place-items: center;
        flex: 0 0 24px;
        width: 24px;
        height: 24px;
        border-radius: 50%;
        background: var(--bg-secondary);
        font-size: 0.8rem;
      }
      .planning-steps li.is-current {
        background: var(--primary-subtle);
        color: var(--primary-dark);
      }
      .planning-steps li.is-current > span:first-child,
      .planning-steps li.is-done > span:first-child {
        background: var(--primary-fill);
        color: white;
      }
      .planning-card {
        min-width: 0;
        padding: 24px;
        border: 1px solid var(--border-default);
        border-radius: 16px;
        background: var(--bg-secondary);
        box-shadow: 0 1px 3px rgb(24 24 27 / 5%);
      }
      .planning-card__heading {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 18px;
        margin-bottom: 22px;
      }
      .planning-card__heading h2,
      .planning-card > h2 {
        margin: 0;
        font-size: 1.2rem;
      }
      .planning-card__heading p {
        margin: 6px 0 0;
        color: var(--text-secondary);
      }
      .planning-week-tag {
        flex: 0 0 auto;
        padding: 7px 10px;
        border-radius: 999px;
        background: var(--primary-subtle);
        color: var(--primary-dark);
        font-weight: 700;
        font-size: 0.85rem;
      }
      .planning-form-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 14px;
      }
      .planning-field {
        display: grid;
        gap: 6px;
        min-width: 0;
        margin-bottom: 14px;
        color: var(--text-primary);
        font-size: 0.9rem;
        font-weight: 650;
      }
      .planning-field input,
      .planning-field textarea {
        width: 100%;
        min-width: 0;
        min-height: var(--button-control-height);
        box-sizing: border-box;
        padding: 9px 11px;
        border: 1px solid var(--border-default);
        border-radius: 9px;
        background: var(--bg-primary);
        color: var(--text-primary);
        font: inherit;
        font-weight: 400;
      }
      .planning-field textarea {
        resize: vertical;
      }
      .planning-field input:focus-visible,
      .planning-field textarea:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 1px;
        border-color: transparent;
      }
      .planning-fieldset {
        min-width: 0;
        margin: 8px 0 22px;
        padding: 0;
        border: 0;
      }
      .planning-fieldset legend {
        margin-bottom: 8px;
        font-weight: 750;
      }
      .planning-hint {
        margin: -2px 0 10px;
        color: var(--text-secondary);
        font-size: 0.88rem;
      }
      .planning-option-grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 9px;
      }
      .planning-choice {
        display: flex;
        align-items: center;
        justify-content: flex-start;
        gap: 8px;
        min-height: 44px;
        padding: 8px 10px;
        border: 1px solid var(--border-default);
        border-radius: 10px;
        background: var(--bg-secondary);
        color: var(--text-primary);
        font: inherit;
        cursor: pointer;
        text-align: left;
      }
      .planning-choice.is-selected {
        border-color: var(--primary);
        background: var(--primary-subtle);
        color: var(--primary-dark);
      }
      .planning-meal-grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 8px;
      }
      .planning-check {
        display: flex;
        align-items: center;
        gap: 9px;
        min-width: 0;
        min-height: var(--button-control-height);
        padding: 8px 10px;
        border: 1px solid var(--border-default);
        border-radius: 9px;
        background: var(--bg-primary);
        cursor: pointer;
      }
      .planning-check input {
        flex: 0 0 auto;
        width: 18px;
        height: 18px;
        accent-color: var(--primary);
      }
      .planning-actions {
        display: flex;
        justify-content: flex-end;
        align-items: center;
        gap: 10px;
        margin-top: 18px;
      }
      .planning-button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        min-height: 44px;
        padding: 9px 15px;
        border: 1px solid var(--border-default);
        border-radius: 10px;
        background: var(--bg-secondary);
        color: var(--text-primary);
        font: inherit;
        font-weight: 700;
        text-decoration: none;
        cursor: pointer;
      }
      .planning-button:disabled {
        cursor: not-allowed;
        opacity: 0.55;
      }
      .planning-button--primary {
        border-color: var(--primary);
        background: var(--primary-fill);
        color: white;
      }
      .planning-button[data-test='planning-generate'] {
        min-width: 16rem;
      }
      .planning-button--quiet {
        color: var(--text-secondary);
      }
      .planning-spinner {
        width: 16px;
        height: 16px;
        border: 2px solid currentColor;
        border-right-color: transparent;
        border-radius: 50%;
        animation: plan-spin 0.8s linear infinite;
      }
      @keyframes plan-spin {
        to {
          transform: rotate(360deg);
        }
      }
      .planning-alert {
        margin: 14px 0 0;
        padding: 11px 13px;
        border: 1px solid var(--color-error-100);
        border-radius: 10px;
        background: var(--color-error-50);
        color: var(--color-error-700);
      }
      .planning-day {
        margin-top: 20px;
        padding-top: 16px;
        border-top: 1px solid var(--border-default);
      }
      .planning-day__header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        margin-bottom: 10px;
      }
      .planning-day__header h3 {
        margin: 0;
        font-size: 1rem;
        text-transform: capitalize;
      }
      .planning-day__header span {
        color: var(--text-secondary);
        font-size: 0.85rem;
      }
      .planning-shopping-list {
        margin-top: 14px;
        padding: 12px 16px;
        border-radius: 12px;
        background: var(--bg-tertiary);
      }
      .planning-shopping-list h3 {
        margin: 0 0 8px;
        font-size: 0.95rem;
      }
      .planning-shopping-list ul {
        display: flex;
        flex-wrap: wrap;
        gap: 8px 22px;
        margin: 0;
        padding-left: 20px;
      }
      .planning-confirm-summary {
        display: flex;
        justify-content: space-between;
        max-width: 420px;
        margin-top: 18px;
        padding: 14px 0;
        border-block: 1px solid var(--border-default);
      }
      .planning-card--list {
        padding: 22px;
      }
      .planning-card__heading--list {
        align-items: center;
        margin-bottom: 14px;
      }
      .planning-week-controls {
        display: flex;
        align-items: center;
        gap: 5px;
      }
      .planning-icon-button {
        display: grid;
        place-items: center;
        width: 40px;
        height: 40px;
        border: 1px solid var(--border-default);
        border-radius: 9px;
        background: var(--bg-secondary);
        color: var(--text-primary);
        cursor: pointer;
      }
      .planning-field--week {
        width: 160px;
        margin: 0;
      }
      .planning-field--week input {
        min-height: 40px;
      }
      .planning-selection-actions {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 14px;
        padding: 10px 0;
        border-block: 1px solid var(--border-default);
        color: var(--text-secondary);
        font-size: 0.88rem;
      }
      .planning-selection-actions > div {
        display: flex;
        gap: 14px;
      }
      .planning-feedback {
        margin: 14px 0 2px;
      }
      .planning-link-button {
        min-height: 44px;
        border: 0;
        background: none;
        color: var(--primary-dark);
        font: inherit;
        font-weight: 700;
        cursor: pointer;
      }
      .planning-link-button:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .planning-list-item {
        display: flex;
        align-items: center;
        gap: 14px;
        min-width: 0;
        padding: 15px 0;
        border-bottom: 1px solid var(--border-default);
      }
      .planning-list-item__check {
        flex: 0 0 42px;
        justify-content: center;
        padding: 0;
        border: 0;
        background: transparent;
      }
      .planning-list-item__main {
        flex: 1 1 auto;
        min-width: 0;
      }
      .planning-list-item__date {
        margin: 0 0 3px;
        color: var(--text-secondary);
        font-size: 0.82rem;
      }
      .planning-list-item h3 {
        margin: 0;
        overflow-wrap: anywhere;
        font-size: 0.98rem;
      }
      .planning-list-item__meta {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 12px;
        margin: 5px 0 0;
        color: var(--text-secondary);
        font-size: 0.82rem;
      }
      .planning-list-item.is-completed {
        opacity: 0.65;
      }
      .planning-empty,
      .planning-status {
        padding: 22px 0;
        color: var(--text-secondary);
        text-align: center;
      }
      .planning-actions--sticky {
        position: sticky;
        bottom: 0;
        justify-content: flex-end;
        margin: 0 -22px -22px;
        padding: 14px max(22px, var(--assistant-clearance)) 14px 22px;
        border-top: 1px solid var(--border-default);
        background: color-mix(in srgb, var(--bg-secondary) 93%, transparent);
      }
      @media (max-width: 760px) {
        .planning-steps {
          gap: 5px;
        }
        .planning-steps li {
          flex-direction: column;
          align-items: flex-start;
          gap: 5px;
          padding: 8px;
          font-size: 0.77rem;
        }
        .planning-card {
          padding: 18px 15px;
          border-radius: 13px;
        }
        .planning-card__heading {
          flex-direction: column;
          align-items: stretch;
          gap: 10px;
        }
        .planning-week-tag {
          width: fit-content;
        }
        .planning-eyebrow {
          display: none;
        }
        .planning-form-grid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 0 var(--space-3);
        }
        .planning-form-grid > :last-child {
          grid-column: 1 / -1;
        }
        .planning-option-grid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .planning-meal-grid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .planning-card__heading--list {
          flex-direction: column;
          align-items: stretch;
        }
        .planning-week-controls {
          align-self: flex-start;
        }
        .planning-list-item {
          gap: 8px;
          flex-wrap: wrap;
        }
        .planning-list-item__check {
          flex-basis: 34px;
        }
        .planning-list-item__main {
          flex-basis: calc(100% - 50px);
        }
        .planning-list-item > .planning-button {
          margin-left: 42px;
        }
        .planning-selection-actions {
          align-items: flex-start;
          flex-direction: column;
          gap: 8px;
        }
        .planning-selection-actions > div {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 4px 14px;
          width: 100%;
        }
        .planning-selection-actions .planning-link-button {
          padding: 0;
          text-align: start;
        }
        .planning-actions > button {
          flex: 1 1 auto;
          font-size: var(--text-sm);
          white-space: nowrap;
        }
        .planning-choice {
          font-size: var(--text-sm);
        }
        .planning-actions--sticky {
          margin: 0 -15px -18px;
          padding: 12px 15px;
        }
      }
      @media (max-width: 389px) {
        .planning-week-controls {
          width: 100%;
        }
        .planning-field--week {
          flex: 1 1 auto;
          width: auto;
        }
        .planning-week-controls .planning-icon-button {
          flex: 0 0 38px;
        }
        .planning-list-item > .planning-button {
          margin-left: 42px;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .planning-spinner {
          animation-duration: 1.8s;
        }
      }
    `
  ]
})
export class WeeklyPlanningComponent implements OnDestroy {
  private readonly calendar = inject(CalendarService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(I18nService);
  private readonly navigation = inject(PlanningNavigationService);
  readonly householdService = inject(HouseholdService);
  private readonly taste = inject(TasteProfileService);
  private readonly pantry = inject(PantryService);

  readonly goalOptions = GOAL_OPTIONS;
  readonly maxChatMeals = MAX_CHAT_MEALS;
  readonly tab = signal<'plan' | 'list'>('plan');
  readonly step = signal<1 | 2 | 3>(1);
  readonly setupPart = signal<'meals' | 'people'>('meals');
  readonly proposal = signal<WeeklyPlanProposal | null>(null);
  readonly errorKey = signal<TranslationKey | null>(null);
  readonly isInterrupted = signal(false);
  readonly isGenerating = signal(false);
  readonly isApplying = signal(false);
  readonly isBusy = computed(() => this.isGenerating() || this.isApplying());
  readonly isLoadingMeals = signal(false);
  readonly loadFailed = signal(false);
  readonly meals = signal<CalendarMeal[]>([]);
  readonly members = computed(() => {
    const activeId = this.householdService.activeHouseholdId();
    const household = this.householdService.household();
    return activeId && household?.id === activeId
      ? household.members.filter((member) => member.isActive)
      : [];
  });
  readonly allowedMealTypes = computed(() => plannedMealTypes(this.taste.mealPlan()));
  readonly proposalMealCount = computed(
    () =>
      this.proposal()?.days.reduce(
        (total, day) => total + Object.values(day.meals).filter((meal) => meal.name.trim()).length,
        0
      ) ?? 0
  );
  protected readonly canReplan = canReplanMeal;
  readonly eligibleMeals = computed(() => this.meals().filter(canReplanMeal));
  readonly caducanPronto = computed(() =>
    this.pantry
      .caducidades()
      .filter((item) => item.daysLeft !== null && item.daysLeft <= 7)
      .slice(0, 5)
      .map((item) => item.name)
  );

  weekStart = toISODate(startOfWeek(new Date()));
  planStartDate = this.weekStart;
  planEndDate = toISODate(addDays(startOfWeek(new Date()), 6));
  goalTypes: TasteGoal[] = ['balanced'];
  caloriesTarget: number | null = 2000;
  customInstructions = '';
  mealTypes: MealType[] = [...MEAL_TYPES];
  householdMemberIds: string[] = [];
  guests: AIGuestPreferences[] = [];
  selectedMealIds: string[] = [];
  selectedProposalMealIds: string[] = [];
  proposalChatTargets: ProposalChatTarget[] = [];
  feedback = '';
  isReplanModalOpen = false;
  get planningReturnUrl(): string {
    return `/calendar/planning?tab=list&startDate=${encodeURIComponent(this.weekStart)}`;
  }
  private householdId: string | null = null;
  private initializedHouseholdId: string | null = null;
  private restoredHouseholdId: string | null = null;
  private requestedWeek: string | null = null;
  private tasteDefaultsAppliedHouseholdId: string | null = null;
  private mealLoad?: Subscription;

  private readonly restoreHouseholdState = effect(() => {
    const id = this.householdService.activeHouseholdId();
    const household = this.householdService.household();
    const tasteLoaded = this.taste.isLoaded();
    if (!id || household?.id !== id) return;

    if (this.initializedHouseholdId !== id) {
      this.resetHouseholdWorkflow();
      this.initializedHouseholdId = id;
      this.householdId = id;
      if (this.restoreSession(id)) this.restoredHouseholdId = id;
      if (this.requestedWeek) {
        // La peticion vale una vez: al recargar manda la semana en la que se estaba.
        this.requestedWeek = null;
        this.saveSession();
        clearTabParam(this.router, this.route, 'startDate');
      }
      if (this.householdMemberIds.length === 0) {
        this.householdMemberIds = household.members
          .filter((member) => member.isActive)
          .map((member) => member.id);
      }
      this.loadMeals();
    }

    if (tasteLoaded && this.tasteDefaultsAppliedHouseholdId !== id) {
      this.tasteDefaultsAppliedHouseholdId = id;
      if (
        this.restoredHouseholdId !== id &&
        this.goalTypes.length === 1 &&
        this.goalTypes[0] === 'balanced'
      ) {
        const profile = this.taste.taste();
        this.goalTypes = profile.goals.length ? [...profile.goals] : ['balanced'];
        if (this.goalTypes.includes('custom') && !this.customInstructions.trim()) {
          this.customInstructions = profile.goalNotes;
        }
        this.saveSession();
      }
    }
  });

  constructor() {
    onHouseholdContextChange(() => this.pantry.loadCaducidades());
    this.householdService.ensureHousehold();
    this.taste.ensureLoaded();
    this.pantry.loadCaducidades();
    const restoredTab = this.route.snapshot.queryParamMap.get('tab');
    if (restoredTab === 'list' || restoredTab === 'plan') this.tab.set(restoredTab);
    const requestedStart = parseISODate(this.route.snapshot.queryParamMap.get('startDate'));
    if (requestedStart) {
      this.requestedWeek = toISODate(startOfWeek(requestedStart));
      this.weekStart = this.requestedWeek;
    }
    this.planStartDate = this.weekStart;
    this.planEndDate = toISODate(
      addDays(parseISODate(this.planStartDate) ?? startOfWeek(new Date()), 6)
    );
    this.isInterrupted.set(this.navigation.consumeInterruptedOperation());
    if (this.isInterrupted()) this.errorKey.set('calendar.planning.interrupted');
  }

  ngOnDestroy(): void {
    this.mealLoad?.unsubscribe();
  }

  private resetHouseholdWorkflow(): void {
    this.restoredHouseholdId = null;
    this.tasteDefaultsAppliedHouseholdId = null;
    this.tab.set(this.route.snapshot.queryParamMap.get('tab') === 'list' ? 'list' : 'plan');
    this.step.set(1);
    this.proposal.set(null);
    this.errorKey.set(null);
    this.weekStart = toISODate(
      startOfWeek(parseISODate(this.route.snapshot.queryParamMap.get('startDate')) ?? new Date())
    );
    this.planStartDate = this.weekStart;
    this.planEndDate = toISODate(addDays(parseISODate(this.planStartDate) ?? new Date(), 6));
    this.goalTypes = ['balanced'];
    this.caloriesTarget = 2000;
    this.customInstructions = '';
    this.mealTypes = [...MEAL_TYPES];
    this.householdMemberIds = [];
    this.guests = [];
    this.selectedMealIds = [];
    this.selectedProposalMealIds = [];
    this.proposalChatTargets = [];
    this.feedback = '';
    this.isReplanModalOpen = false;
    this.meals.set([]);
  }

  get weekEnd(): string {
    const start = parseISODate(this.weekStart) ?? startOfWeek(new Date());
    return toISODate(addDays(start, 6));
  }

  get selectedPlanningMeals(): MealType[] {
    const allowed = this.allowedMealTypes();
    const chosen = this.mealTypes.filter((meal) => allowed.includes(meal));
    return chosen;
  }

  weekLabel(): string {
    const start = parseISODate(this.weekStart) ?? startOfWeek(new Date());
    const end = addDays(start, 6);
    const formatter = new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'short' });
    return `${formatter.format(start)} – ${formatter.format(end)}`;
  }

  planRangeLabel(): string {
    const start = parseISODate(this.planStartDate);
    const end = parseISODate(this.planEndDate);
    if (!start || !end) return '';
    const formatter = new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'short' });
    return `${formatter.format(start)} – ${formatter.format(end)}`;
  }

  isValidPlanningRange(): boolean {
    const start = parseISODate(this.planStartDate);
    const end = parseISODate(this.planEndDate);
    if (!start || !end || end < start) return false;
    const startUtc = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
    const endUtc = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
    const days = Math.floor((endUtc - startUtc) / 86_400_000) + 1;
    return days <= 31;
  }

  onPlanningRangeChanged(): void {
    if (this.isValidPlanningRange()) this.saveSession();
  }

  formatDate(iso: string): string {
    const date = parseISODate(iso);
    return date
      ? new Intl.DateTimeFormat(dateLocale(), {
          weekday: 'long',
          day: 'numeric',
          month: 'long'
        }).format(date)
      : iso;
  }

  mealLabel(type: string): string {
    return type in MEAL_LABEL_KEYS ? this.i18n.t(MEAL_LABEL_KEYS[type as MealType]) : type;
  }

  canGenerate(): boolean {
    return (
      !this.isBusy() &&
      this.isValidPlanningRange() &&
      this.selectedPlanningMeals.length > 0 &&
      this.goalTypes.length > 0 &&
      (!this.goalTypes.includes('custom') || Boolean(this.customInstructions.trim()))
    );
  }

  canApply(): boolean {
    const proposal = this.proposal();
    return !this.isBusy() && Boolean(proposal) && this.proposalMealCount() > 0;
  }

  selectTab(tab: 'plan' | 'list'): void {
    if (this.isBusy()) return;
    this.tab.set(tab);
    this.saveSession();
    if (tab === 'list') this.loadMeals();
  }

  setStep(step: 1 | 2 | 3): void {
    if (this.isBusy()) return;
    this.step.set(step);
    this.errorKey.set(null);
    this.saveSession();
  }

  stepBackToSetup(): void {
    this.setupPart.set('meals');
    this.setStep(1);
  }

  toggleGoal(goal: TasteGoal): void {
    this.goalTypes = toggleTasteGoal(this.goalTypes, goal);
    this.saveSession();
  }

  toggleMealType(meal: MealType, checked: boolean): void {
    const selected = new Set(this.mealTypes);
    if (checked) selected.add(meal);
    else selected.delete(meal);
    this.mealTypes = [...selected];
    this.saveSession();
  }

  updateMembers(ids: string[]): void {
    this.householdMemberIds = [...ids];
    this.saveSession();
  }

  updateGuests(guests: AIGuestPreferences[]): void {
    this.guests = guests.map((guest) => ({
      ...guest,
      allergies: [...guest.allergies],
      intolerances: [...guest.intolerances],
      diets: [...guest.diets],
      likes: [...guest.likes],
      dislikes: [...guest.dislikes]
    }));
    this.saveSession();
  }

  onWeekStartChanged(): void {
    const date = parseISODate(this.weekStart);
    if (!date) {
      this.weekStart = toISODate(startOfWeek(new Date()));
      return;
    }
    this.weekStart = toISODate(startOfWeek(date));
    this.saveSession();
    this.loadMeals();
  }

  shiftListWeek(amount: number): void {
    const date = parseISODate(this.weekStart) ?? startOfWeek(new Date());
    this.weekStart = toISODate(addDays(date, amount * 7));
    this.onWeekStartChanged();
  }

  async discardWorkflow(): Promise<void> {
    if (this.isBusy()) return;
    const accepted = await this.confirm.confirm({
      title: this.i18n.t('calendar.planning.discard_title'),
      message: this.i18n.t('calendar.planning.discard_message'),
      confirmText: this.i18n.t('calendar.planning.discard'),
      variant: 'danger'
    });
    if (!accepted) return;
    clearWeeklyPlanningState(this.householdId ?? undefined);
    this.proposal.set(null);
    this.step.set(1);
    this.errorKey.set(null);
    this.router.navigate(['/calendar']);
  }

  generateWeeklyPlan(): void {
    if (!this.canGenerate() || !this.householdId) return;
    this.errorKey.set(null);
    this.isGenerating.set(true);
    this.saveSession();
    this.navigation.begin('/calendar/planning');
    const request = this.generationParams();
    this.calendar.generateWeeklyPlanPreview(request).subscribe({
      next: (raw) => {
        this.isGenerating.set(false);
        this.navigation.finish();
        const result = this.readProposal(raw);
        if (!result) {
          this.errorKey.set('calendar.planning.no_proposal');
          return;
        }
        this.proposal.set(result);
        this.selectedProposalMealIds = [];
        this.step.set(2);
        this.saveSession();
      },
      error: (error: unknown) => {
        this.isGenerating.set(false);
        this.navigation.finish();
        this.errorKey.set(this.errorMessageKey(error, 'generate'));
      }
    });
  }

  applyDraft(): void {
    if (!this.canApply() || !this.householdId) return;
    this.errorKey.set(null);
    this.isApplying.set(true);
    this.navigation.begin('/calendar/planning');
    this.calendar
      .applyWeeklyPlanDraft({ ...this.generationParams(), plan: this.proposal() })
      .subscribe({
        next: (saved) => {
          this.isApplying.set(false);
          this.navigation.finish();
          if (!saved) {
            this.errorKey.set('calendar.planning.save_failed');
            return;
          }
          if (!saved.created) {
            this.errorKey.set('calendar.planning.nothing_saved');
            return;
          }
          clearWeeklyPlanningState(this.householdId ?? undefined);
          this.proposal.set(null);
          this.step.set(1);
          const added = this.i18n.t('calendar.planning.saved_count', { count: saved.created });
          const kept = saved.skipped
            ? this.i18n.t(
                saved.skipped === 1
                  ? 'calendar.hueco_ocupado_uno'
                  : 'calendar.huecos_ocupados_varios',
                { n: saved.skipped }
              )
            : '';
          this.toast.success(
            this.i18n.t('calendar.plan_guardado'),
            [added, kept].filter(Boolean).join(' ')
          );
          this.tab.set('list');
          this.loadMeals();
        },
        error: (error: unknown) => {
          this.isApplying.set(false);
          this.navigation.finish();
          this.errorKey.set(this.errorMessageKey(error, 'save'));
        }
      });
  }

  draftMeals(day: WeeklyPlanProposalDay): Array<[MealType, WeeklyPlanProposalMeal]> {
    return Object.entries(day.meals)
      .filter(([, meal]) => Boolean(meal.name.trim()))
      .map(([type, meal]) => [type as MealType, meal]);
  }

  trackDay(_index: number, day: WeeklyPlanProposalDay): string {
    return day.date;
  }

  trackDraftMeal(_index: number, meal: [MealType, WeeklyPlanProposalMeal]): string {
    return meal[0];
  }

  proposalMealId(date: string, type: MealType): string {
    return `${date}:${type}`;
  }

  toggleProposalMealSelection(date: string, type: MealType, selected: boolean): void {
    const id = this.proposalMealId(date, type);
    const current = new Set(this.selectedProposalMealIds);
    if (selected) current.add(id);
    else current.delete(id);
    this.selectedProposalMealIds = [...current];
    this.saveSession();
  }

  selectAllProposalMeals(): void {
    this.selectedProposalMealIds = this.proposalEntries().map(({ id }) => id);
    this.saveSession();
  }

  clearProposalSelection(): void {
    this.selectedProposalMealIds = [];
    this.saveSession();
  }

  async removeSelectedProposalMeals(): Promise<void> {
    if (!this.selectedProposalMealIds.length) return;
    const accepted = await this.confirm.confirm({
      title: this.i18n.t('calendar.planning.proposal.remove_title'),
      message: this.i18n.t('calendar.planning.proposal.remove_message'),
      confirmText: this.i18n.t('calendar.planning.proposal.remove_selected'),
      variant: 'danger'
    });
    if (!accepted) return;
    const selected = new Set(this.selectedProposalMealIds);
    const proposal = this.proposal();
    if (!proposal) return;
    const days = proposal.days.map((day) => {
      const removed = Object.keys(day.meals).filter((type) =>
        selected.has(this.proposalMealId(day.date, type as MealType))
      );
      if (!removed.length) return day;
      const meals = { ...day.meals };
      for (const type of removed) meals[type] = emptyProposalMeal();
      return this.withCalories({ ...day, meals });
    });
    this.proposal.set({ days, shoppingList: proposalShoppingList(days) });
    this.selectedProposalMealIds = [];
    this.saveSession();
  }

  canMoveProposal(date: string, direction: -1 | 1): boolean {
    const days = this.proposal()?.days ?? [];
    const index = days.findIndex((day) => day.date === date);
    return index >= 0 && index + direction >= 0 && index + direction < days.length;
  }

  moveProposalMeal(date: string, type: MealType, direction: -1 | 1): void {
    const proposal = this.proposal();
    if (!proposal) return;
    const sourceIndex = proposal.days.findIndex((day) => day.date === date);
    const targetIndex = sourceIndex + direction;
    if (sourceIndex < 0 || targetIndex < 0 || targetIndex >= proposal.days.length) return;
    const days = proposal.days.map((day) => ({ ...day, meals: { ...day.meals } }));
    const source = days[sourceIndex]?.meals[type];
    const target = days[targetIndex]?.meals[type];
    if (!source || !days[sourceIndex] || !days[targetIndex]) return;
    days[sourceIndex]!.meals[type] = target ?? emptyProposalMeal();
    days[targetIndex]!.meals[type] = source;
    days[sourceIndex] = this.withCalories(days[sourceIndex]!);
    days[targetIndex] = this.withCalories(days[targetIndex]!);
    this.proposal.set({ ...proposal, days });
    this.selectedProposalMealIds = [];
    this.saveSession();
  }

  updateProposalMeal(date: string, type: MealType, meal: WeeklyPlanProposalMeal): void {
    const proposal = this.proposal();
    if (!proposal) return;
    const days = proposal.days.map((day) => {
      if (day.date !== date) return day;
      const updated = { ...day, meals: { ...day.meals, [type]: meal } };
      return { ...updated, totalCalories: knownDayCalories(updated) || day.totalCalories };
    });
    this.proposal.set({ days, shoppingList: proposalShoppingList(days) });
    this.saveSession();
  }

  openProposalChat(ids: string[]): void {
    const selected = new Set(ids);
    this.proposalChatTargets = this.proposalEntries()
      .filter(({ id }) => selected.has(id))
      .map(({ date, type, meal }) => ({ date, type, meal }));
  }

  applyProposalChat(results: ProposalChatResult[]): void {
    for (const { date, type, recipe } of results) {
      this.updateProposalMeal(date, type, proposalMealFromRecipe(recipe));
    }
    this.proposalChatTargets = [];
  }

  private withCalories(day: WeeklyPlanProposalDay): WeeklyPlanProposalDay {
    return { ...day, totalCalories: knownDayCalories(day) };
  }

  private proposalEntries(): Array<ProposalChatTarget & { id: string }> {
    return (this.proposal()?.days ?? []).flatMap((day) =>
      Object.entries(day.meals)
        .filter(([, meal]) => Boolean(meal.name.trim()))
        .map(([type, meal]) => ({
          id: this.proposalMealId(day.date, type as MealType),
          date: day.date,
          type: type as MealType,
          meal
        }))
    );
  }

  trackMeal(_index: number, meal: CalendarMeal): string {
    return meal.id;
  }

  toggleMealSelection(id: string, checked: boolean): void {
    const meal = this.meals().find((item) => item.id === id);
    if (!meal || !canReplanMeal(meal)) return;
    const selected = new Set(this.selectedMealIds);
    if (checked) selected.add(id);
    else selected.delete(id);
    this.selectedMealIds = [...selected];
    this.saveSession();
  }

  selectAllMeals(): void {
    this.selectedMealIds = this.eligibleMeals().map((meal) => meal.id);
    this.saveSession();
  }

  clearSelection(): void {
    this.selectedMealIds = [];
    this.saveSession();
  }

  openMeal(meal: CalendarMeal): void {
    void this.router.navigate(['/calendar/planning/meals', meal.id]);
  }

  replanSelected(): void {
    const ids = this.selectedMealIds.slice(0, 28);
    if (!ids.length) return;
    this.selectedMealIds = ids;
    this.saveSession();
    this.isReplanModalOpen = true;
  }

  onReplanFeedbackChange(feedback: string): void {
    this.feedback = feedback;
    this.saveSession();
  }

  closeReplanModal(): void {
    this.isReplanModalOpen = false;
  }

  onReplanApplied(): void {
    this.isReplanModalOpen = false;
    this.selectedMealIds = [];
    this.feedback = '';
    this.saveSession();
    this.loadMeals();
  }

  private generationParams(): WeeklyPlanGenerationParams {
    const goals: WeeklyPlanGenerationParams['goals'] = { types: [...this.goalTypes] };
    const calories = Number(this.caloriesTarget);
    if (Number.isFinite(calories) && calories > 0) goals.caloriesTarget = calories;
    if (this.goalTypes.includes('custom') && this.customInstructions.trim()) {
      goals.customInstructions = this.customInstructions.trim();
    }
    return {
      startDate: this.planStartDate,
      endDate: this.planEndDate,
      goals,
      mealTypes: this.selectedPlanningMeals,
      householdMemberIds: [...this.householdMemberIds],
      guests: this.guests.map((guest) => ({ ...guest }))
    };
  }

  private errorMessageKey(error: unknown, operation: 'generate' | 'save'): TranslationKey {
    switch (readCalendarErrorCode(error)) {
      case 'PARTICIPANT_RESTRICTION_CONFLICT':
        return 'calendar.plan_restriction_conflict';
      case 'PARTICIPANT_RESTRICTIONS_UNVERIFIABLE':
        return 'calendar.plan_restrictions_unverifiable';
      case 'MEAL_PLAN_ALL_BLOCKED':
        return 'calendar.bloqueo_a_medio';
      default:
        return operation === 'save'
          ? 'calendar.planning.save_failed'
          : 'calendar.planning.generate_failed';
    }
  }

  private readProposal(value: unknown): WeeklyPlanProposal | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (!Array.isArray(record['days']) || !Array.isArray(record['shoppingList'])) return null;
    const days: WeeklyPlanProposalDay[] = [];
    for (const rawDay of record['days']) {
      if (!rawDay || typeof rawDay !== 'object' || Array.isArray(rawDay)) return null;
      const day = rawDay as Record<string, unknown>;
      if (
        typeof day['date'] !== 'string' ||
        !day['meals'] ||
        typeof day['meals'] !== 'object' ||
        Array.isArray(day['meals'])
      ) {
        return null;
      }
      if (day['date'] < this.planStartDate || day['date'] > this.planEndDate) continue;
      const meals: Record<string, WeeklyPlanProposalMeal> = {};
      for (const [type, rawMeal] of Object.entries(day['meals'])) {
        if (!rawMeal || typeof rawMeal !== 'object' || Array.isArray(rawMeal)) return null;
        const meal = rawMeal as Record<string, unknown>;
        if (
          typeof meal['name'] !== 'string' ||
          !Array.isArray(meal['ingredients']) ||
          typeof meal['time'] !== 'number'
        ) {
          return null;
        }
        meals[type] = {
          name: meal['name'],
          ingredients: meal['ingredients'].filter(
            (item): item is string => typeof item === 'string'
          ),
          time: meal['time'],
          ...(isCompleteRecipeSnapshot(meal['recipe']) ? { recipe: meal['recipe'] } : {})
        };
      }
      days.push({
        date: day['date'],
        meals,
        totalCalories: typeof day['totalCalories'] === 'number' ? day['totalCalories'] : 0
      });
    }
    if (!days.length) return null;
    return {
      days,
      shoppingList: record['shoppingList'].filter(
        (item): item is string => typeof item === 'string'
      )
    };
  }

  private restoreSession(householdId: string): boolean {
    const state = readWeeklyPlanningState(householdId);
    if (!state) return false;
    const requestedTab = this.route.snapshot.queryParamMap.get('tab');
    this.tab.set(requestedTab === 'list' || requestedTab === 'plan' ? requestedTab : state.tab);
    this.step.set(state.step);
    this.weekStart = state.weekStart;
    this.planStartDate = state.planStartDate ?? state.weekStart;
    this.planEndDate =
      state.planEndDate ?? toISODate(addDays(parseISODate(this.planStartDate) ?? new Date(), 6));
    this.goalTypes = state.goalTypes as TasteGoal[];
    this.caloriesTarget = state.caloriesTarget;
    this.customInstructions = state.customInstructions;
    this.mealTypes = state.mealTypes as MealType[];
    this.householdMemberIds = [...state.householdMemberIds];
    this.guests = state.guests;
    this.proposal.set(state.proposal);
    this.selectedMealIds = [...state.selectedMealIds];
    this.selectedProposalMealIds = [...(state.selectedProposalMealIds ?? [])];
    this.feedback = state.feedback;
    if (this.requestedWeek) {
      this.weekStart = this.requestedWeek;
      // Una propuesta sin guardar conserva sus fechas: cambiarlas la dejaria fuera de rango.
      if (!state.proposal) {
        this.planStartDate = this.requestedWeek;
        this.planEndDate = toISODate(addDays(parseISODate(this.planStartDate) ?? new Date(), 6));
      }
    }
    return true;
  }

  saveSession(): void {
    if (!this.householdId) return;
    const state: WeeklyPlanningSession = {
      version: 1,
      householdId: this.householdId,
      tab: this.tab(),
      step: this.step(),
      weekStart: this.weekStart,
      planStartDate: this.planStartDate,
      planEndDate: this.planEndDate,
      goalTypes: [...this.goalTypes],
      caloriesTarget: this.caloriesTarget,
      customInstructions: this.customInstructions,
      mealTypes: [...this.mealTypes],
      householdMemberIds: [...this.householdMemberIds],
      guests: this.guests.map((guest) => ({ ...guest })),
      proposal: this.proposal(),
      selectedMealIds: [...this.selectedMealIds],
      selectedProposalMealIds: [...this.selectedProposalMealIds],
      feedback: this.feedback
    };
    saveWeeklyPlanningState(state);
  }

  private loadMeals(): void {
    if (!this.householdId) return;
    this.mealLoad?.unsubscribe();
    this.isLoadingMeals.set(true);
    this.loadFailed.set(false);
    this.mealLoad = this.calendar.getMealsForRange(this.weekStart, this.weekEnd).subscribe({
      next: (meals) => {
        this.meals.set(meals);
        const valid = new Set(meals.filter(canReplanMeal).map((meal) => meal.id));
        this.selectedMealIds = this.selectedMealIds.filter((id) => valid.has(id));
        this.isLoadingMeals.set(false);
        this.saveSession();
      },
      error: () => {
        this.loadFailed.set(true);
        this.isLoadingMeals.set(false);
      }
    });
  }
}
