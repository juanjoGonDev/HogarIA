import type { getDatabase } from '../config/database.js';
import { readActiveHouseholdId } from './household-context.js';

type Database = ReturnType<typeof getDatabase>;

export type HouseholdPermission =
  | 'pantry.view'
  | 'pantry.edit'
  | 'recipes.view'
  | 'recipes.create'
  | 'recipes.generateAI'
  | 'calendar.view'
  | 'calendar.edit'
  | 'members.invite'
  | 'members.kick';

export function defaultPermissions(role: string) {
  // Default permissions by role. Granular flags allow fine-tuning later.
  if (role === 'admin') {
    return {
      pantry: { view: true, edit: true, manage: true },
      recipes: { view: true, create: true, edit: true, delete: true, generateAI: true },
      calendar: { view: true, edit: true },
      members: { invite: true, kick: true, manageRoles: true },
      settings: true
    };
  }
  if (role === 'child') {
    return {
      pantry: { view: true, edit: false, manage: false },
      recipes: { view: true, create: false, edit: false, delete: false, generateAI: false },
      calendar: { view: true, edit: false },
      members: { invite: false, kick: false, manageRoles: false },
      settings: false
    };
  }
  // member
  return {
    pantry: { view: true, edit: true, manage: false },
    recipes: { view: true, create: true, edit: false, delete: false, generateAI: true },
    calendar: { view: true, edit: true },
    members: { invite: false, kick: false, manageRoles: false },
    settings: false
  };
}

/** What the household set for this person; anything it never set follows the role's default. */
export function membershipAllows(
  membership: { role: string; permissions: string | null },
  permission: HouseholdPermission
): boolean {
  const [area, action] = permission.split('.');
  const read = (source: unknown): unknown =>
    (source as Record<string, Record<string, unknown> | undefined> | null)?.[area]?.[action];
  try {
    const stored = read(JSON.parse(membership.permissions ?? '{}'));
    return typeof stored === 'boolean'
      ? stored
      : read(defaultPermissions(membership.role)) === true;
  } catch {
    return false;
  }
}

/** Without a household everything is personal, so nothing is restricted. */
export function hasHouseholdPermission(
  db: Database,
  userId: string,
  permission: HouseholdPermission,
  householdId: string | null = readActiveHouseholdId(db, userId)
): boolean {
  if (!householdId) return true;
  const membership = db
    .prepare(
      `SELECT role, permissions FROM household_members
        WHERE household_id = ? AND user_id = ? AND is_active = 1`
    )
    .get(householdId, userId) as { role: string; permissions: string | null } | undefined;
  return membership !== undefined && membershipAllows(membership, permission);
}
