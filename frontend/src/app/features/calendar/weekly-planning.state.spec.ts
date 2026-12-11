import {
  clearWeeklyPlanningState,
  readWeeklyPlanningState,
  saveWeeklyPlanningState
} from './weekly-planning.state';
import type { WeeklyPlanningSession } from './weekly-planning.state';

class MemoryStorage implements Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  private values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

const session: WeeklyPlanningSession = {
  version: 1,
  householdId: 'home-a',
  tab: 'plan',
  step: 2,
  weekStart: '2026-11-30',
  goalTypes: ['balanced'],
  caloriesTarget: 1900,
  customInstructions: '',
  mealTypes: ['lunch'],
  householdMemberIds: ['member-a'],
  guests: [],
  proposal: { days: [], shoppingList: [] },
  selectedMealIds: [],
  feedback: ''
};

describe('weekly planning session persistence', () => {
  it('restores the last step and proposal only for the same household', () => {
    const storage = new MemoryStorage();
    saveWeeklyPlanningState(session, storage);

    expect(readWeeklyPlanningState('home-a', storage)).toEqual(session);
    expect(readWeeklyPlanningState('home-b', storage)).toBeNull();
  });

  it('discards malformed state and can clear a saved workflow', () => {
    const storage = new MemoryStorage();
    storage.setItem('hogaria.weekly-planning.v1', '{');
    expect(readWeeklyPlanningState('home-a', storage)).toBeNull();

    saveWeeklyPlanningState(session, storage);
    clearWeeklyPlanningState('home-a', storage);
    expect(readWeeklyPlanningState('home-a', storage)).toBeNull();
  });

  it('keeps each household workflow isolated when switching homes', () => {
    const storage = new MemoryStorage();
    const otherHome = { ...session, householdId: 'home-b', customInstructions: 'Sin pescado' };
    saveWeeklyPlanningState(session, storage);
    saveWeeklyPlanningState(otherHome, storage);

    expect(readWeeklyPlanningState('home-a', storage)).toEqual(session);
    expect(readWeeklyPlanningState('home-b', storage)).toEqual(otherHome);

    clearWeeklyPlanningState('home-a', storage);
    expect(readWeeklyPlanningState('home-a', storage)).toBeNull();
    expect(readWeeklyPlanningState('home-b', storage)).toEqual(otherHome);
  });
});
