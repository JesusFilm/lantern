-- Replace you@example.com with your Lantern sign-in email, then run the whole query.
WITH member AS (
  SELECT u.id, m.department_id
  FROM lantern.users u
  JOIN lantern.memberships m ON m.user_id = u.id AND m.deleted_at IS NULL
  JOIN lantern.departments d ON d.id = m.department_id AND d.deleted_at IS NULL
  WHERE lower(u.email) = lower('you@example.com')
), plans AS (
  SELECT DISTINCT ON (p.week_start) p.week_start, p.goals
  FROM lantern.weekly_plans p
  JOIN member m ON (p.user_id, p.department_id) = (m.id, m.department_id)
  WHERE (SELECT count(*) FROM member) = 1
  ORDER BY p.week_start, p.version DESC
), updates AS (
  SELECT DISTINCT ON (u.update_date) u.week_start, u.update_date, u.goal_statuses
  FROM lantern.daily_updates u
  JOIN member m ON (u.user_id, u.department_id) = (m.id, m.department_id)
  ORDER BY u.update_date, u.created_at DESC, u.id DESC
)
SELECT coalesce(jsonb_agg(jsonb_build_object(
  'week', p.week_start,
  'title', goal->>'text',
  'description', coalesce(goal->>'description', ''),
  'visibility', coalesce(goal->>'visibility', 'team'),
  'completed', coalesce((goal->>'completed')::boolean, false),
  'reports', coalesce((
    SELECT jsonb_agg(jsonb_build_object('date', u.update_date, 'status', s->>'status')
                     ORDER BY u.update_date)
    FROM updates u CROSS JOIN LATERAL jsonb_array_elements(u.goal_statuses) s
    WHERE u.week_start = p.week_start AND s->>'goalId' = goal->>'id'
  ), '[]'::jsonb)
) ORDER BY p.week_start, position), '[]'::jsonb) AS weekly_goals
FROM plans p
CROSS JOIN LATERAL jsonb_array_elements(p.goals) WITH ORDINALITY AS entry(goal, position);
