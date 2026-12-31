import { Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { I18nService } from '../../core/services/i18n.service';
import { ProductCatalogService } from '../../core/services/product-catalog.service';
import type { ContentUnit, ProductLink } from '../models/product-catalog.model';
import { InputComponent } from './ui/input/input.component';
import { PickerComponent, type PickerOption } from './ui/picker/picker.component';

const UNITS: ContentUnit[] = ['g', 'kg', 'ml', 'cl', 'l', 'unit'];

/** Says which generic product a printed name is and how it is packed. */
@Component({
  selector: 'app-product-link-form',
  standalone: true,
  imports: [FormsModule, TranslatePipe, InputComponent, PickerComponent],
  template: `
    <div class="link-form">
      <div class="link-form__wide">
        <span class="link-form__label" aria-hidden="true">{{
          'product_catalog.producto' | t
        }}</span>
        <app-picker
          [label]="'product_catalog.producto' | t"
          [options]="productOptions()"
          [value]="value().product || null"
          [placeholder]="'product_catalog.producto_ejemplo' | t"
          [searchPlaceholder]="'product_catalog.producto_ejemplo' | t"
          [allowCustom]="true"
          [customLabel]="'product_catalog.producto_nuevo' | t"
          [floatingPanel]="true"
          [filterFrom]="0"
          (valueChange)="change({ product: $event ?? '' })"
          data-test="link-product"
        />
        <p class="link-form__help">{{ 'product_catalog.producto_ayuda' | t }}</p>
      </div>
      <app-input
        class="link-form__wide"
        id="link-brand"
        [label]="'product_catalog.marca' | t"
        [maxLength]="80"
        [ngModel]="value().brand ?? ''"
        (ngModelChange)="change({ brand: $event.trim() || null })"
      />
      <app-input
        id="link-packs"
        type="number"
        min="1"
        max="1000"
        step="1"
        [label]="'product_catalog.envases' | t"
        [ngModel]="value().packCount"
        (ngModelChange)="change({ packCount: numberOf($event) ?? 1 })"
      />
      <app-input
        id="link-content"
        type="number"
        min="0"
        step="any"
        [label]="'product_catalog.contenido' | t"
        [ngModel]="value().contentAmount ?? ''"
        (ngModelChange)="changeContent(numberOf($event))"
      />
      <div class="link-form__wide">
        <span class="link-form__label" aria-hidden="true">{{ 'product_catalog.unidad' | t }}</span>
        <app-picker
          [label]="'product_catalog.unidad' | t"
          [options]="unitOptions()"
          [value]="value().contentUnit"
          [placeholder]="'product_catalog.sin_unidad' | t"
          [floatingPanel]="true"
          (valueChange)="change({ contentUnit: unitOf($event) })"
          data-test="link-unit"
        />
      </div>
      @if ((value().contentAmount === null) !== (value().contentUnit === null)) {
        <p class="link-form__wide link-form__error" role="alert">
          {{ 'product_catalog.tamano_incompleto' | t }}
        </p>
      }
    </div>
  `,
  styles: [
    `
      .link-form {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: var(--space-4);
      }
      .link-form__wide {
        grid-column: 1 / -1;
      }
      .link-form__label {
        display: block;
        margin-bottom: var(--space-1);
        font-size: var(--text-sm);
        font-weight: var(--font-medium);
        color: var(--text-primary);
      }
      .link-form__help,
      .link-form__error {
        margin: var(--space-1) 0 0;
        font-size: var(--text-xs);
        color: var(--text-secondary);
      }
      .link-form__error {
        margin: 0;
        color: var(--danger);
      }
    `
  ]
})
export class ProductLinkFormComponent {
  private readonly catalog = inject(ProductCatalogService);
  private readonly i18n = inject(I18nService);

  readonly value = input.required<ProductLink>();
  readonly valueChange = output<ProductLink>();

  private readonly known = signal<string[]>([]);
  readonly productOptions = computed<PickerOption[]>(() =>
    this.known().map((name) => ({ value: name, label: name }))
  );
  readonly unitOptions = computed<PickerOption[]>(() =>
    UNITS.map((unit) => ({
      value: unit,
      label: unit === 'unit' ? this.i18n.t('product_catalog.uds') : unit
    }))
  );

  constructor() {
    void this.catalog.products().then((names) => this.known.set(names));
  }

  change(changes: Partial<ProductLink>): void {
    this.valueChange.emit({ ...this.value(), ...changes });
  }

  changeContent(contentAmount: number | null): void {
    this.change(contentAmount === null ? { contentAmount, contentUnit: null } : { contentAmount });
  }

  numberOf(raw: unknown): number | null {
    const text = String(raw ?? '').trim();
    const value = Number(text);
    return text && Number.isFinite(value) ? value : null;
  }

  unitOf(value: string | null): ContentUnit | null {
    return UNITS.find((unit) => unit === value) ?? null;
  }
}
