import type { PoolClient } from 'pg';
import type { GoalStatus } from '../shared/weekly.js';

export async function finalGoalStatuses(client: PoolClient, userId: string, department: string, week: string): Promise<Partial<Record<string, GoalStatus>>> {
  // Daily entries may be partial, even on the same day. Only the owner's most recent
  // explicit status for each goal determines eligibility. Draft bodies never leave storage.
  const result = await client.query<{ id: string; status: GoalStatus }>(`
    SELECT DISTINCT ON (flag->>'goalId') flag->>'goalId' AS id, flag->>'status' AS status
    FROM (
      SELECT update_date,created_at,id,goal_statuses FROM daily_updates WHERE user_id=$1 AND department_id=$2 AND week_start=$3
      UNION ALL
      SELECT update_date,created_at,id,goal_statuses FROM daily_update_drafts WHERE user_id=$1 AND department_id=$2 AND week_start=$3
    ) revisions CROSS JOIN LATERAL jsonb_array_elements(goal_statuses) flag
    ORDER BY flag->>'goalId',update_date DESC,created_at DESC,revisions.id DESC`, [userId, department, week]);
  return Object.fromEntries(result.rows.map(row => [row.id, row.status]));
}
