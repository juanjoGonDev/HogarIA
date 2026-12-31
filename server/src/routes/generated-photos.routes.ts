import { Hono } from 'hono';
import { z } from 'zod';
import { getDatabase } from '../config/database.js';
import { authMiddleware } from '../middleware/auth.middleware.js';
import type { AppEnv } from '../types/hono-env.js';
import {
  generatedPhotoUrl,
  generatePhoto,
  isGeneratedPhotoUrl,
  photoSubject,
  readGeneratedPhoto,
  type PhotoSubject
} from '../utils/generated-photos.js';
import { activeHouseholdId, needsActiveHouseholdSelection } from '../utils/household-context.js';
import { hasHouseholdPermission } from '../utils/household-permissions.js';
import { payerFor, productPhotoSubject } from '../utils/photo-illustrator.js';

const generatedPhotoRequestSchema = z.object({
  kind: z.enum(['product', 'dish']),
  name: z.string().trim().min(1).max(200),
  /** The photo on screen: asking again for the same one means the person wants another. */
  current: z.string().max(200).nullish()
});

const ACCESS = {
  product: { permission: 'pantry.edit', area: 'shopping_pantry' },
  dish: { permission: 'recipes.edit', area: 'recipes' }
} as const;

export const generatedPhotoRoutes = new Hono<AppEnv>();
generatedPhotoRoutes.use('*', authMiddleware);

function view(subject: PhotoSubject | null, available: boolean, current?: string | null) {
  const photo = subject
    ? readGeneratedPhoto(getDatabase(), subject.key)
    : { status: 'none' as const, photoId: null };
  return {
    available: available && subject !== null,
    status: photo.status,
    photoId: photo.photoId,
    image: photo.photoId ? generatedPhotoUrl(photo.photoId) : null,
    currentIsGenerated: isGeneratedPhotoUrl(getDatabase(), current)
  };
}

async function context(userId: string, input: z.infer<typeof generatedPhotoRequestSchema>) {
  const db = getDatabase();
  if (needsActiveHouseholdSelection(db, userId)) return null;
  const householdId = activeHouseholdId(db, userId);
  const { permission, area } = ACCESS[input.kind];
  if (!hasHouseholdPermission(db, userId, permission, householdId)) return null;
  const subject =
    input.kind === 'product'
      ? productPhotoSubject(db, { name: input.name, user_id: userId })
      : photoSubject('dish', input.name);
  return { subject, payer: await payerFor(db, userId, householdId, area) };
}

generatedPhotoRoutes.get('/', async (c) => {
  const input = generatedPhotoRequestSchema.safeParse(c.req.query());
  if (!input.success) return c.json({ success: false, code: 'INVALID_PHOTO_REQUEST' }, 400);
  const found = await context(c.get('userId'), input.data);
  if (!found) return c.json({ success: false, code: 'PHOTO_FORBIDDEN' }, 403);
  return c.json({
    success: true,
    data: view(found.subject, found.payer !== null, input.data.current)
  });
});

generatedPhotoRoutes.post('/', async (c) => {
  const input = generatedPhotoRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ success: false, code: 'INVALID_PHOTO_REQUEST' }, 400);
  const found = await context(c.get('userId'), input.data);
  if (!found) return c.json({ success: false, code: 'PHOTO_FORBIDDEN' }, 403);
  const { subject, payer } = found;
  if (!subject || !payer) {
    return c.json({ success: false, code: 'PHOTO_GENERATION_UNAVAILABLE' }, 409);
  }
  const current = view(subject, true, input.data.current);
  const reusable = current.status === 'ready' && current.image !== input.data.current;
  if (!reusable && current.status !== 'pending') {
    void generatePhoto(getDatabase(), subject, payer).catch(() => undefined);
  }
  return c.json(
    { success: true, data: view(subject, true, input.data.current) },
    reusable ? 200 : 202
  );
});
