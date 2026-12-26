import type { AIGuestPreferences, AIRecipeResponse } from '../../shared/models/ai-config.model';

export interface WeeklyPlanProposalMeal {
  name: string;
  ingredients: string[];
  time: number;
  recipe?: AIRecipeResponse;
}

export interface WeeklyPlanProposalDay {
  date: string;
  meals: Record<string, WeeklyPlanProposalMeal>;
  totalCalories: number;
}

export interface WeeklyPlanProposal {
  days: WeeklyPlanProposalDay[];
  shoppingList: string[];
}

export interface WeeklyPlanningSession {
  version: 1;
  householdId: string;
  tab: 'plan' | 'list';
  step: 1 | 2 | 3;
  weekStart: string;
  planStartDate?: string;
  planEndDate?: string;
  selectedProposalMealIds?: string[];
  goalTypes: string[];
  caloriesTarget: number | null;
  customInstructions: string;
  mealTypes: string[];
  householdMemberIds: string[];
  guests: AIGuestPreferences[];
  proposal: WeeklyPlanProposal | null;
  selectedMealIds: string[];
  feedback: string;
}

const STATE_KEY = 'hogaria.weekly-planning.v1';

function stateKey(householdId: string): string {
  return `${STATE_KEY}:${encodeURIComponent(householdId)}`;
}

function sessionStorageOrNull(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function validProposal(value: unknown): value is WeeklyPlanProposal {
  return (
    value === null ||
    (isRecord(value) && Array.isArray(value['days']) && Array.isArray(value['shoppingList']))
  );
}

function validSession(value: unknown): value is WeeklyPlanningSession {
  if (!isRecord(value)) return false;
  return (
    value['version'] === 1 &&
    typeof value['householdId'] === 'string' &&
    (value['tab'] === 'plan' || value['tab'] === 'list') &&
    (value['step'] === 1 || value['step'] === 2 || value['step'] === 3) &&
    typeof value['weekStart'] === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value['weekStart']) &&
    (value['planStartDate'] === undefined ||
      (typeof value['planStartDate'] === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(value['planStartDate']))) &&
    (value['planEndDate'] === undefined ||
      (typeof value['planEndDate'] === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(value['planEndDate']))) &&
    (value['selectedProposalMealIds'] === undefined ||
      Array.isArray(value['selectedProposalMealIds'])) &&
    Array.isArray(value['goalTypes']) &&
    (value['caloriesTarget'] === null || typeof value['caloriesTarget'] === 'number') &&
    typeof value['customInstructions'] === 'string' &&
    Array.isArray(value['mealTypes']) &&
    Array.isArray(value['householdMemberIds']) &&
    Array.isArray(value['guests']) &&
    validProposal(value['proposal']) &&
    Array.isArray(value['selectedMealIds']) &&
    typeof value['feedback'] === 'string'
  );
}

export function readWeeklyPlanningState(
  householdId: string,
  storage: Pick<Storage, 'getItem'> | null = sessionStorageOrNull()
): WeeklyPlanningSession | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(stateKey(householdId)) ?? storage.getItem(STATE_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    return validSession(value) && value['householdId'] === householdId ? value : null;
  } catch {
    return null;
  }
}

export function saveWeeklyPlanningState(
  state: WeeklyPlanningSession,
  storage: Pick<Storage, 'setItem'> | null = sessionStorageOrNull()
): void {
  if (!storage) return;
  try {
    storage.setItem(stateKey(state.householdId), JSON.stringify(state));
  } catch {
    // Browser storage can be unavailable/full; planning itself must remain usable in memory.
  }
}

export function clearWeeklyPlanningState(
  householdId?: string,
  storage: Pick<Storage, 'removeItem'> | null = sessionStorageOrNull()
): void {
  try {
    if (householdId) storage?.removeItem(stateKey(householdId));
    else storage?.removeItem(STATE_KEY);
  } catch {
    // No-op when browser storage is unavailable.
  }
}
