import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, catchError, exhaustMap, map, of, tap, timer } from 'rxjs';
import type { AiActivity, AiActivityDetail } from '../../shared/models/ai-job.model';
import { SILENT_TOAST } from '../interceptors/error.interceptor';
import { PagedHistory } from '../utils/paged-history';

const URL = '/api/ai/activity';
const REFRESH_MS = 3_000;

@Injectable({ providedIn: 'root' })
export class AiActivityService {
  private readonly http = inject(HttpClient);

  readonly running = signal<AiActivity[] | null>(null);
  readonly runningError = signal(false);
  readonly history = new PagedHistory<AiActivity>(this.http, URL, `${URL}/retention`);

  /** Keeps «right now» fresh while subscribed and reads the history again when something ends. */
  watch(): Observable<unknown> {
    return timer(0, REFRESH_MS).pipe(exhaustMap(() => this.readRunning()));
  }

  detail(id: string): Observable<AiActivityDetail> {
    return this.http
      .get<{ data: AiActivityDetail }>(`${URL}/${encodeURIComponent(id)}`, {
        context: new HttpContext().set(SILENT_TOAST, true)
      })
      .pipe(map(({ data }) => data));
  }

  private readRunning(): Observable<unknown> {
    return this.http
      .get<{ data: AiActivity[] }>(`${URL}/running`, {
        context: new HttpContext().set(SILENT_TOAST, true)
      })
      .pipe(
        map(({ data }) => data),
        tap((jobs) => {
          const ended = this.running()?.some(({ id }) => !jobs.some((job) => job.id === id));
          this.running.set(jobs);
          this.runningError.set(false);
          // Someone reading further down keeps their place.
          if (ended && this.history.items().length <= 50) this.history.load();
        }),
        catchError(() => {
          this.runningError.set(true);
          return of(null);
        })
      );
  }
}
