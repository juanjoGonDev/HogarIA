import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import type { TranslationKey } from '../../../core/i18n';
import { TranslatePipe } from '../../../core/pipes/translate.pipe';
import { AuthService } from '../../../core/services/auth.service';
import { HouseholdService } from '../../../core/services/household.service';
import { I18nService } from '../../../core/services/i18n.service';
import { ButtonComponent } from '../../../shared/components/ui/button/button.component';
import { formatShortDay } from '../../../core/time';
import type { DemoPlanning, DemoProfile } from '../../../shared/models/demo-profile.model';
import {
  COOKING_LEVEL_LABEL_KEYS,
  HOME_MODULE_OPTIONS,
  type CookingLevel
} from '../../../shared/models/home-profile';
import { tasteLabelKey } from '../../../core/i18n/labels';

const GOAL_LABEL_KEYS: Record<string, TranslationKey> = {
  balanced: 'taste.goal.balanced',
  custom: 'taste.goal.custom',
  maintenance: 'taste.goal.maintenance',
  'muscle-gain': 'taste.goal.muscle-gain',
  variety: 'taste.goal.variety',
  'weight-gain': 'taste.goal.weight-gain',
  'weight-loss': 'taste.goal.weight-loss'
};

const ROLE_LABEL_KEYS: Record<string, TranslationKey> = {
  admin: 'household.rol_admin',
  member: 'household.rol_miembro',
  child: 'household.rol_nino'
};

@Component({
  selector: 'app-demo-profiles',
  standalone: true,
  imports: [CommonModule, RouterLink, TranslatePipe, ButtonComponent],
  template: `
    <main class="demo-profiles" aria-labelledby="demo-title">
      <header class="demo-profiles__header">
        <p class="demo-profiles__eyebrow">{{ 'auth.demo_eyebrow' | t }}</p>
        <h2 id="demo-title">{{ 'auth.demo_title' | t }}</h2>
        <p class="demo-profiles__intro">{{ 'auth.demo_description' | t }}</p>
      </header>

      <p *ngIf="isLoading()" class="demo-profiles__status" role="status" aria-live="polite">
        {{ 'auth.demo_loading' | t }}
      </p>

      <section *ngIf="error() === 'unavailable'" class="demo-profiles__notice" role="alert">
        <p>{{ 'auth.demo_unavailable' | t }}</p>
        <a routerLink="/auth/login" class="demo-profiles__link">{{ 'auth.volver_al_login' | t }}</a>
      </section>

      <section *ngIf="error() === 'load'" class="demo-profiles__notice" role="alert">
        <p>{{ 'auth.demo_load_error' | t }}</p>
        <app-button variant="outline" type="button" (onClick)="loadProfiles()">
          {{ 'auth.demo_retry' | t }}
        </app-button>
      </section>

      <p *ngIf="error() === 'login'" class="demo-profiles__notice" role="alert">
        {{ 'auth.demo_login_error' | t }}
      </p>

      <section *ngIf="error() === 'switch'" class="demo-profiles__notice" role="alert">
        <p>{{ 'auth.demo_switch_error' | t }}</p>
        <app-button
          variant="outline"
          type="button"
          [loading]="isSwitching()"
          (onClick)="retryContextRefresh()"
        >
          {{ 'auth.demo_retry' | t }}
        </app-button>
      </section>

      <p
        *ngIf="!isLoading() && canShowProfileList() && profiles().length === 0"
        class="demo-profiles__status"
      >
        {{ 'auth.demo_empty' | t }}
      </p>

      <div
        *ngIf="!isLoading() && canShowProfileList() && profiles().length > 0"
        class="demo-profiles__table-wrap"
      >
        <table class="demo-profiles__table">
          <caption class="visually-hidden">
            {{
              'auth.demo_table_caption' | t
            }}
          </caption>
          <thead>
            <tr>
              <th scope="col">{{ 'auth.demo_table_profile' | t }}</th>
              <th scope="col">{{ 'auth.demo_table_home' | t }}</th>
              <th scope="col">{{ 'auth.demo_table_features' | t }}</th>
              <th scope="col">
                <span class="visually-hidden">{{ 'auth.demo_table_actions' | t }}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr *ngFor="let profile of profiles(); trackBy: trackProfile">
              <td data-label="profile">
                <span class="demo-profiles__mobile-label">{{ 'auth.demo_table_profile' | t }}</span>
                <strong class="demo-profiles__name">{{ profile.name }}</strong>
                <span *ngIf="isCurrentProfile(profile)" class="demo-profiles__current">
                  {{ 'auth.demo_current' | t }}
                </span>
              </td>
              <td data-label="home">
                <span class="demo-profiles__mobile-label">{{ 'auth.demo_table_home' | t }}</span>
                <ng-container *ngIf="profile.householdName; else individualProfile">
                  <strong>{{ profile.householdName }}</strong>
                  <span class="demo-profiles__meta">
                    {{ householdSizeLabel(profile.householdSize) }}
                  </span>
                  <span *ngIf="profile.role" class="demo-profiles__meta">
                    {{ roleLabel(profile.role) }}
                  </span>
                </ng-container>
                <ng-template #individualProfile>
                  <span>{{ 'auth.demo_individual' | t }}</span>
                </ng-template>
              </td>
              <td data-label="features">
                <span class="demo-profiles__mobile-label">{{
                  'auth.demo_table_features' | t
                }}</span>
                <dl class="demo-profiles__features">
                  <div>
                    <dt>{{ 'auth.demo_level' | t }}</dt>
                    <dd>{{ cookingLabel(profile.cookingLevel) }}</dd>
                  </div>
                  <div *ngIf="profile.modules.length">
                    <dt>{{ 'auth.demo_modules' | t }}</dt>
                    <dd>{{ moduleLabels(profile.modules) }}</dd>
                  </div>
                  <div>
                    <dt>{{ 'auth.demo_planning' | t }}</dt>
                    <dd>{{ planningLabel(profile.planning) }}</dd>
                  </div>
                  <div *ngIf="profile.goals.length">
                    <dt>{{ 'auth.demo_goals' | t }}</dt>
                    <dd>{{ goalLabels(profile.goals) }}</dd>
                  </div>
                  <div *ngIf="profile.allergies.length">
                    <dt>{{ 'auth.demo_allergies' | t }}</dt>
                    <dd>{{ tasteLabels(profile.allergies) }}</dd>
                  </div>
                  <div *ngIf="profile.likes.length">
                    <dt>{{ 'auth.demo_likes' | t }}</dt>
                    <dd>{{ tasteLabels(profile.likes) }}</dd>
                  </div>
                  <div *ngIf="profile.dislikes.length">
                    <dt>{{ 'auth.demo_dislikes' | t }}</dt>
                    <dd>{{ tasteLabels(profile.dislikes) }}</dd>
                  </div>
                  <div *ngIf="profile.notes">
                    <dt>{{ 'auth.demo_notes' | t }}</dt>
                    <dd>{{ profile.notes }}</dd>
                  </div>
                </dl>
              </td>
              <td class="demo-profiles__action-cell">
                <app-button
                  [attr.data-profile-id]="profile.id"
                  [variant]="isCurrentProfile(profile) ? 'secondary' : 'primary'"
                  type="button"
                  [disabled]="isCurrentProfile(profile) || isSwitching()"
                  [loading]="isSwitchingTo() === profile.id"
                  [ariaLabel]="selectLabel(profile)"
                  (onClick)="selectProfile(profile)"
                >
                  {{
                    isCurrentProfile(profile) ? ('auth.demo_current' | t) : ('auth.demo_login' | t)
                  }}
                </app-button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <footer class="demo-profiles__footer">
        <a routerLink="/auth/login" class="demo-profiles__link">{{ 'auth.volver_al_login' | t }}</a>
      </footer>
    </main>
  `,
  styles: [
    `
      :host {
        display: block;
        min-width: 0;
      }
      .demo-profiles {
        min-width: 0;
      }
      .demo-profiles__header {
        margin-bottom: var(--space-6);
      }
      .demo-profiles__eyebrow {
        margin-bottom: var(--space-2);
        color: var(--primary-dark);
        font-size: var(--text-xs);
        font-weight: var(--font-semibold);
        letter-spacing: 0.08em;
        text-transform: uppercase;
      }
      h2 {
        margin: 0 0 var(--space-2);
        color: var(--text-primary);
        font-family: var(--font-display);
        font-size: var(--text-2xl);
        line-height: var(--leading-tight);
      }
      .demo-profiles__intro,
      .demo-profiles__status,
      .demo-profiles__notice {
        margin: 0;
        color: var(--text-secondary);
        line-height: var(--leading-normal);
      }
      .demo-profiles__notice {
        display: grid;
        gap: var(--space-3);
        padding: var(--space-4);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-lg);
        background: var(--bg-primary);
      }
      .demo-profiles__table-wrap {
        width: 100%;
        min-width: 0;
      }
      .demo-profiles__table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
      }
      .demo-profiles__table th,
      .demo-profiles__table td {
        padding: var(--space-4) var(--space-3);
        border-bottom: 1px solid var(--border-default);
        text-align: left;
        vertical-align: top;
        overflow-wrap: anywhere;
      }
      .demo-profiles__table th {
        color: var(--text-secondary);
        font-size: var(--text-xs);
        font-weight: var(--font-semibold);
      }
      .demo-profiles__table th:first-child {
        width: 17%;
      }
      .demo-profiles__table th:nth-child(2) {
        width: 18%;
      }
      .demo-profiles__table th:last-child {
        width: 180px;
      }
      .demo-profiles__name,
      .demo-profiles__meta {
        display: block;
      }
      .demo-profiles__name {
        color: var(--text-primary);
      }
      .demo-profiles__meta {
        margin-top: var(--space-1);
        color: var(--text-secondary);
        font-size: var(--text-sm);
      }
      .demo-profiles__current {
        display: inline-flex;
        margin-top: var(--space-2);
        padding: var(--space-1) var(--space-2);
        border-radius: var(--radius-full);
        background: var(--secondary-subtle);
        color: var(--text-primary);
        font-size: var(--text-xs);
        font-weight: var(--font-medium);
      }
      .demo-profiles__features {
        display: grid;
        gap: var(--space-2);
        margin: 0;
      }
      .demo-profiles__features > div {
        display: grid;
        grid-template-columns: minmax(76px, 110px) minmax(0, 1fr);
        gap: var(--space-2);
      }
      .demo-profiles__features dt {
        color: var(--text-secondary);
        font-size: var(--text-xs);
      }
      .demo-profiles__features dd {
        min-width: 0;
        margin: 0;
        color: var(--text-primary);
        font-size: var(--text-sm);
      }
      .demo-profiles__action-cell {
        vertical-align: middle !important;
      }
      .demo-profiles__mobile-label {
        display: none;
      }
      .demo-profiles__footer {
        margin-top: var(--space-5);
        text-align: center;
      }
      .demo-profiles__link {
        color: var(--primary-dark);
        font-weight: var(--font-medium);
        text-decoration: underline;
        text-underline-offset: 2px;
      }
      .visually-hidden {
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

      @media (max-width: 720px) {
        .demo-profiles__table,
        .demo-profiles__table tbody,
        .demo-profiles__table tr,
        .demo-profiles__table td {
          display: block;
          width: 100%;
        }
        .demo-profiles__table thead {
          position: absolute;
          width: 1px;
          height: 1px;
          margin: -1px;
          overflow: hidden;
          clip: rect(0, 0, 0, 0);
          white-space: nowrap;
        }
        .demo-profiles__table tr {
          display: grid;
          gap: var(--space-3);
          margin-bottom: var(--space-4);
          padding: var(--space-4);
          border: 1px solid var(--border-default);
          border-radius: var(--radius-lg);
          background: var(--bg-primary);
        }
        .demo-profiles__table td {
          padding: 0;
          border: 0;
        }
        .demo-profiles__mobile-label {
          display: block;
          margin-bottom: var(--space-1);
          color: var(--text-secondary);
          font-size: var(--text-xs);
          font-weight: var(--font-semibold);
        }
        .demo-profiles__features > div {
          grid-template-columns: minmax(80px, 32%) minmax(0, 1fr);
        }
        .demo-profiles__action-cell app-button {
          display: block;
        }
        .demo-profiles__action-cell app-button ::ng-deep button {
          width: 100%;
        }
      }

      @media (max-width: 360px) {
        .demo-profiles__features > div {
          grid-template-columns: 1fr;
          gap: var(--space-1);
        }
      }
    `
  ]
})
export class DemoProfilesComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly household = inject(HouseholdService);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18nService);

  readonly profiles = signal<DemoProfile[]>([]);
  readonly isLoading = signal(true);
  readonly isSwitchingTo = signal<string | null>(null);
  readonly error = signal<'unavailable' | 'load' | 'login' | 'switch' | null>(null);
  readonly isSwitching = () => this.isSwitchingTo() !== null;

  ngOnInit(): void {
    this.loadProfiles();
  }

  loadProfiles(): void {
    if (this.isSwitching()) return;
    this.error.set(null);
    this.isLoading.set(true);
    this.auth
      .listDemoProfiles()
      .pipe(
        catchError((error: { status?: number }) => {
          this.error.set(error?.status === 404 ? 'unavailable' : 'load');
          return of(null);
        })
      )
      .subscribe((profiles) => {
        if (profiles) this.profiles.set(profiles);
        this.isLoading.set(false);
      });
  }

  selectProfile(profile: DemoProfile): void {
    if (this.isSwitching() || this.isCurrentProfile(profile)) return;
    this.error.set(null);
    this.isSwitchingTo.set(profile.id);

    this.auth.loginDemoProfile(profile.id).subscribe({
      next: () => {
        this.household.refreshCurrentUserContext().subscribe({
          next: (loaded) => {
            if (loaded) void this.router.navigate(['/dashboard']);
            else this.error.set('switch');
            this.isSwitchingTo.set(null);
          },
          error: () => {
            this.error.set('switch');
            this.isSwitchingTo.set(null);
          }
        });
      },
      error: () => {
        this.error.set('login');
        this.isSwitchingTo.set(null);
      }
    });
  }

  retryContextRefresh(): void {
    const userId = this.auth.currentUser()?.id;
    if (this.isSwitching() || !userId) return;
    this.error.set(null);
    this.isSwitchingTo.set(userId);
    this.household.refreshCurrentUserContext().subscribe({
      next: (loaded) => {
        if (loaded) void this.router.navigate(['/dashboard']);
        else this.error.set('switch');
        this.isSwitchingTo.set(null);
      },
      error: () => {
        this.error.set('switch');
        this.isSwitchingTo.set(null);
      }
    });
  }

  isCurrentProfile(profile: DemoProfile): boolean {
    return this.auth.currentUser()?.id === profile.id;
  }

  trackProfile(_: number, profile: DemoProfile): string {
    return profile.id;
  }

  canShowProfileList(): boolean {
    return this.error() !== 'unavailable' && this.error() !== 'load';
  }

  selectLabel(profile: DemoProfile): string {
    return this.i18n.t(
      this.isCurrentProfile(profile) ? 'auth.demo_current_aria' : 'auth.demo_login_aria',
      { name: profile.name }
    );
  }

  cookingLabel(level: string): string {
    return this.i18n.t(COOKING_LEVEL_LABEL_KEYS[level as CookingLevel] ?? 'auth.beginner');
  }

  moduleLabels(modules: string[]): string {
    return modules
      .map((module) => HOME_MODULE_OPTIONS.find((option) => option.value === module)?.labelKey)
      .filter((key): key is TranslationKey => key !== undefined)
      .map((key) => this.i18n.t(key))
      .join(', ');
  }

  planningLabel(planning: DemoPlanning): string {
    if (!planning.active) return this.i18n.t('auth.demo_planning_none');
    if (!planning.from || !planning.to || planning.days < 1) {
      return this.i18n.t('auth.demo_planning_active_empty');
    }
    const range =
      planning.from === planning.to
        ? formatShortDay(planning.from)
        : `${formatShortDay(planning.from)} – ${formatShortDay(planning.to)}`;
    const days = this.i18n.t(
      planning.days === 1 ? 'auth.demo_planning_days_one' : 'auth.demo_planning_days',
      { count: planning.days }
    );
    return this.i18n.t('auth.demo_planning_active', { range, days });
  }

  goalLabels(goals: string[]): string {
    return goals
      .map((goal) => this.i18n.t(GOAL_LABEL_KEYS[goal] ?? 'taste.goal.custom'))
      .join(', ');
  }

  tasteLabels(values: string[]): string {
    return values
      .map((value) => {
        const key = tasteLabelKey(value);
        return key ? this.i18n.t(key) : value;
      })
      .join(', ');
  }

  roleLabel(role: string): string {
    return this.i18n.t(ROLE_LABEL_KEYS[role] ?? 'household.rol_miembro');
  }

  householdSizeLabel(count: number): string {
    return count === 1
      ? this.i18n.t('auth.demo_household_one')
      : this.i18n.t('auth.demo_household_size', { count });
  }
}
