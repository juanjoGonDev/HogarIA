import { canonicalPantryUnit } from './pantry-unit.js';

const PER_BASE_UNIT: Record<string, { unit: string; amount: number }> = {
  g: { unit: 'kg', amount: 1000 },
  ml: { unit: 'l', amount: 1000 },
  cl: { unit: 'l', amount: 100 }
};

/** Price of one unit in minor units; small weights and volumes are quoted per kilo and per litre. */
export function unitPrice(
  priceMinor: number,
  quantity: number,
  unit: string | null | undefined
): { unit_price_minor: number; price_unit: string } {
  const canonical = canonicalPantryUnit(unit);
  const base = PER_BASE_UNIT[canonical];
  return {
    unit_price_minor: Math.round(
      (priceMinor * (base?.amount ?? 1)) / (quantity > 0 ? quantity : 1)
    ),
    price_unit: base?.unit ?? canonical
  };
}
