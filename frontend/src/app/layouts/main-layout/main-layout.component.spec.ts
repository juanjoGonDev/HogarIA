import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { signal } from '@angular/core';
import { AuthService } from '../../core/services/auth.service';
import { ModulesService } from '../../core/services/modules.service';
import { TasteProfileService } from '../../core/services/taste-profile.service';
import { AiProviderAvailabilityService } from '../../core/services/ai-provider-availability.service';
import { HouseholdService } from '../../core/services/household.service';
import { PendingActionsService } from '../../core/services/pending-actions.service';
import { of, Subject } from 'rxjs';
import { MainLayoutComponent } from './main-layout.component';

describe('MainLayoutComponent mobile drawer keyboard behavior', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<MainLayoutComponent>>;
  let mobileViewport: jasmine.Spy;
  let navigate: jasmine.Spy;
  let routerEvents: Subject<NavigationEnd>;
  let authLogout: jasmine.Spy;
  let currentUser: ReturnType<typeof signal<{ avatar?: string } | null>>;
  let isPathVisible: jasmine.Spy;
  let memberships: ReturnType<typeof signal<any[]>>;
  let activeHouseholdId: ReturnType<typeof signal<string | null>>;
  let membershipsFailed: ReturnType<typeof signal<boolean>>;
  let household: ReturnType<typeof signal<any | null>>;

  let refreshPendingActions: jasmine.Spy;

  beforeEach(async () => {
    mobileViewport = spyOn(window, 'matchMedia').and.returnValue({
      matches: true,
      media: '(max-width: 1023px)',
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false
    } as MediaQueryList);
    routerEvents = new Subject<NavigationEnd>();
    navigate = jasmine.createSpy('navigate').and.callFake(() => {
      routerEvents.next(new NavigationEnd(1, '/account', '/account'));
      return Promise.resolve(true);
    });
    authLogout = jasmine.createSpy('logout');
    currentUser = signal<{ avatar?: string } | null>(null);
    memberships = signal<any[]>([]);
    activeHouseholdId = signal<string | null>(null);
    membershipsFailed = signal(false);
    household = signal<any | null>(null);
    refreshPendingActions = jasmine.createSpy('refreshCount').and.resolveTo();
    isPathVisible = jasmine
      .createSpy('isPathVisible')
      .and.callFake((path: string) => path !== '/calendar');

    await TestBed.configureTestingModule({
      imports: [MainLayoutComponent],
      providers: [
        {
          provide: AuthService,
          useValue: { userName: signal('Test'), currentUser, logout: authLogout }
        },
        { provide: Router, useValue: { navigate, events: routerEvents, url: '/dashboard' } },
        { provide: AiProviderAvailabilityService, useValue: { isConfigured: () => null } },
        {
          provide: TasteProfileService,
          useValue: { ensureLoaded: jasmine.createSpy('ensureLoaded') }
        },
        {
          provide: HouseholdService,
          useValue: {
            memberships,
            activeHouseholdId,
            membershipsFailed,
            household,
            ensureMemberships: jasmine.createSpy('ensureMemberships').and.returnValue(of([])),
            ensureHousehold: jasmine.createSpy('ensureHousehold')
          }
        },
        {
          provide: PendingActionsService,
          useValue: { pending: signal(0), refreshCount: refreshPendingActions }
        },
        { provide: ModulesService, useValue: { isPathVisible } }
      ]
    })
      .overrideComponent(MainLayoutComponent, {
        set: {
          template: `
            <button type="button" class="header__menu" (click)="toggleSidebar($event)">Menú</button>
            <button type="button" class="sidebar__account-main" (click)="navigateToProfile()">Cuenta</button>
            <div *ngIf="isSidebarOpen()" class="sidebar-overlay"></div>
          `
        }
      })
      .compileComponents();
  });

  afterEach(() => {
    fixture?.destroy();
    routerEvents?.complete();
    document
      .querySelectorAll('.modal-overlay[data-test="drawer-overlay-test"]')
      .forEach((node) => node.remove());
  });

  function pressEscape(): void {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }

  function createFixture(): HTMLButtonElement {
    fixture = TestBed.createComponent(MainLayoutComponent);
    fixture.detectChanges();
    return fixture.nativeElement.querySelector('button') as HTMLButtonElement;
  }

  describe('household switcher deferral', () => {
    it('only opens the deferred block when more than one membership is available', () => {
      createFixture();
      expect(fixture.componentInstance.hasMultipleHouseholds()).toBeFalse();

      memberships.set([{ id: 'home-1' }]);
      expect(fixture.componentInstance.hasMultipleHouseholds()).toBeFalse();

      memberships.set([{ id: 'home-1' }, { id: 'home-2' }]);
      expect(fixture.componentInstance.hasMultipleHouseholds()).toBeTrue();
    });
  });

  it('offers the logs only to an administrator of the active home', () => {
    createFixture();
    const paths = () => fixture.componentInstance.visibleNavItems().map(({ path }) => path);
    expect(paths()).not.toContain('/logs');
    memberships.set([
      { id: 'home-1', role: 'member' },
      { id: 'home-2', role: 'admin' }
    ]);
    activeHouseholdId.set('home-1');
    expect(paths()).not.toContain('/logs');
    activeHouseholdId.set('home-2');
    expect(paths()).toContain('/logs');
  });

  it('counts the pending actions of each home that becomes active', () => {
    createFixture();
    expect(refreshPendingActions).not.toHaveBeenCalled();
    activeHouseholdId.set('home-1');
    fixture.detectChanges();
    expect(refreshPendingActions).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the mobile drawer is already closed', () => {
    createFixture();

    pressEscape();

    expect(fixture.componentInstance.isSidebarOpen()).toBeFalse();
  });

  it('closes an open drawer and returns focus to its trigger', () => {
    const trigger = createFixture();
    trigger.focus();
    trigger.click();
    fixture.detectChanges();

    pressEscape();
    fixture.detectChanges();

    expect(fixture.componentInstance.isSidebarOpen()).toBeFalse();
    expect(document.activeElement).toBe(trigger);
  });

  it('locks the page while open and restores pre-existing overflow styles on close', () => {
    const previousBodyOverflow = document.body.style.overflow;
    const previousDocumentOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'clip';
    document.documentElement.style.overflow = 'scroll';
    const trigger = createFixture();

    trigger.click();

    expect(document.body.style.overflow).toBe('hidden');
    expect(document.documentElement.style.overflow).toBe('hidden');
    fixture.componentInstance.closeSidebar();
    expect(document.body.style.overflow).toBe('clip');
    expect(document.documentElement.style.overflow).toBe('scroll');

    document.body.style.overflow = previousBodyOverflow;
    document.documentElement.style.overflow = previousDocumentOverflow;
  });

  it('returns focus to the trigger when another close path dismisses the drawer', async () => {
    const trigger = createFixture();
    trigger.click();
    fixture.detectChanges();

    const accountButton = fixture.nativeElement.querySelector(
      '.sidebar__account-main'
    ) as HTMLButtonElement;
    accountButton.focus();
    fixture.componentInstance.closeSidebar();
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    fixture.detectChanges();

    expect(fixture.componentInstance.isSidebarOpen()).toBeFalse();
    expect(document.activeElement).toBe(trigger);
  });

  it('does not steal focus if the drawer reopens before close restores focus', async () => {
    const trigger = createFixture();
    trigger.click();
    fixture.detectChanges();
    const accountButton = fixture.nativeElement.querySelector(
      '.sidebar__account-main'
    ) as HTMLButtonElement;
    accountButton.focus();

    fixture.componentInstance.closeSidebar();
    fixture.componentInstance.isSidebarOpen.set(true);
    await Promise.resolve();
    fixture.detectChanges();

    expect(fixture.componentInstance.isSidebarOpen()).toBeTrue();
    expect(document.activeElement).toBe(accountButton);
  });

  it('does not restore focus to a trigger removed before the close microtask', async () => {
    const trigger = createFixture();
    trigger.click();
    fixture.detectChanges();
    const accountButton = fixture.nativeElement.querySelector(
      '.sidebar__account-main'
    ) as HTMLButtonElement;

    fixture.componentInstance.closeSidebar();
    trigger.remove();
    accountButton.focus();
    await Promise.resolve();
    fixture.detectChanges();

    expect(fixture.componentInstance.isSidebarOpen()).toBeFalse();
    expect(document.activeElement).toBe(accountButton);
  });

  it('leaves the drawer open when a dialog is above it', () => {
    const trigger = createFixture();
    trigger.click();
    fixture.detectChanges();
    const modalOverlay = document.createElement('div');
    modalOverlay.className = 'modal-overlay';
    modalOverlay.dataset['test'] = 'drawer-overlay-test';
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    modalOverlay.append(dialog);
    document.body.append(modalOverlay);

    pressEscape();

    expect(fixture.componentInstance.isSidebarOpen()).toBeTrue();
  });

  it('does not let Escape close the fixed desktop sidebar', () => {
    mobileViewport.and.returnValue({
      matches: false,
      media: '(max-width: 1023px)',
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false
    } as MediaQueryList);
    const trigger = createFixture();
    trigger.click();
    fixture.detectChanges();

    pressEscape();

    expect(fixture.componentInstance.isSidebarOpen()).toBeTrue();
  });

  it('closes the mobile drawer when navigating to the account profile', async () => {
    const trigger = createFixture();
    trigger.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.isSidebarOpen()).toBeTrue();

    const accountButton = fixture.nativeElement.querySelector(
      '.sidebar__account-main'
    ) as HTMLButtonElement;
    accountButton.focus();
    accountButton.click();
    fixture.detectChanges();
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));

    expect(navigate).toHaveBeenCalledWith(['/account']);
    expect(fixture.componentInstance.isSidebarOpen()).toBeFalse();
    expect(document.activeElement).toBe(trigger);
    expect(fixture.nativeElement.querySelector('.sidebar-overlay')).toBeNull();
  });

  describe('app bar', () => {
    const openRoute = (data: Record<string, unknown>, query: string[] = []) => {
      const router = TestBed.inject(Router) as unknown as Record<string, unknown>;
      router['routerState'] = {
        snapshot: { root: { data, queryParamMap: { has: (key: string) => query.includes(key) } } }
      };
      router['navigateByUrl'] = jasmine.createSpy('navigateByUrl');
      routerEvents.next(new NavigationEnd(2, '/x', '/x'));
      return router['navigateByUrl'] as jasmine.Spy;
    };

    it('shows the root title without a back action', () => {
      createFixture();
      openRoute({ title: 'nav.pantry' });
      expect(fixture.componentInstance.appBar()).toEqual({ title: 'nav.pantry', back: null });
    });

    it('goes up one level when the page has no back control of its own', () => {
      createFixture();
      const navigateByUrl = openRoute({ title: 'nav.item', back: '/pantry' });
      fixture.componentInstance.goBack();
      expect(navigateByUrl).toHaveBeenCalledWith('/pantry');
    });

    it('delegates to the page back control so unsaved changes are confirmed', () => {
      createFixture();
      const navigateByUrl = openRoute({ title: 'nav.recipe_edit', back: '/recipes' });
      const main = document.createElement('main');
      main.className = 'main';
      main.innerHTML =
        '<app-button data-app-bar="back"><button type="button"></button></app-button>';
      document.body.prepend(main);
      const clicked = jasmine.createSpy('clicked');
      main.querySelector('button')?.addEventListener('click', clicked);
      fixture.componentInstance.goBack();
      main.remove();
      expect(clicked).toHaveBeenCalledTimes(1);
      expect(navigateByUrl).not.toHaveBeenCalled();
    });

    it('uses the detail title while the detail query parameter is present', () => {
      createFixture();
      const data = {
        title: 'nav.recipes',
        detail: { query: 'recipe', title: 'nav.recipe', back: '/recipes' }
      };
      openRoute(data, ['recipe']);
      expect(fixture.componentInstance.appBar().title).toBe('nav.recipe');
      expect(fixture.componentInstance.appBar().back).toBe('/recipes');
      openRoute(data);
      expect(fixture.componentInstance.appBar().back).toBeNull();
    });
  });

  it('filters the shared sidebar links using the enabled modules', () => {
    createFixture();
    const component = fixture.componentInstance;

    const desktopPaths = component.visibleNavItems().map((item) => item.path);

    expect(desktopPaths).toContain('/dashboard');
    expect(desktopPaths).not.toContain('/calendar');
    expect(isPathVisible).toHaveBeenCalledWith('/calendar');
  });

  it('keeps provider settings inside Hogar instead of adding a separate sidebar destination', () => {
    createFixture();
    const component = fixture.componentInstance;
    const aiPathVisible = () =>
      component.visibleNavItems().some((item) => item.path === '/ai-config');

    expect(aiPathVisible()).toBeFalse();
    memberships.set([
      {
        id: 'home-a',
        permissions: { settings: false }
      }
    ]);
    activeHouseholdId.set('home-a');
    expect(aiPathVisible()).toBeFalse();

    memberships.set([
      {
        id: 'home-a',
        permissions: { settings: true }
      }
    ]);
    expect(aiPathVisible()).toBeFalse();

    activeHouseholdId.set(null);
    expect(aiPathVisible()).toBeFalse();
    membershipsFailed.set(true);
    memberships.set([]);
    expect(aiPathVisible()).toBeFalse();
  });

  it('enables planning actions only for the active household and its matching permission', () => {
    createFixture();
    const component = fixture.componentInstance;

    expect(component.canManagePlanningAutomation()).toBeFalse();
    expect(component.canActivatePlanningAutomation()).toBeFalse();

    household.set({
      id: 'home-a',
      myRole: 'member',
      myPermissions: { settings: false, calendar: { edit: false } }
    });
    activeHouseholdId.set('home-b');
    expect(component.canManagePlanningAutomation()).toBeFalse();
    expect(component.canActivatePlanningAutomation()).toBeFalse();

    activeHouseholdId.set('home-a');
    expect(component.canManagePlanningAutomation()).toBeFalse();
    expect(component.canActivatePlanningAutomation()).toBeFalse();

    household.set({
      id: 'home-a',
      myRole: 'member',
      myPermissions: { settings: true, calendar: { edit: true } }
    });
    expect(component.canManagePlanningAutomation()).toBeTrue();
    expect(component.canActivatePlanningAutomation()).toBeTrue();

    household.set({ id: 'home-a', myRole: 'admin', myPermissions: {} });
    expect(component.canManagePlanningAutomation()).toBeTrue();
    expect(component.canActivatePlanningAutomation()).toBeTrue();
  });

  it('returns the current avatar and logs out through the auth service', () => {
    createFixture();
    expect(fixture.componentInstance.userAvatar()).toBeUndefined();
    currentUser.set({ avatar: 'avatar-data' });

    expect(fixture.componentInstance.userAvatar()).toBe('avatar-data');
    fixture.componentInstance.logout();

    expect(authLogout).toHaveBeenCalledTimes(1);
  });
});
