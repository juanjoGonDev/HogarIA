import {
  CreateItemInput,
  ShoppingListItem,
  productKeyOf
} from '../../shared/models/shopping.model';
import type { OutboxDraft } from './outbox.service';

type ItemPatch = Partial<CreateItemInput> & { checked?: boolean; quantityDelta?: number };

/** What the list looks like once a change the server has not confirmed yet is applied. */
export function applyPending(
  items: ShoppingListItem[],
  changes: Pick<OutboxDraft, 'kind' | 'target' | 'body' | 'snapshot'>[]
): ShoppingListItem[] {
  return changes.reduce((rows, change) => {
    const snapshot = change.snapshot as ShoppingListItem | undefined;
    switch (change.kind) {
      case 'patch':
        return rows.map((row) =>
          row.id === change.target ? { ...row, ...rowPatch(change.body, row) } : row
        );
      case 'remove':
        return rows.filter((row) => row.id !== change.target);
      case 'restore':
        return snapshot ? insertRow(rows, snapshot) : rows;
      case 'add':
        return snapshot ? addRow(rows, snapshot) : rows;
    }
  }, items);
}

export function insertRow(rows: ShoppingListItem[], row: ShoppingListItem): ShoppingListItem[] {
  if (rows.some((candidate) => candidate.id === row.id)) return rows;
  return [...rows, row].sort((a, b) => a.position - b.position);
}

/** Same rule as the server: an unticked line with the same product and unit absorbs the new one. */
function addRow(rows: ShoppingListItem[], added: ShoppingListItem): ShoppingListItem[] {
  if (rows.some((row) => row.id === added.id)) return rows;
  const twin = rows.find(
    (row) =>
      !row.checked &&
      row.product_key === added.product_key &&
      (row.unit ?? '').toLowerCase() === (added.unit ?? '').toLowerCase()
  );
  if (!twin) return [...rows, added];
  return rows.map((row) =>
    row === twin
      ? {
          ...row,
          quantity: row.quantity + added.quantity,
          price_minor: added.price_minor ?? row.price_minor
        }
      : row
  );
}

export function rowPatch(patch: ItemPatch, row?: ShoppingListItem): Partial<ShoppingListItem> {
  return {
    ...(patch.checked !== undefined ? { checked: patch.checked ? 1 : 0 } : {}),
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.quantity !== undefined ? { quantity: patch.quantity } : {}),
    ...(patch.quantityDelta !== undefined && row
      ? { quantity: row.quantity + patch.quantityDelta }
      : {}),
    ...(patch.unit !== undefined ? { unit: patch.unit } : {}),
    ...(patch.category !== undefined ? { category: patch.category } : {}),
    ...(patch.note !== undefined ? { note: patch.note } : {}),
    ...(patch.priceMinor !== undefined ? { price_minor: patch.priceMinor } : {}),
    // El enlace viaja a la vez que el nombre: en dos llamadas, la segunda pisa la clave de
    // la primera y el precio vuelve a perderse, que es el bug que el enlace venia a cerrar.
    ...(patch.productKey !== undefined
      ? { product_key: patch.productKey?.trim() || (row ? productKeyOf(row.name) : undefined) }
      : {}),
    // La oferta optimisticamente: si no, al tocar 3x2 la fila no cambia hasta que
    // conteste el servidor, y el usuario toca otra vez.
    ...(patch.offer !== undefined
      ? { promo_buy: patch.offer?.buy ?? null, promo_take: patch.offer?.take ?? null }
      : {}),
    ...(patch.discount !== undefined
      ? {
          disc_kind: patch.discount?.kind ?? null,
          disc_value_minor:
            patch.discount?.kind === 'amount' ? (patch.discount.valueMinor ?? null) : null,
          disc_percent_bps:
            patch.discount?.kind === 'percent' ? (patch.discount.percentBps ?? null) : null,
          disc_units: patch.discount?.units ?? null
        }
      : {})
  };
}
