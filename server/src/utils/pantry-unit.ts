const ALIASES: Record<string, string> = {
  ud: 'unit',
  uds: 'unit',
  u: 'unit',
  unidad: 'unit',
  unidades: 'unit',
  units: 'unit',
  gr: 'g',
  grs: 'g',
  gramo: 'g',
  gramos: 'g',
  kgs: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  lt: 'l',
  litro: 'l',
  litros: 'l',
  mililitro: 'ml',
  mililitros: 'ml',
  pieza: 'piece',
  piezas: 'piece',
  manojo: 'bunch',
  manojos: 'bunch',
  rebanada: 'slice',
  rebanadas: 'slice',
  loncha: 'slice',
  lonchas: 'slice',
  taza: 'cup',
  tazas: 'cup',
  cucharada: 'tbsp',
  cucharadas: 'tbsp',
  cucharadita: 'tsp',
  cucharaditas: 'tsp'
};

const SCALE: Record<string, { base: string; factor: number }> = {
  g: { base: 'g', factor: 1 },
  kg: { base: 'g', factor: 1000 },
  ml: { base: 'ml', factor: 1 },
  l: { base: 'ml', factor: 1000 }
};

export function canonicalPantryUnit(unit: string | null | undefined): string {
  const text = String(unit ?? '')
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(/[.,;]+$/u, '')
    .toLowerCase()
    .slice(0, 40);
  return ALIASES[text] ?? (text || 'unit');
}

export function convertPantryQuantity(quantity: number, from: string, to: string): number | null {
  const source = canonicalPantryUnit(from);
  const target = canonicalPantryUnit(to);
  if (source === target) return quantity;
  if (!SCALE[source] || SCALE[source].base !== SCALE[target]?.base) return null;
  return (quantity * SCALE[source].factor) / SCALE[target].factor;
}

/** Rows with the same unit win; otherwise the ones it converts to (g/kg, ml/l). */
export function matchPantryUnit<T extends { unit: string }>(rows: T[], unit: string): T[] {
  const same = rows.filter((row) => canonicalPantryUnit(row.unit) === canonicalPantryUnit(unit));
  return same.length
    ? same
    : rows.filter((row) => convertPantryQuantity(1, unit, row.unit) !== null);
}
