import type { getDatabase } from '../config/database.js';
import { readActiveHouseholdId } from './household-context.js';

type Database = ReturnType<typeof getDatabase>;

export type HouseholdPermission =
  | 'pantry.view'
  | 'pantry.edit'
  | 'recipes.view'
  | 'recipes.create'
  | 'recipes.edit'
  | 'recipes.delete'
  | 'recipes.generateAI'
  | 'calendar.view'
  | 'calendar.edit'
  | 'members.invite'
  | 'members.kick';

export function defaultPermissions(role: string) {
  // Default permissions by role. Granular flags allow fine-tuning later.
  if (role === 'admin') {
    return {
      pantry: { view: true, edit: true },
      recipes: { view: true, create: true, edit: true, delete: true, generateAI: true },
      calendar: { view: true, edit: true },
      members: { invite: true, kick: true },
      settings: true
    };
  }
  if (role === 'child') {
    return {
      pantry: { view: true, edit: false },
      recipes: { view: true, create: false, edit: false, delete: false, generateAI: false },
      calendar: { view: true, edit: false },
      members: { invite: false, kick: false },
      settings: false
    };
  }
  // member
  return {
    pantry: { view: true, edit: true },
    recipes: { view: true, create: true, edit: true, delete: true, generateAI: true },
    calendar: { view: true, edit: true },
    members: { invite: false, kick: false },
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

/** Drops the switches that no longer exist, which a client still open from before may send. */
export function withoutRetiredPermissions(permissions: Record<string, any>) {
  const current = structuredClone(permissions);
  delete current.pantry?.manage;
  delete current.members?.manageRoles;
  return current;
}

/**
 * Members were stored with `recipes.edit` and `recipes.delete` off while both did nothing. Rows from
 * that time still carry `pantry.manage`; dropping it is what keeps this from running twice on a row.
 */
export function enableOwnRecipePermissions(db: Database): void {
  db.exec(`
    UPDATE household_members
       SET permissions = json_remove(
             CASE WHEN role = 'member'
               THEN json_set(permissions, '$.recipes.edit', json('true'), '$.recipes.delete', json('true'))
               ELSE permissions END,
             '$.pantry.manage', '$.members.manageRoles')
     WHERE CASE WHEN json_valid(permissions)
             THEN json_type(permissions, '$.pantry.manage') END IS NOT NULL
  `);
}
