import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { catchError, map, of, firstValueFrom, type Observable } from 'rxjs';
import type { PriceComparison, ProductLink } from '../../shared/models/product-catalog.model';

@Injectable({ providedIn: 'root' })
export class ProductCatalogService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = '/api/products';

  /** Generic products the home already uses, to choose one instead of writing it slightly differently. */
  async products(): Promise<string[]> {
    return (await this.first(this.http.get<{ data: string[] }>(this.apiUrl))) ?? [];
  }

  compare(name: string): Promise<PriceComparison | null> {
    const params = new HttpParams().set('name', name);
    return this.first(
      this.http.get<{ data: PriceComparison }>(`${this.apiUrl}/compare`, { params })
    );
  }

  link(link: ProductLink): Promise<PriceComparison | null> {
    return this.first(this.http.put<{ data: PriceComparison }>(`${this.apiUrl}/link`, link));
  }

  async unlink(name: string, store: string | null): Promise<boolean> {
    const params = new HttpParams().set('name', name).set('store', store ?? '');
    const done = this.http
      .delete(`${this.apiUrl}/link`, { params })
      .pipe(map(() => ({ data: true })));
    return (await this.first(done)) ?? false;
  }

  private first<T>(request: Observable<{ data: T }>): Promise<T | null> {
    return firstValueFrom(
      request.pipe(
        map(({ data }) => data),
        catchError(() => of(null))
      )
    );
  }
}
