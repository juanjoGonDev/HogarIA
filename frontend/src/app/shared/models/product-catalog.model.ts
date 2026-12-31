export type ContentUnit = 'g' | 'kg' | 'ml' | 'cl' | 'l' | 'unit';

/** What a printed name stands for: the generic product and the way it is packed. */
export interface ProductLink {
  name: string;
  store: string | null;
  product: string;
  brand: string | null;
  packCount: number;
  contentAmount: number | null;
  contentUnit: ContentUnit | null;
}

export interface ProductFormat {
  id: string;
  brand: string;
  packCount: number;
  contentAmount: number | null;
  contentUnit: 'g' | 'ml' | 'unit' | null;
}

export interface ProductOffer {
  store: string | null;
  name: string;
  format: ProductFormat | null;
  observedAt: string;
  paidMinor: number;
  soldBy: string;
  comparable: { minor: number; unit: 'kg' | 'l' | 'unit' } | null;
}

export interface PriceComparison {
  product: { id: string; name: string } | null;
  offers: ProductOffer[];
  cheapest: ProductOffer | null;
}

export interface PendingAction {
  id: string;
  kind: string;
  status: 'pending' | 'accepted' | 'reviewed';
  payload: Record<string, unknown>;
  source: string;
  createdAt: string;
  resolvedAt: string | null;
}

export type ActionDecision = 'accept' | 'review' | 'reopen';

/** Sizes are stored in grams and millilitres; people read them in the unit printed on the package. */
export function readableContent(
  amount: number | null,
  unit: ContentUnit | null
): { amount: number | null; unit: ContentUnit | null } {
  if (amount === null || amount < 1000) return { amount, unit };
  if (unit === 'g') return { amount: amount / 1000, unit: 'kg' };
  if (unit === 'ml') return { amount: amount / 1000, unit: 'l' };
  return { amount, unit };
}

export function isCompleteLink(link: ProductLink): boolean {
  return (
    link.product.trim().length >= 2 &&
    Number.isInteger(link.packCount) &&
    link.packCount >= 1 &&
    (link.contentAmount === null) === (link.contentUnit === null) &&
    (link.contentAmount === null || link.contentAmount > 0)
  );
}
