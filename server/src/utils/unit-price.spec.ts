import { describe, expect, it } from 'vitest';
import { unitPrice } from './unit-price.js';

describe('unitPrice', () => {
  it.each([
    [214, 0.24, 'kg', 892, 'kg'],
    [214, 240, 'g', 892, 'kg'],
    [120, 330, 'ml', 364, 'l'],
    [120, 33, 'cl', 364, 'l'],
    [390, 2, 'ud', 195, 'unit'],
    [390, 2, null, 195, 'unit'],
    [390, 0, 'unit', 390, 'unit']
  ])('%i for %d %s is %i per %s', (price, quantity, unit, expected, priceUnit) => {
    expect(unitPrice(price, quantity, unit)).toEqual({
      unit_price_minor: expected,
      price_unit: priceUnit
    });
  });
});
