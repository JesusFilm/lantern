import { teamCalendarDay } from '../shared/team-points.js';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { DailyUpdate, SavedDailyUpdateDraft, DailyUpdateDraft, WeekRecord, WeeklyPlan, WeeklyPlanDraft, WeeklyGoalImportResult, WeeklyGoalLinkDraft, WeeklyGoal, WeeklyRange, FocusWeeklyWork } from '../shared/weekly.js';
import { inWeek } from './week-date.js';
import { matchGoals, saveMatches, unfinishedGoals } from './weekly-import.js';
import { finalGoalStatuses } from './weekly-goal-statuses.js';
import { coachStore } from './coach-store.js';
import { readOwnedFocus } from './focus.js';
import { AccessError, membership, membershipWrite } from './membership.js';

async function resolveGoalLinks(client: PoolClient, userId: string, department: string, draft: WeeklyGoalLinkDraft[]) {
  const links: WeeklyGoal['links'] = [];
  for (const link of draft) {
    if (link.kind !== 'focus') {
      links.push(link);
      continue;
    }
    const focus = await readOwnedFocus(client, userId, department, link.focusId);
    const base = { kind: link.kind, focusId: focus.id, title: focus.title };
    if (!link.target) {
      links.push(base);
      continue;
    }
    const target = link.target;
    if (focus.status !== 'confirmed') throw new AccessError(400, 'Specific targets are available in confirmed focuses.');
    if (target.version !== focus.version) throw new AccessError(409, 'This focus changed. Choose its current objective or SMART goal.');
    const section = focus.sections[target.section];
    const goalText = target.goal === null ? undefined : section?.goals[target.goal];
    if (!section || (target.goal !== null && !goalText)) throw new AccessError(400, 'Choose an objective or SMART goal in this focus.');
    links.push({ ...base, target: { ...target, objective: section.objective, ...(goalText ? { goalText } : {}) } });
  }
  return links;
}

/** Each operation rechecks active membership under the same lock as membership changes. */
export function weeklyStore(db: Pool, now: () => Date = () => new Date()) {
  async function owned<T>(userId: string, work: (client: PoolClient, departmentId: string) => Promise<T>) {
    return membershipWrite(db, async client => {
      const department = await membership(client, userId);
      if (!department) throw new AccessError(403, 'Active department membership is required.');
      return work(client, department.id);
    });
  }
  async function read(client: PoolClient, userId: string, departmentId: string, week: string): Promise<WeekRecord> {
    const keys = [userId, departmentId, week];
    const plans = await client.query<WeeklyPlan>(`SELECT version, goals, created_at AS "createdAt" FROM weekly_plans
      WHERE user_id=$1 AND department_id=$2 AND week_start=$3 ORDER BY version`, keys);
    // Rows retain immutable revisions; the week exposes one current entry per day.
    const updates = await client.query<DailyUpdate>(`SELECT DISTINCT ON (update_date) id, to_char(update_date,'YYYY-MM-DD') AS date, body,
      plan_version AS "planVersion", goal_statuses AS "goalStatuses", created_at AS "createdAt" FROM daily_updates
      WHERE user_id=$1 AND department_id=$2 AND week_start=$3 ORDER BY update_date,created_at DESC,id DESC`, keys);
    const awards = await client.query<{date:string;rank:number;points:number;postedAt:string}>(`SELECT to_char(update_date,'YYYY-MM-DD') AS date,rank,points,posted_at AS "postedAt" FROM daily_update_points WHERE user_id=$1 AND department_id=$2 AND update_date>=$3::date AND update_date<$3::date+7`, keys);
    const drafts = await client.query<SavedDailyUpdateDraft>(`SELECT DISTINCT ON(d.update_date) d.id,to_char(d.update_date,'YYYY-MM-DD') AS date,d.body,
      d.plan_version AS "planVersion",d.goal_statuses AS "goalStatuses",d.created_at AS "createdAt",
      EXISTS(SELECT 1 FROM daily_updates u WHERE u.user_id=d.user_id AND u.department_id=d.department_id AND u.update_date=d.update_date
        AND u.id<>d.id AND u.created_at>=d.created_at) AS "supersededByPublication"
      FROM daily_update_drafts d WHERE d.user_id=$1 AND d.department_id=$2 AND d.week_start=$3 ORDER BY d.update_date,d.created_at DESC,d.id DESC`, keys);
    const statuses = (updates.rowCount || drafts.rowCount) ? await finalGoalStatuses(client, userId, departmentId, week) : undefined;
    return { week, plans: plans.rows, ...(statuses ? { finalGoalStatuses: statuses } : {}), updates: updates.rows.map(update => {
      const award=awards.rows.find(award=>award.date===update.date);
      return award ? {...update,rank:award.rank,points:award.points,postedAt:award.postedAt} : update;
    }), ...(drafts.rows.length ? {drafts:drafts.rows} : {}) };
  }
  async function appendPlan(client: PoolClient, userId: string, department: string, week: string, version: number, goals: WeeklyGoal[]) {
    await client.query(`INSERT INTO weekly_plans(user_id,department_id,week_start,version,goals) VALUES($1,$2,$3,$4,$5)`,
      [userId, department, week, version, JSON.stringify(goals)]);
  }
  async function appendUpdate(client: PoolClient, userId: string, department: string, week: string, draft: DailyUpdateDraft, privateDraft: boolean) {
    await client.query(`INSERT INTO ${privateDraft ? 'daily_update_drafts' : 'daily_updates'}(id,user_id,department_id,week_start,plan_version,update_date,body,goal_statuses,created_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp())`, [randomUUID(), userId, department, week, draft.planVersion, draft.date, draft.body, JSON.stringify(draft.goalStatuses)]);
  }
  return {
    linkedWork: (userId:string,focusId:string):Promise<FocusWeeklyWork> => owned(userId,async(client,department)=>{
      const access=await coachStore(db).access(client,userId,focusId);
      const ownerId:string=access.owner;
      const rows=await client.query<{week:string;goals:WeeklyGoal[];statuses:DailyUpdate['goalStatuses']}>(`SELECT DISTINCT ON(p.week_start) to_char(p.week_start,'YYYY-MM-DD') AS week,p.goals,
        coalesce((SELECT goal_statuses FROM daily_updates u WHERE u.user_id=$1 AND u.department_id=$2 AND u.week_start=p.week_start ORDER BY u.update_date DESC,u.created_at DESC,u.id DESC LIMIT 1),'[]'::jsonb) AS statuses
        FROM weekly_plans p WHERE p.user_id=$1 AND p.department_id=$2 ORDER BY p.week_start DESC,p.version DESC`,[ownerId,department]);
      return {items:rows.rows.flatMap(row=>row.goals.filter(goal=>ownerId===userId||goal.visibility!=='private').flatMap(goal=>goal.links.filter(link=>link.kind==='focus'&&link.focusId===focusId).map(link=>({week:row.week,goal,...(link.kind==='focus'&&link.target?{target:link.target}:{}),status:row.statuses.find(status=>status.goalId===goal.id)?.status}))))};
    }),
    range: (userId: string) => owned(userId, async (client, department) => {
      const result = await client.query<WeeklyRange>(`SELECT to_char(min(week_start),'YYYY-MM-DD') AS "firstWeek"
        FROM weekly_plans WHERE user_id=$1 AND department_id=$2`, [userId, department]);
      return result.rows[0]!;
    }),
    get: (userId: string, week: string) => owned(userId, (client, department) => read(client, userId, department, week)),
    savePlan: (userId: string, week: string, draft: WeeklyPlanDraft) => owned(userId, async (client, department) => {
      const previous = await read(client, userId, department, week);
      const current = previous.plans.at(-1)?.version ?? 0;
      if (draft.version !== current) throw new AccessError(409, 'Your weekly plan changed in another window. Your edits are still here; reload the saved week before trying again.');
      const existing = new Set(previous.plans.at(-1)?.goals.map(goal => goal.id));
      const used = new Set<string>();
      const goals: WeeklyGoal[] = [];
      for (const goal of draft.goals) {
        if (goal.id && (!existing.has(goal.id) || used.has(goal.id)))
          throw new AccessError(400, 'Choose each existing weekly goal only once.');
        const id = goal.id ?? randomUUID(); used.add(id);
        const links = await resolveGoalLinks(client, userId, department, goal.links);
        const visibility = goal.visibility ?? previous.plans.at(-1)?.goals.find(item => item.id === id)?.visibility;
        goals.push({ id, text: goal.text, ...(visibility ? {visibility} : {}), ...(goal.description !== undefined ? { description: goal.description } : {}),
          ...(goal.completed !== undefined ? { completed: goal.completed } : {}), links });
      }
      await appendPlan(client, userId, department, week, current + 1, goals);
      return read(client, userId, department, week);
    }),
    importLastWeek: (userId: string, week: string, version: number, options: { focusTargets: boolean; publishing: boolean }): Promise<WeeklyGoalImportResult> => owned(userId, async (client, department) => {
      const today = teamCalendarDay(now());
      if (!inWeek(today, week)) throw new AccessError(400, 'Open the current week to carry over last week’s unfinished goals.');
      const record = await read(client, userId, department, week);
      const current = record.plans.at(-1);
      const unfinished = await unfinishedGoals(client, userId, department, week);
      if (!unfinished.length) return { record, imported: 0, outcome: 'empty' };
      const { matches, copies } = await matchGoals(client, userId, department, week, unfinished, current?.goals ?? []);
      if (!matches.length) return { record, imported: 0, outcome: 'already-imported' };
      if (version !== (current?.version ?? 0)) throw new AccessError(409, 'Your weekly plan changed. Reload the saved week and try again.');
      if (!copies.length) {
        // Bind manual matches without creating a plan version or disturbing its daily draft.
        await saveMatches(client, userId, department, week, version, matches);
        return { record, imported: 0, outcome: 'already-imported' };
      }
      const goals = [...(current?.goals ?? []), ...copies];
      if (goals.length > 10) throw new AccessError(400, 'Carrying these goals over would exceed the limit of 10 goals.');
      if (!options.focusTargets && copies.some(goal => goal.links.some(link => link.kind === 'focus' && link.target)))
        throw new AccessError(400, 'Last week’s unfinished goals include objective or SMART goal links that are unavailable this week.');
      for (const copy of copies) copy.links = await resolveGoalLinks(client, userId, department, copy.links);
      await appendPlan(client, userId, department, week, version + 1, goals);
      await saveMatches(client, userId, department, week, version + 1, matches);
      // Adding goals keeps a current private draft postable. Earlier drafts still require review.
      const pending = record.drafts?.find(draft => draft.date === today && !draft.supersededByPublication && draft.planVersion === current?.version);
      if (options.publishing && pending && !record.updates.some(update => update.id === pending.id)) {
        await appendUpdate(client, userId, department, week, { ...pending, planVersion: version + 1 }, true);
      }
      return { record: await read(client, userId, department, week), imported: copies.length, outcome: 'imported' };
    }),
    publish: (userId: string, week: string, draftId: string) => owned(userId, async (client, department) => {
      const record=await read(client,userId,department,week);
      const draft=record.drafts?.find(draft=>draft.id===draftId);
      if(!draft) throw new AccessError(404,'Daily draft not found.');
      if(draft.date!==teamCalendarDay(now())) throw new AccessError(400,'Only today’s update can be posted. The team day uses Pacific/Auckland.');
      const published=record.updates.find(update=>update.date===draft.date);
      if(published?.id===draft.id) return record;
      if(draft.supersededByPublication)
        throw new AccessError(409,'Your published update changed. Save a new draft before posting.');
      if(draft.planVersion!==record.plans.at(-1)?.version) throw new AccessError(409,'Your weekly goals changed. Reload and check your update before posting.');
      if(!draft.body.trim() && !draft.goalStatuses.length) throw new AccessError(400,'Write an update or choose a goal status before posting.');
      await client.query(`INSERT INTO daily_update_points(user_id,department_id,update_date,rank,points)
        SELECT $1,$2,$3,next_rank,CASE next_rank WHEN 1 THEN 5 WHEN 2 THEN 3 WHEN 3 THEN 2 ELSE 1 END
        FROM (SELECT coalesce(max(rank),0)+1 AS next_rank FROM daily_update_points WHERE department_id=$2 AND update_date=$3) ranks
        ON CONFLICT(user_id,department_id,update_date) DO NOTHING`,[userId,department,draft.date]);
      await client.query(`INSERT INTO daily_updates(id,user_id,department_id,week_start,plan_version,update_date,body,goal_statuses,created_at)
        SELECT id,user_id,department_id,week_start,plan_version,update_date,body,goal_statuses,clock_timestamp() FROM daily_update_drafts WHERE id=$1`,[draft.id]);
      return read(client,userId,department,week);
    }),
    addUpdate: (userId: string, week: string, draft: DailyUpdateDraft, saveDraft = false) => owned(userId, async (client, department) => {
      const current = (await read(client, userId, department, week)).plans.at(-1);
      if (!current) throw new AccessError(409, 'Save your weekly goals before adding an update.');
      if (draft.planVersion !== current.version) throw new AccessError(409, 'Your weekly goals changed. Reload the saved week and check their statuses before posting.');
      const supplied = new Map(draft.goalStatuses.map(item => [item.goalId, item.status]));
      if (supplied.size !== draft.goalStatuses.length || draft.goalStatuses.some(item => !current.goals.some(goal => goal.id === item.goalId)))
        throw new AccessError(400, 'Choose each current weekly goal only once.');
      const goalStatuses = current.goals.filter(goal => supplied.has(goal.id)).map(goal => ({ goalId: goal.id, status: supplied.get(goal.id)! }));
      await appendUpdate(client, userId, department, week, { ...draft, goalStatuses }, saveDraft);
      return read(client, userId, department, week);
    }),
  };
}
