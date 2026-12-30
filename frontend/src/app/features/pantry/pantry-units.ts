import type { TranslationKey } from '../../core/i18n';
import type { PickerOption } from '../../shared/components/ui/picker/picker.component';
import { unitLabel } from '../../shared/pipes/unit-label.pipe';

const UNITS: readonly { value: string; key: TranslationKey }[] = [
  { value: 'g', key: 'pantry.gramos_g' },
  { value: 'kg', key: 'pantry.kilogramos_kg' },
  { value: 'ml', key: 'pantry.mililitros_ml' },
  { value: 'l', key: 'pantry.litros_l' },
  { value: 'unit', key: 'pantry.unidades' },
  { value: 'cup', key: 'pantry.tazas' },
  { value: 'tbsp', key: 'pantry.cucharadas' },
  { value: 'tsp', key: 'pantry.cucharaditas' }
];

export function pantryUnitOptions(
  current: string | null | undefined,
  t: (key: TranslationKey) => string
): PickerOption[] {
  const options = UNITS.map(({ value, key }) => ({ value, label: t(key) }));
  return !current || options.some((option) => option.value === current)
    ? options
    : [...options, { value: current, label: unitLabel(current, t) }];
}
