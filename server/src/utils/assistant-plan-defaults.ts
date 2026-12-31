import type Database from 'better-sqlite3';
import type { AssistantActionPlanCandidate } from '../schemas/ai-assistant.schema.js';
import {
  assistantPantryIngredientScope,
  comparablePantryIngredientName
} from './assistant-pantry-ingredient-scope.js';
import { assistantShoppingListScope } from './assistant-shopping-list-scope.js';
import { readHouseholdPlan } from './household-plan.store.js';
import { PROTECTED_PANTRY_KEY, findCategoryByNameOrKey } from './pantry-categories.js';
import { catalogCategoryOf } from './pantry-stock.js';
import { convertPantryQuantity } from './pantry-unit.js';
import { productKeyOf } from './product-key.js';

const MAX_ACTIONS = 8;

type Action = AssistantActionPlanCandidate['actions'][number];
type PantryRow = { name: string; quantity: number; unit: string };
type Prepared = { candidate: AssistantActionPlanCandidate; questions: Map<number, string> };

/** Fills in what the home already knows, so the person is asked only when there is a real doubt. */
export function applyAssistantPlanDefaults(
  db: Database.Database,
  userId: string,
  householdId: string | null | undefined,
  candidate: AssistantActionPlanCandidate,
  newListName: string
): Prepared {
  if (householdId === undefined) return { candidate, questions: new Map() };
  const withLists = chooseShoppingList(db, userId, householdId, candidate, newListName);
  const questions = withLists.questions;
  const actions = withLists.candidate.actions.map((action, index) => {
    const resolved = resolveAction(db, userId, householdId, action);
    if (typeof resolved !== 'string') return resolved;
    questions.set(index, resolved);
    return action;
  });
  return { candidate: { ...withLists.candidate, actions }, questions };
}

function resolveAction(
  db: Database.Database,
  userId: string,
  householdId: string | null,
  action: Action
): Action | string {
  const categoryKey = (value: string | null) =>
    value ? (findCategoryByNameOrKey(db, { userId, householdId }, value)?.key ?? null) : null;

  switch (action.kind) {
    case 'pantry.add_ingredient': {
      const { name, category } = action.payload;
      return {
        ...action,
        payload: {
          ...action.payload,
          category:
            categoryKey(category) ?? categoryKey(catalogCategoryOf(name)) ?? PROTECTED_PANTRY_KEY
        }
      };
    }
    case 'shopping.add_item':
      return {
        ...action,
        payload: { ...action.payload, category: categoryKey(action.payload.category) }
      };
    case 'pantry.update_ingredient':
      return resolvePantryChange(db, userId, householdId, action, categoryKey);
    case 'household.create_task':
      return resolveTask(db, householdId, action);
    default:
      return action;
  }
}

function resolveTask(
  db: Database.Database,
  householdId: string | null,
  action: Extract<Action, { kind: 'household.create_task' }>
): Action | string {
  if (!householdId) return action;
  const { spaceName, assignedMemberName } = action.payload;
  const same = (left: string, right: string) =>
    comparablePantryIngredientName(left) === comparablePantryIngredientName(right);
  if (assignedMemberName) {
    const members = db
      .prepare(
        `SELECT u.name FROM household_members hm JOIN users u ON u.id = hm.user_id
          WHERE hm.household_id = ? AND hm.is_active = 1`
      )
      .all(householdId) as Array<{ name: string }>;
    if (members.filter(({ name }) => same(name, assignedMemberName)).length !== 1) {
      return `No encontré a «${assignedMemberName}» en el hogar. ¿Quién se encarga de «${action.payload.title}»?`;
    }
  }
  const spaces =
    readHouseholdPlan(db, householdId).plan?.floors.flatMap((floor) => floor.spaces) ?? [];
  const known =
    spaceName !== null && spaces.filter((space) => same(space.label, spaceName)).length === 1;
  return { ...action, payload: { ...action.payload, spaceName: known ? spaceName : null } };
}

function chooseShoppingList(
  db: Database.Database,
  userId: string,
  householdId: string | null,
  candidate: AssistantActionPlanCandidate,
  newListName: string
): Prepared {
  const questions = new Map<number, string>();
  const needsList = (action: Action) =>
    (action.kind === 'shopping.add_item' || action.kind === 'shopping.update_item') &&
    action.payload.listName === null;
  if (
    !candidate.actions.some(
      (action) => action.kind === 'shopping.add_item' || action.kind === 'shopping.update_item'
    )
  ) {
    return { candidate, questions };
  }

  const scope = assistantShoppingListScope(userId, householdId);
  const lists = db
    .prepare(`SELECT name FROM shopping_lists WHERE ${scope.clause} AND status = 'active'`)
    .all(...scope.params) as Array<{ name: string }>;
  const planned = candidate.actions.flatMap((action, index) =>
    action.kind === 'shopping.create_list' ? [{ name: action.payload.name, index }] : []
  );

  candidate.actions.forEach((action, index) => {
    if (action.kind !== 'shopping.add_item' || action.payload.listName === null) return;
    const wanted = comparablePantryIngredientName(action.payload.listName);
    const matches = [...lists, ...planned].filter(
      ({ name }) => comparablePantryIngredientName(name) === wanted
    ).length;
    if (matches === 1) return;
    questions.set(
      index,
      matches === 0
        ? `No encontré una lista activa «${action.payload.listName}». Revisa el nombre.`
        : `Encontré más de una lista activa «${action.payload.listName}». Indica cuál quieres usar.`
    );
  });
  if (!candidate.actions.some(needsList)) return { candidate, questions };

  const useList = (name: string, createdBy: number | null, actions = candidate.actions) =>
    actions.map((action) =>
      needsList(action)
        ? ({
            ...action,
            payload: { ...action.payload, listName: name },
            dependsOn:
              createdBy === null ? action.dependsOn : [...new Set([...action.dependsOn, createdBy])]
          } as Action)
        : action
    );

  if (planned.length === 1) {
    const { name, index: createdBy } = planned[0]!;
    const usable = candidate.actions.every(
      (action, index) => !needsList(action) || index > createdBy
    );
    if (usable)
      return { candidate: { ...candidate, actions: useList(name, createdBy) }, questions };
  }
  if (planned.length === 0 && lists.length === 1) {
    return { candidate: { ...candidate, actions: useList(lists[0]!.name, null) }, questions };
  }
  const onlyAdds = candidate.actions.every(
    (action) => !needsList(action) || action.kind === 'shopping.add_item'
  );
  if (
    planned.length === 0 &&
    lists.length === 0 &&
    onlyAdds &&
    candidate.actions.length < MAX_ACTIONS
  ) {
    const shifted = candidate.actions.map((action) => ({
      ...action,
      dependsOn: action.dependsOn.map((dependency) => dependency + 1)
    })) as Action[];
    return {
      candidate: {
        ...candidate,
        actions: [
          {
            kind: 'shopping.create_list',
            title: newListName,
            summary: newListName,
            payload: { name: newListName, store: null },
            dependsOn: [],
            warnings: []
          },
          ...useList(newListName, 0, shifted)
        ]
      },
      questions
    };
  }

  const names = [...lists, ...planned].map(({ name }) => `«${name}»`).join(', ');
  candidate.actions.forEach((action, index) => {
    if (!needsList(action)) return;
    questions.set(
      index,
      names
        ? `¿En qué lista: ${names}?`
        : 'No tienes ninguna lista de la compra activa. Pide que se cree una primero.'
    );
  });
  return { candidate, questions };
}

function resolvePantryChange(
  db: Database.Database,
  userId: string,
  householdId: string | null,
  action: Extract<Action, { kind: 'pantry.update_ingredient' }>,
  categoryKey: (value: string | null) => string | null
): Action | string {
  const scope = assistantPantryIngredientScope(userId, householdId);
  const rows = db
    .prepare(`SELECT name, quantity, unit FROM ingredients WHERE ${scope.clause}`)
    .all(...scope.params) as PantryRow[];
  const { targetName } = action.payload;
  const { adjust, ...changes } = action.payload.changes;
  if (changes.setCategory && changes.category !== null) {
    const key = categoryKey(changes.category);
    if (!key) return `No encontré la categoría «${changes.category}» en tu despensa. ¿Cuál uso?`;
    changes.category = key;
  }
  const exact = rows.filter(
    (row) => comparablePantryIngredientName(row.name) === comparablePantryIngredientName(targetName)
  );
  const matches = exact.length
    ? exact
    : rows.filter((row) => productKeyOf(row.name) === productKeyOf(targetName));
  if (matches.length !== 1) {
    // The shared target check explains missing and ambiguous names.
    return { ...action, payload: { targetName, changes } };
  }

  const row = matches[0]!;
  if (!adjust) return { ...action, payload: { targetName: row.name, changes } };
  const amount = convertPantryQuantity(
    adjust.amount,
    adjust.unit ?? changes.unit ?? row.unit,
    row.unit
  );
  if (amount === null) {
    return `«${row.name}» se cuenta en otra unidad (${row.unit}). ¿Qué cantidad te queda?`;
  }
  return {
    ...action,
    payload: {
      targetName: row.name,
      changes: {
        ...changes,
        quantity: Math.max(0, Number((Number(row.quantity) + amount).toFixed(6))),
        setQuantity: true,
        unit: null,
        setUnit: false
      }
    }
  };
}
