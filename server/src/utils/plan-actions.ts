import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { getDatabase } from '../config/database.js';
import { householdTaskOccurrencesSchema } from '../schemas/household-task.schema.js';
import { ownerScope } from './household-scope.js';

/** A week the server planned on its own, waiting in the inbox for someone to confirm it. */

type Database = ReturnType<typeof getDatabase>;

export const PLAN_KINDS = ['household_meals', 'household_tasks'] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];

const proposalShape = { proposalId: z.string().min(1), weekStart: z.string().min(1) };

export const planMealsSchema = z.object({
  ...proposalShape,
  /** Whose recipe library the proposal was made from. */
  authorId: z.string().min(1),
  participants: z.array(z.any()),
  recipes: z.array(z.any()),
  events: z.array(z.any())
});
export const planTasksSchema = z.object({
  ...proposalShape,
  tasks: householdTaskOccurrencesSchema
});

export type PlanProposal = z.infer<typeof planMealsSchema> | z.infer<typeof planTasksSchema>;

export const planActionSummary = (proposal: PlanProposal) => ({
  weekStart: proposal.weekStart,
  count: 'tasks' in proposal ? proposal.tasks.length : proposal.events.length
});

/** A newer plan replaces the one nobody answered. */
export function proposePlan(
  db: Database,
  householdId: string,
  kind: PlanKind,
  proposal: PlanProposal
): void {
  db.prepare(
    "DELETE FROM pending_actions WHERE household_id = ? AND kind = ? AND status = 'pending'"
  ).run(householdId, kind);
  db.prepare(
    `INSERT INTO pending_actions (id, household_id, kind, dedupe_key, payload, source)
     VALUES (?, ?, ?, ?, ?, 'automation')`
  ).run(nanoid(), householdId, kind, proposal.proposalId, JSON.stringify(proposal));
}

export function acceptPlan(
  db: Database,
  userId: string,
  householdId: string,
  kind: PlanKind,
  proposalId: string
): void {
  db.prepare(
    `UPDATE pending_actions
        SET status = 'accepted', resolved_by = ?, resolved_at = CURRENT_TIMESTAMP
      WHERE household_id = ? AND kind = ? AND dedupe_key = ? AND status <> 'accepted'`
  ).run(userId, householdId, kind, proposalId);
}

/** The person whose recipes a stored meal plan uses, so anyone in the home can confirm it. */
export function planAuthor(
  db: Database,
  householdId: string,
  proposalId: string
): string | undefined {
  return db
    .prepare(
      `SELECT json_extract(payload, '$.authorId') FROM pending_actions
        WHERE household_id = ? AND kind = 'household_meals' AND dedupe_key = ?`
    )
    .pluck()
    .get(householdId, proposalId) as string | undefined;
}

/** Once its week is over there is nothing left to confirm. */
export function dropFinishedPlans(db: Database, userId: string): void {
  const scope = ownerScope(db, userId);
  db.prepare(
    `DELETE FROM pending_actions
      WHERE status = 'pending' AND kind IN (SELECT value FROM json_each(?)) AND ${scope.clause}
        AND date(json_extract(payload, '$.weekStart'), '+7 days') <= date('now')`
  ).run(JSON.stringify(PLAN_KINDS), ...scope.params);
}
