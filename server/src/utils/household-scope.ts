import type { getDatabase } from '../config/database.js';
import { readActiveHouseholdId } from './household-context.js';

type Database = ReturnType<typeof getDatabase>;

export interface OwnerScope {
  /** Rows of the active home, plus the personal ones written before joining it. */
  clause: string;
  params: [string | null, string];
  /** What a new row stores: it belongs to the home or, without one, to the person. */
  owner: { householdId: string | null; userId: string | null };
}

/** For tables where exactly one of household_id and user_id is set. */
export function ownerScope(
  db: Database,
  userId: string,
  householdId: string | null = readActiveHouseholdId(db, userId)
): OwnerScope {
  return {
    clause: '(household_id = ? OR user_id = ?)',
    params: [householdId, userId],
    owner: { householdId, userId: householdId ? null : userId }
  };
}
