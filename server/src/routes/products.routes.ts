import { Hono } from 'hono';
import type { AppEnv } from '../types/hono-env.js';
import { getDatabase } from '../config/database.js';
import { authMiddleware } from '../middleware/auth.middleware.js';
import { requirePermission } from '../middleware/household-permission.middleware.js';
import { productLinkSchema, productNameSchema } from '../schemas/product-catalog.schema.js';
import {
  linkProductName,
  listProductNames,
  priceComparer,
  unlinkProductName
} from '../utils/product-catalog.js';

export const productsRoutes = new Hono<AppEnv>();
productsRoutes.use('*', authMiddleware);
productsRoutes.use('*', requirePermission('pantry.view', 'pantry.edit'));

productsRoutes.get('/', (c) =>
  c.json({ success: true, data: listProductNames(getDatabase(), c.get('userId')) })
);

productsRoutes.get('/compare', (c) => {
  const { name } = productNameSchema.parse(c.req.query());
  return c.json({ success: true, data: priceComparer(getDatabase(), c.get('userId'))(name) });
});

productsRoutes.put('/link', async (c) => {
  const link = productLinkSchema.parse(await c.req.json());
  const db = getDatabase();
  linkProductName(db, c.get('userId'), link);
  return c.json({ success: true, data: priceComparer(db, c.get('userId'))(link.name) });
});

productsRoutes.delete('/link', (c) => {
  const { name, store } = productNameSchema.parse(c.req.query());
  const removed = unlinkProductName(getDatabase(), c.get('userId'), name, store);
  return c.json({ success: removed }, removed ? 200 : 404);
});
