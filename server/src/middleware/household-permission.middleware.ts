import type { Context, Next } from 'hono';
import { getDatabase } from '../config/database.js';
import type { AppEnv } from '../types/hono-env.js';
import {
  hasHouseholdPermission,
  type HouseholdPermission
} from '../utils/household-permissions.js';

export function permissionDenied(c: Context) {
  return c.json({ success: false, code: 'PERMISSION_DENIED' }, 403);
}

/** Runs after authentication. With two permissions, the second one covers everything but reads. */
export function requirePermission(read: HouseholdPermission, write: HouseholdPermission = read) {
  return async (c: Context<AppEnv>, next: Next): Promise<Response | void> => {
    const isRead = c.req.method === 'GET' || c.req.method === 'HEAD';
    if (!hasHouseholdPermission(getDatabase(), c.get('userId'), isRead ? read : write)) {
      return permissionDenied(c);
    }
    await next();
  };
}
