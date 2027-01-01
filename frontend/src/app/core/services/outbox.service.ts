import { HttpClient, HttpContext, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, catchError, firstValueFrom, fromEvent, of, tap, throwError, timeout } from 'rxjs';
import { SILENT_TOAST } from '../interceptors/error.interceptor';
import { HouseholdService } from './household.service';
import { I18nService } from './i18n.service';
import { isNetworkError, originalHttpError } from './shopping-http-error';
import { STORAGE_PREFIX, forgetOfflineReads, storedUserId } from './storage.service';
import { ToastService } from './toast.service';

const OUTBOX_KEY = `${STORAGE_PREFIX}outbox`;
const RETRY_MS = 20_000;
const SEND_TIMEOUT_MS = 15_000;
const KEEP_STATUSES = [0, 401, 408, 429, 502, 503, 504];

export type OutboxKind = 'add' | 'patch' | 'remove' | 'restore';

export interface OutboxDraft<T = unknown> {
  /** Id of the thing being changed; changes to the same one keep their order. */
  target: string;
  kind: OutboxKind;
  method: 'POST' | 'PATCH' | 'DELETE';
  url: string;
  body: Record<string, unknown>;
  label: string;
  snapshot?: T;
}

export interface OutboxChange<T = unknown> extends OutboxDraft<T> {
  id: string;
  userId: string | null;
  householdId: string | null;
  /** Once sent, the server may have applied it: its content can no longer change. */
  attempted?: boolean;
}

export interface OutboxOutcome {
  change: OutboxChange;
  /** Missing when the server rejected the change. */
  data?: unknown;
  failed: boolean;
}

export function newUuid(): string {
  // `randomUUID` needs HTTPS and the home server is also opened over plain HTTP on the LAN.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20)
  ].join('-');
}

/** The only queue of writes: every change is stored first and sent after, online or not. */
@Injectable({ providedIn: 'root' })
export class OutboxService {
  private readonly http = inject(HttpClient);
  private readonly household = inject(HouseholdService);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(I18nService);

  private readonly stored = signal<OutboxChange[]>(readStored());
  private storageFailed = false;
  private readonly aliases = new Map<string, string>();
  private flushing = false;
  private pausedIn: string | null = null;
  private wakes = 0;
  private retry?: ReturnType<typeof setTimeout>;

  readonly offline = signal(typeof navigator !== 'undefined' && navigator.onLine === false);
  readonly sending = signal(false);
  readonly unsent = computed(() => this.mine().length);
  /** What to tell the person, or null when everything has reached the server. */
  readonly status = computed(() => {
    const n = this.unsent();
    if (this.offline()) {
      return n ? this.i18n.t('ui.sin_conexion_pendientes', { n }) : this.i18n.t('ui.sin_conexion');
    }
    return n && !this.sending() ? this.i18n.t('ui.pendientes', { n }) : null;
  });
  readonly outcomes = new Subject<OutboxOutcome>();

  constructor() {
    const destroyRef = inject(DestroyRef);
    const until = takeUntilDestroyed<Event>(destroyRef);
    fromEvent(window, 'online')
      .pipe(until)
      .subscribe(() => this.connected(true));
    fromEvent(window, 'offline')
      .pipe(until)
      .subscribe(() => this.offline.set(true));
    fromEvent(document, 'visibilitychange')
      .pipe(until)
      .subscribe(() => {
        if (document.visibilityState === 'visible') this.wake();
      });
    fromEvent<StorageEvent>(window, 'storage')
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe((event) => {
        if (event.key === OUTBOX_KEY) this.stored.set(readStored());
      });
    destroyRef.onDestroy(() => clearTimeout(this.retry));
    effect(() => {
      // Waiting only makes sense in the home and account where the connection was lost.
      const elsewhere = this.context() !== this.pausedIn;
      untracked(() => (elsewhere ? this.wake() : undefined));
    });
  }

  private context(): string {
    return `${this.household.contextRevision()}:${this.household.activeHouseholdId()}`;
  }

  /** Changes of this person in this home that the server has not confirmed yet. */
  mine(): OutboxChange[] {
    const userId = storedUserId();
    const householdId = this.household.activeHouseholdId();
    // Another account in the same home only shows up as a new revision.
    this.household.contextRevision();
    return this.stored().filter(
      (change) => change.userId === userId && change.householdId === householdId
    );
  }

  enqueue(draft: OutboxDraft): void {
    const target = this.aliases.get(draft.target) ?? draft.target;
    const change: OutboxChange = {
      ...draft,
      target,
      url: draft.url.replace(draft.target, target),
      id: newUuid(),
      userId: storedUserId(),
      householdId: this.household.activeHouseholdId()
    };
    this.update((changes) => {
      const last = changes.filter((candidate) => candidate.target === target).at(-1);
      const mergeable = last?.kind === 'patch' && change.kind === 'patch' && !last.attempted;
      return mergeable
        ? changes.map((candidate) =>
            candidate === last
              ? { ...last, body: mergePatch(last.body, change.body), label: change.label }
              : candidate
          )
        : [...changes, change];
    });
    void this.flush();
  }

  /** Forgets a change that never left the device. False when it may have reached the server. */
  cancel(target: string, kind: OutboxKind): boolean {
    const change = this.mine().find((entry) => entry.target === target && entry.kind === kind);
    if (!change || change.attempted) return false;
    this.update((changes) => changes.filter((entry) => entry.id !== change.id));
    return true;
  }

  /** The server has answered something: whatever was waiting can go out. */
  connected(force = false): void {
    this.offline.set(false);
    if (force || this.pausedIn !== null) this.wake();
  }

  private wake(): void {
    this.wakes += 1;
    this.pausedIn = null;
    void this.flush();
  }

  private async flush(): Promise<void> {
    if (this.flushing || this.pausedIn !== null) return;
    this.flushing = true;
    clearTimeout(this.retry);
    try {
      for (let change = this.mine()[0]; change; change = this.mine()[0]) {
        const wakes = this.wakes;
        const revision = this.household.contextRevision();
        try {
          await this.send(change);
          this.offline.set(false);
        } catch (caught) {
          const error = originalHttpError(caught);
          // The home changed while it was travelling: the answer says nothing about this change.
          if (this.household.contextRevision() !== revision) continue;
          if (isOtherHousehold(error)) {
            this.pausedIn = this.context();
            this.household.loadMemberships(true).subscribe();
            break;
          }
          if (!(error instanceof HttpErrorResponse) || KEEP_STATUSES.includes(error.status)) {
            // `online` can arrive before the failure of the request that was already travelling.
            if (this.wakes > wakes) continue;
            this.pausedIn = this.context();
            this.offline.set(!(error instanceof HttpErrorResponse) || isNetworkError(error));
            break;
          }
          this.reject(change, error);
        }
      }
    } finally {
      this.flushing = false;
      if (this.pausedIn !== null && this.mine().length > 0) {
        this.retry = setTimeout(() => this.wake(), RETRY_MS);
      }
    }
  }

  private async send(change: OutboxChange): Promise<void> {
    this.update((changes) =>
      changes.map((entry) => (entry.id === change.id ? { ...entry, attempted: true } : entry))
    );
    this.sending.set(true);
    try {
      await firstValueFrom(
        this.http
          .request<{ data?: unknown } | null>(change.method, change.url, {
            ...(change.kind === 'add' || change.kind === 'patch' ? { body: change.body } : {}),
            headers: {
              'x-assistant-action-id': change.id,
              'x-assistant-household-id': change.householdId ?? ''
            },
            context: new HttpContext().set(SILENT_TOAST, true)
          })
          .pipe(
            timeout(SEND_TIMEOUT_MS),
            catchError((error: unknown) =>
              change.kind === 'remove' && originalHttpError(error).status === 404
                ? of(null)
                : throwError(() => error)
            ),
            tap((response) => this.confirm(change, response?.data))
          ),
        { defaultValue: null }
      );
    } finally {
      this.sending.set(false);
    }
  }

  private confirm(change: OutboxChange, data: unknown): void {
    const realId = (data as { id?: string } | null | undefined)?.id;
    const renamed = change.kind === 'add' && realId && realId !== change.target ? realId : null;
    if (renamed) this.aliases.set(change.target, renamed);
    this.update((changes) =>
      changes
        .filter((entry) => entry.id !== change.id)
        .map((entry) =>
          renamed && entry.target === change.target
            ? { ...entry, target: renamed, url: entry.url.replace(change.target, renamed) }
            : entry
        )
    );
    this.outcomes.next({ change, data, failed: false });
  }

  private reject(change: OutboxChange, error: HttpErrorResponse): void {
    const gone = change.kind === 'add' || error.status === 404;
    this.update((changes) =>
      changes.filter((entry) => entry.id !== change.id && !(gone && entry.target === change.target))
    );
    if (error.status === 409) {
      this.toast.warning(this.i18n.t('ui.la_lista_cambio_en'), this.i18n.t('ui.se_han_vuelto_a'));
    } else {
      this.toast.error(
        this.i18n.t('ui.cambio_no_guardado', { name: change.label }),
        this.i18n.t(error.status === 404 ? 'ui.cambio_ya_no_existe' : 'ui.cambio_rechazado')
      );
    }
    this.outcomes.next({ change, failed: true });
  }

  /** Storage is the source of truth, so two tabs never erase each other's changes. */
  private update(change: (changes: OutboxChange[]) => OutboxChange[]): void {
    const next = change(this.storageFailed ? this.stored() : readStored());
    this.stored.set(next);
    const failedBefore = this.storageFailed;
    this.storageFailed = !store(next);
    if (this.storageFailed) {
      forgetOfflineReads();
      this.storageFailed = !store(next);
    }
    if (this.storageFailed && !failedBefore) {
      this.toast.warning(this.i18n.t('ui.sin_espacio_en_el'), this.i18n.t('ui.no_cierres_la_app'));
    }
  }
}

function readStored(): OutboxChange[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function store(changes: OutboxChange[]): boolean {
  try {
    if (changes.length === 0) localStorage.removeItem(OUTBOX_KEY);
    else localStorage.setItem(OUTBOX_KEY, JSON.stringify(changes));
    return true;
  } catch {
    return false;
  }
}

function mergePatch(
  older: Record<string, unknown>,
  newer: Record<string, unknown>
): Record<string, unknown> {
  const merged = { ...older, ...newer };
  const delta = newer['quantityDelta'];
  if (typeof delta === 'number') {
    const key = typeof older['quantity'] === 'number' ? 'quantity' : 'quantityDelta';
    delete merged['quantityDelta'];
    merged[key] = Number(older[key] ?? 0) + delta;
  } else if (newer['quantity'] !== undefined) {
    delete merged['quantityDelta'];
  }
  return merged;
}

function isOtherHousehold(error: HttpErrorResponse): boolean {
  return error.status === 409 && error.error?.code === 'ASSISTANT_HOUSEHOLD_CONTEXT_CHANGED';
}
