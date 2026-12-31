import { z } from 'zod';

export const pendingActionsQuerySchema = z.object({
  state: z.enum(['pending', 'resolved']).default('pending'),
  kind: z.string().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0)
});

export const resolvePendingActionsSchema = z.object({
  ids: z.array(z.string().min(1).max(64)).min(1).max(100),
  decision: z.enum(['accept', 'review', 'reopen'])
});
