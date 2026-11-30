import { TestBed } from '@angular/core/testing';
import {
  clearPendingPlanningOperation,
  getPendingPlanningRedirect,
  planningNavigationDeactivateGuard,
  planningInterruptedRecoveryGuard,
  readPendingPlanningOperation,
  savePendingPlanningOperation
} from './planning-navigation';
import { PlanningNavigationService } from './planning-navigation';
import { provideRouter, Router, UrlTree } from '@angular/router';

class MemoryStorage implements Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  private values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

describe('pending planning navigation', () => {
  afterEach(() => clearPendingPlanningOperation());

  it('redirects back to the affected meal while IA is pending and allows that detail', () => {
    const operation = { returnUrl: '/calendar/planning/meals/meal-1', startedAt: 123 };
    expect(getPendingPlanningRedirect('/recipes', operation)).toBe(operation.returnUrl);
    expect(
      getPendingPlanningRedirect('/calendar/planning/meals/meal-1?edit=1', operation)
    ).toBeNull();
  });

  it('persists only a local return path and clears it after completion', () => {
    const storage = new MemoryStorage();
    savePendingPlanningOperation(
      { returnUrl: '/calendar/planning/meals/meal-1', startedAt: 123 },
      storage
    );
    expect(readPendingPlanningOperation(storage)).toEqual({
      returnUrl: '/calendar/planning/meals/meal-1',
      startedAt: 123
    });
    clearPendingPlanningOperation(storage);
    expect(readPendingPlanningOperation(storage)).toBeNull();
  });

  it('blocks route deactivation until the in-flight planning operation finishes', () => {
    let pending: { returnUrl: string; startedAt: number } | null = {
      returnUrl: '/calendar/planning/replan',
      startedAt: 123
    };
    TestBed.configureTestingModule({
      providers: [{ provide: PlanningNavigationService, useValue: { pending: () => pending } }]
    });
    const args = [{} as never, {} as never, {} as never, {} as never] as const;

    const whilePending = TestBed.runInInjectionContext(() =>
      planningNavigationDeactivateGuard(...args)
    );
    pending = null;
    const afterFinish = TestBed.runInInjectionContext(() =>
      planningNavigationDeactivateGuard(...args)
    );

    expect(whilePending).toBeFalse();
    expect(afterFinish).toBeTrue();
  });

  it('redirects a restored replan route to its return destination and leaves an interruption notice', () => {
    const navigation = jasmine.createSpyObj<PlanningNavigationService>(
      'PlanningNavigationService',
      ['recoverInterruptedOperation']
    );
    navigation.recoverInterruptedOperation.and.returnValue({
      returnUrl: '/calendar/planning/meals/meal-1',
      startedAt: 123
    });
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: PlanningNavigationService, useValue: navigation }]
    });

    const redirect = TestBed.runInInjectionContext(() =>
      planningInterruptedRecoveryGuard(
        {
          queryParamMap: {
            get: (key: string) =>
              key === 'planningPending'
                ? '1'
                : key === 'returnUrl'
                  ? '/calendar/planning/meals/meal-1'
                  : null
          }
        } as never,
        { url: '/calendar/planning/replan' } as never
      )
    );
    const router = TestBed.inject(Router);

    expect(redirect instanceof UrlTree).toBeTrue();
    expect(router.serializeUrl(redirect as UrlTree)).toBe('/calendar/planning/meals/meal-1');
    expect(navigation.recoverInterruptedOperation).toHaveBeenCalledOnceWith(
      '/calendar/planning/meals/meal-1'
    );
  });

  it('recovers an operation even if the navigation service existed before generation started', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const navigation = TestBed.inject(PlanningNavigationService);
    navigation.begin('/calendar/planning/meals/meal-1');

    expect(navigation.recoverInterruptedOperation()).toEqual({
      returnUrl: '/calendar/planning/meals/meal-1',
      startedAt: jasmine.any(Number)
    });
    expect(navigation.consumeInterruptedOperation()).toBeTrue();
    expect(navigation.consumeInterruptedOperation()).toBeFalse();
  });

  it('re-reads a persisted operation if the service signal was initialized before it was stored', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const navigation = TestBed.inject(PlanningNavigationService);
    const operation = { returnUrl: '/calendar/planning/meals/meal-2', startedAt: 456 };
    savePendingPlanningOperation(operation);

    expect(navigation.recoverInterruptedOperation()).toEqual(operation);
    expect(navigation.pending()).toBeNull();
    expect(navigation.consumeInterruptedOperation()).toBeTrue();
  });
});
