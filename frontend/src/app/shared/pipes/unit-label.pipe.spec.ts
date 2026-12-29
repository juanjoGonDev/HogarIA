import { DICTS, type TranslationKey } from '../../core/i18n';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/services/i18n.service';
import { UnitLabelPipe, unitLabel } from './unit-label.pipe';

const es = (key: TranslationKey) => (DICTS.es as Record<string, string>)[key] ?? key;

describe('unitLabel', () => {
  it('translates every English measurement unit', () => {
    for (const unit of ['unit', 'bunch', 'slice', 'piece', 'cup', 'tbsp', 'tsp']) {
      expect(unitLabel(unit, es)).not.toBe(unit);
      expect(unitLabel(unit, es)).not.toContain('ui.unit');
    }
  });

  it('keeps metric symbols, free text and missing values', () => {
    expect(unitLabel('kg', es)).toBe('kg');
    expect(unitLabel('brick', es)).toBe('brick');
    expect(unitLabel(null, es)).toBe('');
  });

  it('uses the active language', () => {
    TestBed.configureTestingModule({ providers: [UnitLabelPipe, I18nService] });
    expect(TestBed.inject(UnitLabelPipe).transform('unit')).toBe('ud.');
  });
});
