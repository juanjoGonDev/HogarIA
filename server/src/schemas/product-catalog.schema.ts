import { z } from 'zod';
import { formDefault, formField } from './form.js';

export const CONTENT_UNITS = ['g', 'kg', 'ml', 'cl', 'l', 'unit'] as const;

const formatShape = {
  product: z.string().trim().min(2).max(120),
  brand: formField(z.string().trim().max(80)),
  packCount: formDefault(z.coerce.number().int().min(1).max(1000), 1),
  contentAmount: formField(z.coerce.number().positive().max(1_000_000)),
  contentUnit: formField(z.enum(CONTENT_UNITS))
};

const contentIsWhole = (value: {
  contentAmount?: number | null;
  contentUnit?: string | null;
}): boolean => (value.contentAmount == null) === (value.contentUnit == null);

const contentIssue = { message: 'Indica cantidad y unidad', path: ['contentAmount'] };

/** What a printed name stands for: a generic product and the way it is packed. */
export const productFormatSchema = z.object(formatShape).refine(contentIsWhole, contentIssue);

export const productLinkSchema = z
  .object({
    name: z.string().trim().min(2).max(300),
    store: formField(z.string().trim().max(200)),
    ...formatShape
  })
  .refine(contentIsWhole, contentIssue);

export type ProductFormatInput = z.infer<typeof productFormatSchema>;
export type ProductLink = z.infer<typeof productLinkSchema>;

export const productNameSchema = z.object({
  name: z.string().trim().min(2).max(300),
  store: formField(z.string().trim().max(200))
});

/** What the AI reads in a printed name. Limits are checked when it becomes a proposal. */
const aiProductShape = {
  product: z.string().trim().min(2),
  brand: formField(z.string().trim()),
  packCount: formDefault(z.coerce.number().int().min(1), 1),
  contentAmount: formField(z.coerce.number().positive()),
  contentUnit: formField(z.enum(CONTENT_UNITS))
};

export const aiProductSchema = z.object(aiProductShape);

/** One answer per numbered article. */
export const productScanAnswerSchema = z.object({
  products: z.array(z.object({ id: z.coerce.number().int().min(1), ...aiProductShape })).max(60)
});
