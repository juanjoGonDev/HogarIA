import type { Ingredient } from '../../shared/models/pantry.model';
import type { OutboxDraft } from './outbox.service';

/** The server stores columns in snake_case and the model promises camelCase. */
export function pantryRow(row: Record<string, unknown>): Ingredient {
  return {
    ...row,
    quantity: Number(row['quantity'] ?? 0),
    expirationDate: row['expirationDate'] ?? row['expiration_date'] ?? null
  } as unknown as Ingredient;
}

/** What the inventory looks like once the changes the server has not confirmed are applied. */
export function applyPantryPending(
  rows: Ingredient[],
  changes: Pick<OutboxDraft, 'kind' | 'target' | 'body'>[]
): Ingredient[] {
  return changes.reduce((list, { kind, target, body }) => {
    if (kind === 'remove') return list.filter((row) => row.id !== target);
    if (kind === 'add') return [pantryRow({ location: 'pantry', ...body, id: target }), ...list];
    return list.map((row) => (row.id === target ? patched(row, body) : row));
  }, rows);
}

function patched(row: Ingredient, body: Record<string, unknown>): Ingredient {
  const { quantityDelta, deltaUnit: _deltaUnit, ...fields } = body;
  const quantity = Number(fields['quantity'] ?? row.quantity ?? 0) + Number(quantityDelta ?? 0);
  return { ...row, ...fields, quantity: Math.max(0, Math.round(quantity * 1e6) / 1e6) };
}
