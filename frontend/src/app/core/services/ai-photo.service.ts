import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export type AiPhotoKind = 'product' | 'dish';

export interface AiPhotoView {
  /** False when the active AI cannot draw, or the name is not something to photograph. */
  available: boolean;
  status: 'none' | 'pending' | 'ready' | 'failed';
  image: string | null;
  photoId: string | null;
  /** Whether the photo on screen was made by the AI. */
  currentIsGenerated: boolean;
}

interface AiPhotoRequest {
  kind: AiPhotoKind;
  name: string;
  current: string | null;
}

@Injectable({ providedIn: 'root' })
export class AiPhotoService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}/generated-photos`;

  read({ kind, name, current }: AiPhotoRequest): Promise<AiPhotoView> {
    return firstValueFrom(
      this.http.get<{ data: AiPhotoView }>(this.url, {
        params: { kind, name, ...(current ? { current } : {}) }
      })
    ).then((response) => response.data);
  }

  create(request: AiPhotoRequest): Promise<AiPhotoView> {
    return firstValueFrom(this.http.post<{ data: AiPhotoView }>(this.url, request)).then(
      (response) => response.data
    );
  }
}
