import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import { weeklyLinkDraft, type WeeklyGoal } from '../shared/weekly.js';
import { previousMonday } from './week-date.js';
import { finalGoalStatuses } from './weekly-goal-statuses.js';

interface GoalMatch { sourceId: string; targetId: string }

function sameWork(a: WeeklyGoal, b: WeeklyGoal) {
  return a.text === b.text && (a.description ?? '') === (b.description ?? '')
    && (a.visibility ?? 'team') === (b.visibility ?? 'team')
    && isDeepStrictEqual(a.links.map(weeklyLinkDraft), b.links.map(weeklyLinkDraft));
}

export async function unfinishedGoals(client: PoolClient, userId: string, department: string, week: string) {
  const previous = previousMonday(week);
  const plan = await client.query<{ goals: WeeklyGoal[] }>(`SELECT goals FROM weekly_plans
    WHERE user_id=$1 AND department_id=$2 AND week_start=$3 ORDER BY version DESC LIMIT 1`, [userId, department, previous]);
  if (!plan.rows.length) return [];
  const statuses = await finalGoalStatuses(client, userId, department, previous);
  return plan.rows[0]!.goals.filter(goal => {
    const status = statuses[goal.id];
    return status ? status !== 'done' : !goal.completed;
  });
}

export async function matchGoals(client: PoolClient, userId: string, department: string, week: string, source: WeeklyGoal[], destination: WeeklyGoal[]) {
  const previous = await client.query<GoalMatch>(`SELECT source_goal_id AS "sourceId", target_goal_id AS "targetId"
    FROM weekly_goal_carryovers WHERE user_id=$1 AND department_id=$2 AND week_start=$3`, [userId, department, week]);
  const matchedSources = new Set(previous.rows.map(match => match.sourceId));
  const matchedTargets = new Set(previous.rows.map(match => match.targetId));
  const matches: GoalMatch[] = [];
  const copies: WeeklyGoal[] = [];
  for (const goal of source) {
    if (matchedSources.has(goal.id)) continue;
    const manual = destination.find(existing => !matchedTargets.has(existing.id) && sameWork(existing, goal));
    const targetId = manual?.id ?? randomUUID();
    if (!manual) {
      const { completed, ...content } = goal;
      copies.push({ ...content, id: targetId });
    }
    matchedTargets.add(targetId);
    matches.push({ sourceId: goal.id, targetId });
  }
  return { matches, copies };
}

export async function saveMatches(client: PoolClient, userId: string, department: string, week: string, version: number, matches: GoalMatch[]) {
  await client.query(`INSERT INTO weekly_goal_carryovers(user_id,department_id,week_start,plan_version,source_goal_id,target_goal_id)
    SELECT $1,$2,$3,$4,source,target FROM unnest($5::text[], $6::text[]) AS matches(source,target)`,
    [userId, department, week, version, matches.map(match => match.sourceId), matches.map(match => match.targetId)]);
}
