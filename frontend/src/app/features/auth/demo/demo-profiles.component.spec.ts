import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';
import { HouseholdService } from '../../../core/services/household.service';
import { I18nService } from '../../../core/services/i18n.service';
import type { DemoProfile } from '../../../shared/models/demo-profile.model';
import type { AuthResponse, User } from '../../../shared/models/user.model';
import { DemoProfilesComponent } from './demo-profiles.component';

const PROFILES: DemoProfile[] = [
  {
    id: 'ai-family-admin',
    name: 'Perfil familia',
    householdName: 'Casa Demo',
    householdSize: 4,
    role: 'admin',
    cookingLevel: 'beginner',
    modules: ['meals', 'shopping'],
    planning: { active: true, from: '2026-12-10', to: '2026-12-23', days: 14 },
    goals: ['balanced'],
    allergies: ['Cacahuete'],
    likes: ['Arroz'],
    dislikes: [],
    notes: 'Cocina sencilla'
  },
  {
    id: 'ai-solo-member',
    name: 'Perfil solo',
    householdName: null,
    householdSize: 1,
    role: null,
    cookingLevel: 'none',
    modules: ['pantry'],
    planning: { active: false, from: null, to: null, days: 0 },
    goals: [],
    allergies: [],
    likes: [],
    dislikes: [],
    notes: ''
  }
];

describe('DemoProfilesComponent', () => {
  let fixture: ComponentFixture<DemoProfilesComponent>;
  let component: DemoProfilesComponent;
  let auth: jasmine.SpyObj<AuthService>;
  let household: jasmine.SpyObj<HouseholdService>;
  let router: Router;
  let translate: jasmine.Spy;
  let currentUser: ReturnType<typeof signal<User | null>>;

  beforeEach(async () => {
    auth = jasmine.createSpyObj<AuthService>('AuthService', [
      'listDemoProfiles',
      'loginDemoProfile'
    ]);
    currentUser = signal<User | null>(null);
    Object.defineProperty(auth, 'currentUser', { value: currentUser });
    auth.listDemoProfiles.and.returnValue(of(PROFILES));
    auth.loginDemoProfile.and.returnValue(of({} as AuthResponse));
    household = jasmine.createSpyObj<HouseholdService>('HouseholdService', [
      'refreshCurrentUserContext'
    ]);
    household.refreshCurrentUserContext.and.returnValue(of(true));
    translate = jasmine.createSpy('t').and.callFake((key: string) => key);

    await TestBed.configureTestingModule({
      imports: [DemoProfilesComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: auth },
        { provide: HouseholdService, useValue: household },
        { provide: I18nService, useValue: { t: translate, changeTick: () => 0 } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(DemoProfilesComponent);
    component = fixture.componentInstance;
    router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.returnValue(Promise.resolve(true));
  });

  it('shows synthetic profile characteristics without exposing login identifiers', () => {
    fixture.detectChanges();

    const view = fixture.nativeElement as HTMLElement;
    expect(view.textContent).toContain('Perfil familia');
    expect(view.textContent).toContain('Casa Demo');
    expect(view.textContent).toContain('Perfil solo');
    expect(view.querySelector('table')).not.toBeNull();
    expect(view.textContent).not.toContain('hogaria.test');
    expect(view.querySelectorAll('button').length).toBe(2);
  });

  it('shows the planned range for active planning and none for inactive profiles', () => {
    fixture.detectChanges();

    const rows = fixture.nativeElement.querySelectorAll('tbody tr') as NodeListOf<HTMLElement>;
    expect(rows[0].textContent).toContain('auth.demo_planning');
    expect(translate).toHaveBeenCalledWith(
      'auth.demo_planning_active',
      jasmine.objectContaining({ days: 'auth.demo_planning_days' })
    );
    expect(rows[1].textContent).toContain('auth.demo_planning_none');
    expect(rows[0].textContent).not.toContain('auth.demo_planning_none');
  });

  it('labels active planning without planned days and singular day counts', () => {
    expect(component.planningLabel({ active: true, from: null, to: null, days: 0 })).toBe(
      'auth.demo_planning_active_empty'
    );
    component.planningLabel({ active: true, from: '2026-12-10', to: '2026-12-10', days: 1 });
    expect(translate).toHaveBeenCalledWith(
      'auth.demo_planning_active',
      jasmine.objectContaining({ days: 'auth.demo_planning_days_one' })
    );
  });

  it('shows a loading status while the profile request is pending', () => {
    const pending = new Subject<DemoProfile[]>();
    auth.listDemoProfiles.and.returnValue(pending.asObservable());
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('auth.demo_loading');
    pending.next(PROFILES);
    pending.complete();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('tbody tr').length).toBe(2);
  });

  it('shows an empty state when the demo database has no profiles', () => {
    auth.listDemoProfiles.and.returnValue(of([]));
    fixture.detectChanges();

    const view = fixture.nativeElement as HTMLElement;
    expect(view.textContent).toContain('auth.demo_empty');
    expect(view.querySelector('table')).toBeNull();
  });

  it('replaces an existing session, refreshes household context, then opens the dashboard', () => {
    fixture.detectChanges();
    const choose = (fixture.nativeElement as HTMLElement)
      .querySelector('app-button[data-profile-id="ai-solo-member"]')!
      .querySelector('button') as HTMLButtonElement;

    choose.click();

    expect(auth.loginDemoProfile).toHaveBeenCalledOnceWith('ai-solo-member');
    expect(household.refreshCurrentUserContext).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledOnceWith(['/dashboard']);
  });

  it('does not navigate if the new household context cannot be loaded', () => {
    household.refreshCurrentUserContext.and.returnValues(of(false), of(true));
    fixture.detectChanges();

    (fixture.nativeElement as HTMLElement)
      .querySelector('app-button[data-profile-id="ai-family-admin"]')!
      .querySelector<HTMLButtonElement>('button')!
      .click();
    currentUser.set({ id: 'ai-family-admin' } as User);
    fixture.detectChanges();

    expect(router.navigate).not.toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('auth.demo_switch_error');

    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('.demo-profiles__notice button')!
      .click();
    fixture.detectChanges();
    expect(router.navigate).toHaveBeenCalledOnceWith(['/dashboard']);
  });

  it('offers a login fallback when demo profile listing is unavailable', () => {
    auth.listDemoProfiles.and.returnValue(
      throwError(() => ({ status: 404, message: 'unavailable' }))
    );
    fixture.detectChanges();

    const view = fixture.nativeElement as HTMLElement;
    expect(view.textContent).toContain('auth.demo_unavailable');
    expect(view.querySelector('a[routerLink="/auth/login"]')).not.toBeNull();
  });

  it('allows retry after a temporary list error', () => {
    auth.listDemoProfiles.and.returnValues(
      throwError(() => ({ status: 503 })),
      of(PROFILES)
    );
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('auth.demo_load_error');

    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('.demo-profiles__notice button')!
      .click();
    fixture.detectChanges();

    expect(auth.listDemoProfiles).toHaveBeenCalledTimes(2);
    expect(fixture.nativeElement.querySelectorAll('tbody tr').length).toBe(2);
  });

  it('marks the current profile instead of authenticating it again', () => {
    currentUser.set({ id: 'ai-family-admin' } as User);
    fixture.detectChanges();

    const view = fixture.nativeElement as HTMLElement;
    const currentButton = view.querySelector<HTMLButtonElement>(
      'app-button[data-profile-id="ai-family-admin"] button'
    )!;
    expect(currentButton.disabled).toBeTrue();
    expect(currentButton.textContent).toContain('auth.demo_current');
    currentButton.click();
    expect(auth.loginDemoProfile).not.toHaveBeenCalled();
  });

  it('shows a recoverable error when profile authentication fails', () => {
    auth.loginDemoProfile.and.returnValue(throwError(() => new Error('failed')));
    fixture.detectChanges();

    (fixture.nativeElement as HTMLElement)
      .querySelector('app-button[data-profile-id="ai-family-admin"] button')!
      .dispatchEvent(new Event('click'));
    fixture.detectChanges();

    expect(household.refreshCurrentUserContext).not.toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('auth.demo_login_error');
    expect(fixture.nativeElement.querySelectorAll('tbody tr').length).toBe(2);
  });

  it('prevents a repeated profile switch while authentication is pending', () => {
    const pendingLogin = new Subject<AuthResponse>();
    auth.loginDemoProfile.and.returnValue(pendingLogin.asObservable());
    fixture.detectChanges();

    component.selectProfile(PROFILES[0]);
    component.selectProfile(PROFILES[0]);

    expect(auth.loginDemoProfile).toHaveBeenCalledOnceWith(PROFILES[0].id);
    expect(component.isSwitching()).toBeTrue();
    pendingLogin.next({} as AuthResponse);
    pendingLogin.complete();
    expect(router.navigate).toHaveBeenCalledOnceWith(['/dashboard']);
  });

  it('translates known features and keeps safe fallbacks for unknown saved values', () => {
    fixture.detectChanges();

    expect(component.cookingLabel('unknown')).toBe('auth.beginner');
    expect(component.roleLabel('unknown')).toBe('household.rol_miembro');
    expect(component.moduleLabels(['unknown-module'])).toBe('');
    expect(component.goalLabels(['unknown-goal'])).toBe('taste.goal.custom');
    expect(component.tasteLabels(['Unknown preference'])).toBe('Unknown preference');
    expect(component.householdSizeLabel(1)).toBe('auth.demo_household_one');
    expect(component.householdSizeLabel(2)).toBe('auth.demo_household_size');
  });
});
