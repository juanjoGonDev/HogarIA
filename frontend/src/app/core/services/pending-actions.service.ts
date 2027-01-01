import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { catchError, firstValueFrom, map, of, type Observable } from 'rxjs';
import { SILENT_TOAST } from '../interceptors/error.interceptor';
import type {
  ActionDecision,
  PendingAction,
  ProductLink
} from '../../shared/models/product-catalog.model';

export const ACTIONS_PAGE = 50;

interface ActionPage {
  actions: PendingAction[];
  total: number;
  pending: number;
  kinds: Record<string, number>;
}

@Injectable({ providedIn: 'root' })
export class PendingActionsService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = '/api/pending-actions';

  readonly pending = signal(0);

  async list(
    state: 'pending' | 'resolved',
    offset = 0,
    limit = ACTIONS_PAGE,
    kind: string | null = null,
    context = new HttpContext()
  ) {
    let params = new HttpParams().set('state', state).set('offset', offset).set('limit', limit);
    if (kind) params = params.set('kind', kind);
    const page = await this.first(
      this.http.get<{ data: ActionPage }>(this.apiUrl, { params, context })
    );
    if (page) this.pending.set(page.pending);
    return page;
  }

  async refreshCount(): Promise<void> {
    // Runs on its own after signing in: someone without access must not be told off for it.
    await this.list('pending', 0, 1, null, new HttpContext().set(SILENT_TOAST, true));
  }

  /** The whole proposal: the list only carries a summary of the large ones. */
  get(id: string): Promise<PendingAction | null> {
    const context = new HttpContext().set(SILENT_TOAST, true);
    return this.first(this.http.get<{ data: PendingAction }>(`${this.apiUrl}/${id}`, { context }));
  }

  edit(id: string, payload: ProductLink): Promise<PendingAction | null> {
    return this.first(this.http.patch<{ data: PendingAction }>(`${this.apiUrl}/${id}`, payload));
  }

  async resolve(ids: string[], decision: ActionDecision): Promise<number | null> {
    const result = await this.first(
      this.http.post<{ data: { resolved: number; pending: number } }>(`${this.apiUrl}/resolve`, {
        ids,
        decision
      })
    );
    if (result) this.pending.set(result.pending);
    return result?.resolved ?? null;
  }

  /** Reads every stored name, one batch per request, and stops as soon as a batch adds nothing. */
  async scanProducts(): Promise<number | null> {
    let proposed = 0;
    for (;;) {
      const batch = await this.first(
        this.http.post<{ data: { proposed: number; remaining: number } }>(
          `${this.apiUrl}/scan-products`,
          {}
        )
      );
      if (!batch) return proposed || null;
      proposed += batch.proposed;
      if (batch.proposed === 0 || batch.remaining === 0) return proposed;
    }
  }

  private first<T>(request: Observable<{ data: T }>): Promise<T | null> {
    return firstValueFrom(
      request.pipe(
        map(({ data }) => data),
        catchError(() => of(null))
      ),
      { defaultValue: null }
    );
  }
}
