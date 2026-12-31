import { HttpClient, HttpContext, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map, type Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SILENT_TOAST } from '../interceptors/error.interceptor';
import { toDayKey } from '../time';
import type {
  AssistantActionCandidate,
  AssistantActionPlan,
  AssistantActionRefinementResult,
  AssistantActionRefinementScope,
  AssistantBatchRefinementResult,
  AssistantBatchRefinementScope,
  AssistantRouteHint
} from '../../shared/models/ai-action-assistant.model';
import { HouseholdService } from './household.service';

interface ApiResponse<T> {
  success: boolean;
  data?: T;
}

@Injectable({ providedIn: 'root' })
export class AiActionAssistantService {
  private readonly apiUrl = `${environment.apiUrl}/ai/assistant`;
  private readonly http = inject(HttpClient);
  private readonly household = inject(HouseholdService);

  propose(input: { prompt: string; route?: AssistantRouteHint }): Observable<AssistantActionPlan> {
    return this.http
      .post<ApiResponse<AssistantActionPlan>>(
        `${this.apiUrl}/proposals`,
        { ...input, referenceDate: this.localReferenceDate() },
        {
          context: this.silentContext(),
          headers: this.householdHeaders()
        }
      )
      .pipe(map((response) => this.requireData(response)));
  }

  refine(input: {
    actionId: string;
    instruction: string;
    action: AssistantActionCandidate;
    scope: AssistantActionRefinementScope;
  }): Observable<AssistantActionRefinementResult> {
    return this.http
      .post<ApiResponse<AssistantActionRefinementResult>>(
        `${this.apiUrl}/refine`,
        { ...input, referenceDate: this.localReferenceDate() },
        {
          context: this.silentContext(),
          headers: this.householdHeaders()
        }
      )
      .pipe(map((response) => this.requireData(response)));
  }

  refineBatch(input: {
    instruction: string;
    actions: Array<{ actionId: string; action: AssistantActionCandidate }>;
    scope: AssistantBatchRefinementScope;
  }): Observable<AssistantBatchRefinementResult> {
    return this.http
      .post<ApiResponse<AssistantBatchRefinementResult>>(
        `${this.apiUrl}/refine-batch`,
        { ...input, referenceDate: this.localReferenceDate() },
        {
          context: this.silentContext(),
          headers: this.householdHeaders()
        }
      )
      .pipe(map((response) => this.requireData(response)));
  }

  /** Frees the assistant when the person throws away a draft that is still being prepared. */
  cancel(): Observable<unknown> {
    return this.http.delete(`${this.apiUrl}/active`, {
      context: this.silentContext(),
      headers: this.householdHeaders()
    });
  }

  private requireData<T>(response: ApiResponse<T>): T {
    if (!response?.success || response.data === undefined) {
      throw new Error('AI assistant returned an invalid response');
    }
    return response.data;
  }

  private silentContext(): HttpContext {
    return new HttpContext().set(SILENT_TOAST, true);
  }

  private householdHeaders(): HttpHeaders {
    return new HttpHeaders({
      'x-assistant-household-id': this.household.activeHouseholdId() ?? ''
    });
  }

  private localReferenceDate(): string {
    // Send only the local calendar day needed for relative dates, never the device's time zone.
    return toDayKey(new Date());
  }
}
