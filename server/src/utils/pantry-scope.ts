import { getDatabase } from '../config/database.js';
import { activeHouseholdId } from './household-context.js';

export function getUserScope(userId: string, householdSnapshot?: string | null) {
  const db = getDatabase();
  const householdId =
    householdSnapshot === undefined ? activeHouseholdId(db, userId) : householdSnapshot;
  const household = householdId
    ? (db.prepare('SELECT shared_pantry FROM households WHERE id = ?').get(householdId) as
        { shared_pantry: number } | undefined)
    : undefined;

  if (householdId && household?.shared_pantry) {
    return {
      householdId,
      userClause: '(household_id = ? OR (household_id IS NULL AND user_id = ?))',
      userParams: [householdId, userId],
      memberClause: '(household_id = ? OR (household_id IS NULL AND user_id = ?))',
      memberParams: [householdId, userId]
    };
  }
  if (householdId) {
    return {
      householdId,
      userClause: '((household_id = ? AND user_id = ?) OR (household_id IS NULL AND user_id = ?))',
      userParams: [householdId, userId, userId],
      memberClause:
        '((household_id = ? AND user_id = ?) OR (household_id IS NULL AND user_id = ?))',
      memberParams: [householdId, userId, userId]
    };
  }
  return {
    householdId: null,
    userClause: '(household_id IS NULL AND user_id = ?)',
    userParams: [userId],
    memberClause: '(household_id IS NULL AND user_id = ?)',
    memberParams: [userId]
  };
}
