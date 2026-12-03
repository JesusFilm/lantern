-- Run locally with psql against your authorized read-only Lantern connection.
-- psql -XqAt -v ON_ERROR_STOP=1 -v member_email='your@email' -f export-my-weekly-goals.sql > weekly-goals.json
-- One JSON array with your current plan per week in your active department.
-- Set PGOPTIONS='-c search_path=lantern' if the connection uses a different default schema.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
WITH member AS (
  SELECT u.id, m.department_id
  FROM users u JOIN memberships m ON m.user_id=u.id AND m.deleted_at IS NULL
  JOIN departments d ON d.id=m.department_id AND d.deleted_at IS NULL
  WHERE lower(u.email)=lower(:'member_email')
), weeks AS (
  SELECT DISTINCT ON (p.week_start) p.week_start, p.goals
  FROM weekly_plans p JOIN member m ON p.user_id=m.id AND p.department_id=m.department_id
  WHERE (SELECT count(*) FROM member)=1
  ORDER BY p.week_start DESC, p.version DESC
), posted AS (
  SELECT DISTINCT ON (u.update_date) u.week_start, u.update_date, u.goal_statuses
  FROM daily_updates u JOIN member m ON u.user_id=m.id AND u.department_id=m.department_id
  ORDER BY u.update_date,u.created_at DESC,u.id DESC
)
SELECT coalesce(jsonb_agg(jsonb_build_object(
  'week',w.week_start,'title',g->>'text','description',coalesce(g->>'description',''),
  'visibility',coalesce(g->>'visibility','team'),'completed',coalesce((g->>'completed')::boolean,false),
  'reports',coalesce((SELECT jsonb_agg(jsonb_build_object('date',p.update_date,'status',s->>'status') ORDER BY p.update_date)
    FROM posted p CROSS JOIN LATERAL jsonb_array_elements(p.goal_statuses) s
    WHERE p.week_start=w.week_start AND s->>'goalId'=g->>'id'),'[]'::jsonb)
) ORDER BY w.week_start,ord),'[]'::jsonb)
FROM weeks w CROSS JOIN LATERAL jsonb_array_elements(w.goals) WITH ORDINALITY entries(g,ord);
COMMIT;
