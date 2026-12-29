import { Pipe, PipeTransform, inject } from '@angular/core';
import type { TranslationKey } from '../../core/i18n';
import { I18nService } from '../../core/services/i18n.service';

const LABEL_KEYS: Record<string, TranslationKey> = {
  unit: 'ui.unit.unit',
  bunch: 'ui.unit.bunch',
  slice: 'ui.unit.slice',
  piece: 'ui.unit.piece',
  cup: 'ui.unit.cup',
  tbsp: 'ui.unit.tbsp',
  tsp: 'ui.unit.tsp'
};

export function unitLabel(
  value: string | null | undefined,
  t: (key: TranslationKey) => string
): string {
  if (!value) return '';
  const key = LABEL_KEYS[value];
  return key ? t(key) : value;
}

@Pipe({ name: 'unit', standalone: true, pure: false })
export class UnitLabelPipe implements PipeTransform {
  private readonly i18n = inject(I18nService);

  transform(value: string | null | undefined): string {
    return unitLabel(value, (key) => this.i18n.t(key));
  }
}
