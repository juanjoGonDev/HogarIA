import { Hono } from 'hono';
import type { AppEnv } from '../types/hono-env.js';
import { getDatabase } from '../config/database.js';
import { authMiddleware } from '../middleware/auth.middleware.js';
import {
  permissionDenied,
  requirePermission
} from '../middleware/household-permission.middleware.js';
import { PRODUCT_SCAN_RESPONSE_FORMAT } from '../schemas/ai-generated-output.schema.js';
import {
  pendingActionsQuerySchema,
  resolvePendingActionsSchema
} from '../schemas/pending-actions.schema.js';
import { productScanAnswerSchema } from '../schemas/product-catalog.schema.js';
import { AiCallError, callAI, extractJsonObject } from '../utils/ai-client.js';
import {
  countPendingActions,
  countPendingByKind,
  editAction,
  findAction,
  isActionKnown,
  listActions,
  proposeAction,
  refreshDerivedActions,
  resolveActions
} from '../utils/pending-actions.js';
import { dropFinishedPlans } from '../utils/plan-actions.js';
import { hasHouseholdPermission } from '../utils/household-permissions.js';
import { listProductNames, unclassifiedNames } from '../utils/product-catalog.js';
import { buildProductScanPrompt } from '../utils/product-prompt.js';

const SCAN_BATCH = 60;

export const pendingActionsRoutes = new Hono<AppEnv>();
pendingActionsRoutes.use('*', authMiddleware);
// Each action is filtered by its own permission; this only turns away who could not see any.
pendingActionsRoutes.use('*', async (c, next): Promise<Response | void> => {
  const allows = (permission: 'pantry.view' | 'pantry.edit' | 'calendar.edit') =>
    hasHouseholdPermission(getDatabase(), c.get('userId'), permission);
  const pantry = c.req.method === 'GET' ? 'pantry.view' : 'pantry.edit';
  if (!allows(pantry) && !allows('calendar.edit')) return permissionDenied(c);
  await next();
});
pendingActionsRoutes.use('/scan-products', requirePermission('pantry.edit'));

pendingActionsRoutes.get('/', (c) => {
  const { state, kind, limit, offset } = pendingActionsQuerySchema.parse(c.req.query());
  const db = getDatabase();
  const userId = c.get('userId');
  refreshDerivedActions(db, userId);
  dropFinishedPlans(db, userId);
  return c.json({
    success: true,
    data: {
      ...listActions(db, userId, { resolved: state === 'resolved', kind, limit, offset }),
      kinds: countPendingByKind(db, userId),
      pending: countPendingActions(db, userId)
    }
  });
});

pendingActionsRoutes.get('/:id', (c) => {
  const action = findAction(getDatabase(), c.get('userId'), c.req.param('id'));
  if (!action) return c.json({ success: false, error: 'ACTION_NOT_FOUND' }, 404);
  c.header('Cache-Control', 'no-store');
  return c.json({ success: true, data: action });
});

pendingActionsRoutes.post('/resolve', async (c) => {
  const { ids, decision } = resolvePendingActionsSchema.parse(await c.req.json());
  const db = getDatabase();
  const userId = c.get('userId');
  const resolved = resolveActions(db, userId, ids, decision);
  return c.json({ success: true, data: { resolved, pending: countPendingActions(db, userId) } });
});

/** Classifies one batch of stored names. The caller repeats while there is progress and names remain. */
pendingActionsRoutes.post('/scan-products', async (c) => {
  const db = getDatabase();
  const userId = c.get('userId');
  const unread = () =>
    unclassifiedNames(db, userId).filter(
      (payload) => !isActionKnown(db, userId, 'product_link', payload)
    );
  const waiting = unread();
  const articles = waiting.slice(0, SCAN_BATCH);
  if (articles.length === 0) return c.json({ success: true, data: { proposed: 0, remaining: 0 } });

  const { system, user } = buildProductScanPrompt({
    articles,
    known: listProductNames(db, userId),
    language: c.get('appLanguage') === 'en' ? 'en' : 'es'
  });
  let answer;
  try {
    const raw = await callAI(
      userId,
      [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ],
      db,
      PRODUCT_SCAN_RESPONSE_FORMAT,
      'product_scan'
    );
    answer = productScanAnswerSchema.safeParse(extractJsonObject(raw));
  } catch (error) {
    if (!(error instanceof AiCallError)) throw error;
    const status = error.code === 'NO_CONFIG' ? 409 : error.code === 'BAD_JSON' ? 422 : 502;
    return c.json({ success: false, error: error.code, message: error.message }, status);
  }
  if (!answer.success) return c.json({ success: false, error: 'BAD_JSON' }, 422);

  let proposed = 0;
  for (const { id, ...product } of answer.data.products) {
    const article = articles[id - 1];
    if (!article) continue;
    const payload = { ...product, ...article };
    if (proposeAction(db, userId, { kind: 'product_link', payload, source: 'scan' })) proposed += 1;
  }
  return c.json({ success: true, data: { proposed, remaining: unread().length } });
});

pendingActionsRoutes.patch('/:id', async (c) => {
  const db = getDatabase();
  const userId = c.get('userId');
  const action = findAction(db, userId, c.req.param('id'));
  if (!action) return c.json({ success: false, error: 'ACTION_NOT_FOUND' }, 404);
  if (action.status !== 'pending') {
    return c.json({ success: false, error: 'ACTION_ALREADY_RESOLVED' }, 409);
  }
  const edited = editAction(db, userId, action, await c.req.json());
  if (!edited) return c.json({ success: false, error: 'INVALID_PROPOSAL' }, 422);
  return c.json({ success: true, data: edited });
});
