import { Location } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';
import { CanActivateChildFn, CanActivateFn, CanDeactivateFn, Router } from '@angular/router';

export interface PendingPlanningOperation {
  /** Local route only; never a user-supplied external URL. */
  returnUrl: string;
  startedAt: number;
}

const PENDING_KEY = 'hogaria.pending-planning.v1';
const INTERRUPTED_KEY = 'hogaria.interrupted-planning.v1';
const PENDING_QUERY_PARAM = 'planningPending';

function sessionStorageOrNull(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function readInterruptedNotice(): boolean {
  try {
    return sessionStorageOrNull()?.getItem(INTERRUPTED_KEY) === '1';
  } catch {
    return false;
  }
}

function saveInterruptedNotice(): void {
  try {
    sessionStorageOrNull()?.setItem(INTERRUPTED_KEY, '1');
  } catch {
    // Keep the in-memory notice when storage is unavailable.
  }
}

function clearInterruptedNotice(): void {
  try {
    sessionStorageOrNull()?.removeItem(INTERRUPTED_KEY);
  } catch {
    // No-op when browser storage is unavailable.
  }
}

function validReturnUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.startsWith('//') || value.includes('\\')) return false;
  const path = value.split(/[?#]/, 1)[0];
  return path === '/calendar/planning' || path.startsWith('/calendar/planning/');
}

export function savePendingPlanningOperation(
  operation: PendingPlanningOperation,
  storage: Pick<Storage, 'setItem'> | null = sessionStorageOrNull()
): void {
  if (!storage || !validReturnUrl(operation.returnUrl)) return;
  try {
    storage.setItem(PENDING_KEY, JSON.stringify(operation));
  } catch {
    // Storage is best effort; the in-memory navigation guard remains active.
  }
}

export function readPendingPlanningOperation(
  storage: Pick<Storage, 'getItem'> | null = sessionStorageOrNull()
): PendingPlanningOperation | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PENDING_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    return validReturnUrl(record['returnUrl']) && typeof record['startedAt'] === 'number'
      ? { returnUrl: record['returnUrl'], startedAt: record['startedAt'] }
      : null;
  } catch {
    return null;
  }
}

export function clearPendingPlanningOperation(
  storage: Pick<Storage, 'removeItem'> | null = sessionStorageOrNull()
): void {
  try {
    storage?.removeItem(PENDING_KEY);
    storage?.removeItem(INTERRUPTED_KEY);
  } catch {
    // No-op when browser storage is unavailable.
  }
}

export function getPendingPlanningRedirect(
  targetUrl: string,
  operation: PendingPlanningOperation | null
): string | null {
  if (!operation) return null;
  const targetPath = targetUrl.split(/[?#]/, 1)[0];
  const returnPath = operation.returnUrl.split(/[?#]/, 1)[0];
  return targetPath === returnPath ? null : operation.returnUrl;
}

@Injectable({ providedIn: 'root' })
export class PlanningNavigationService {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  readonly pending = signal(readPendingPlanningOperation());
  private readonly interrupted = signal(readInterruptedNotice());
  private operationActiveInThisPage = false;

  isOperationActive(): boolean {
    return this.operationActiveInThisPage;
  }

  begin(returnUrl: string): void {
    if (!validReturnUrl(returnUrl)) return;
    const operation = { returnUrl, startedAt: Date.now() };
    savePendingPlanningOperation(operation);
    clearInterruptedNotice();
    this.operationActiveInThisPage = true;
    this.interrupted.set(false);
    this.pending.set(operation);
    this.writePendingRouteMarker(operation);
  }

  finish(): void {
    this.clearPendingState();
    this.writePendingRouteMarker(null);
  }

  recoverInterruptedOperation(
    fallbackReturnUrl: string | null = null
  ): PendingPlanningOperation | null {
    const operation =
      this.currentPendingOperation() ??
      (validReturnUrl(fallbackReturnUrl)
        ? { returnUrl: fallbackReturnUrl, startedAt: Date.now() }
        : null);
    if (!operation) return null;
    this.clearPendingState();
    this.interrupted.set(true);
    saveInterruptedNotice();
    return operation;
  }

  consumeInterruptedOperation(): boolean {
    if (this.interrupted() || readInterruptedNotice()) {
      this.clearPendingState();
      this.writePendingRouteMarker(null);
      return true;
    }
    if (!this.currentPendingOperation()) return false;
    this.finish();
    return true;
  }

  private currentPendingOperation(): PendingPlanningOperation | null {
    const operation = this.pending() ?? readPendingPlanningOperation();
    if (operation && !this.pending()) this.pending.set(operation);
    return operation;
  }

  private clearPendingState(): void {
    clearPendingPlanningOperation();
    this.operationActiveInThisPage = false;
    this.pending.set(null);
    this.interrupted.set(false);
  }

  private writePendingRouteMarker(operation: PendingPlanningOperation | null): void {
    const currentUrl = this.location.path(true) || this.router.url;
    const currentPath = currentUrl.split(/[?#]/, 1)[0];
    if (!validReturnUrl(currentUrl)) return;
    const url = this.router.parseUrl(currentUrl);
    if (operation) {
      url.queryParams[PENDING_QUERY_PARAM] = '1';
      url.queryParams['returnUrl'] = operation.returnUrl;
    } else {
      const hadPendingMarker = url.queryParams[PENDING_QUERY_PARAM] === '1';
      delete url.queryParams[PENDING_QUERY_PARAM];
      if (hadPendingMarker && currentPath !== '/calendar/planning/replan') {
        delete url.queryParams['returnUrl'];
      }
    }
    this.location.replaceState(this.router.serializeUrl(url));
  }
}

export const planningNavigationGuard: CanActivateChildFn = (_route, state) => {
  const navigation = inject(PlanningNavigationService);
  const router = inject(Router);
  const target = router.parseUrl(state.url);
  const targetPath = state.url.split(/[?#]/, 1)[0];
  const hasPendingMarker = target.queryParams[PENDING_QUERY_PARAM] === '1';
  const markerReturnUrl = target.queryParams['returnUrl'];
  const operation =
    navigation.pending() ??
    readPendingPlanningOperation() ??
    (hasPendingMarker && validReturnUrl(markerReturnUrl)
      ? { returnUrl: markerReturnUrl, startedAt: Date.now() }
      : null);
  const returnUrl = getPendingPlanningRedirect(state.url, operation);
  if (returnUrl) {
    if (!navigation.isOperationActive()) {
      navigation.recoverInterruptedOperation(operation?.returnUrl);
    }
    return router.parseUrl(returnUrl);
  }
  if (operation && !navigation.isOperationActive()) {
    navigation.recoverInterruptedOperation(
      validReturnUrl(markerReturnUrl) ? markerReturnUrl : operation.returnUrl
    );
    if (hasPendingMarker) {
      delete target.queryParams[PENDING_QUERY_PARAM];
      if (targetPath !== '/calendar/planning/replan') {
        delete target.queryParams['returnUrl'];
      }
      return target;
    }
  }
  return true;
};

/** Recover a directly loaded replan route before it can flash or keep the user on a stale screen. */
export const planningInterruptedRecoveryGuard: CanActivateFn = (route) => {
  const fallbackReturnUrl =
    route.queryParamMap.get(PENDING_QUERY_PARAM) === '1'
      ? route.queryParamMap.get('returnUrl')
      : null;
  const operation =
    inject(PlanningNavigationService).recoverInterruptedOperation(fallbackReturnUrl);
  return operation ? inject(Router).parseUrl(operation.returnUrl) : true;
};

/** Keep the active planner mounted while an AI request is in flight. */
export const planningNavigationDeactivateGuard: CanDeactivateFn<unknown> = () =>
  !inject(PlanningNavigationService).pending();
