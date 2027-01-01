import { HttpClient, HttpParams } from '@angular/common/http';
import { signal } from '@angular/core';
import type { Subscription } from 'rxjs';

const PAGE_SIZE = 50;

export type HistoryFilters = Record<string, string>;

interface HistoryPage<T> {
  data: T[];
  pagination: { offset: number; limit: number; total: number; hasMore: boolean };
  retentionDays: number | null;
}

/** A list the server searches, filters and hands out in pages, newest first. */
export class PagedHistory<T extends { id: string }> {
  readonly items = signal<T[]>([]);
  readonly total = signal(0);
  readonly hasMore = signal(false);
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly filters = signal<HistoryFilters>({});
  readonly retentionDays = signal<number | null>(null);

  private request?: Subscription;
  private offset = 0;
  private retryReset = true;

  constructor(
    private readonly http: HttpClient,
    private readonly url: string,
    private readonly retentionUrl: string,
    private readonly fixedParams: HistoryFilters = {}
  ) {}

  /** The latest request wins: a slow answer never replaces the one for newer filters. */
  load(reset = true): void {
    if (!reset && (this.loading() || !this.hasMore())) return;
    this.request?.unsubscribe();
    this.retryReset = reset;
    this.error.set(false);
    this.loading.set(true);
    const filled = Object.entries(this.filters()).filter(([, value]) => value);
    const params = new HttpParams({
      fromObject: {
        ...this.fixedParams,
        limit: PAGE_SIZE,
        offset: reset ? 0 : this.offset,
        ...Object.fromEntries(filled)
      }
    });
    this.request = this.http.get<HistoryPage<T>>(this.url, { params }).subscribe({
      next: ({ data, pagination, retentionDays }) => {
        const shown = new Set(this.items().map(({ id }) => id));
        this.items.set(
          reset ? data : [...this.items(), ...data.filter(({ id }) => !shown.has(id))]
        );
        this.offset = pagination.offset + data.length;
        this.total.set(pagination.total);
        this.hasMore.set(pagination.hasMore);
        this.retentionDays.set(retentionDays);
        this.loading.set(false);
      },
      error: () => {
        this.error.set(true);
        this.loading.set(false);
      }
    });
  }

  more(): void {
    this.load(false);
  }

  retry(): void {
    this.load(this.retryReset);
  }

  filter(filters: HistoryFilters): void {
    this.filters.set(filters);
    this.load();
  }

  clear(): void {
    this.request?.unsubscribe();
    this.items.set([]);
    this.total.set(0);
    this.hasMore.set(false);
    this.loading.set(false);
    this.error.set(false);
    this.filters.set({});
  }

  /** The error interceptor already explains a failure, so the setting just stays as it was. */
  saveRetention(days: number | null): void {
    this.http.put(this.retentionUrl, { days }).subscribe({
      next: () => {
        this.retentionDays.set(days);
        this.load();
      },
      error: () => undefined
    });
  }
}
