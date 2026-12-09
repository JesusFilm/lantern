import type {FeatureConfig} from './features.js';
import { memberCalendarDay } from './slack-preferences.js';
import {isDeepStrictEqual} from 'node:util';
import type { HistoryGoal, IdeaInitiative } from '../shared/weekly-lookback.js';
import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { DailyUpdate, SavedDailyUpdateDraft, DailyUpdateDraft, WeekRecord, WeeklyPlan, WeeklyPlanDraft, WeeklyGoal, WeeklyGoalDraft, WeeklyGoalLink, WeeklyGoalLinkDraft, WeeklyRange, FocusWeeklyWork } from '../shared/weekly.js';
import { coachStore } from './coach-store.js';
import { readOwnedFocus } from './focus.js';
import { AccessError, membership, membershipWrite } from './membership.js';

function sameLink(stored: WeeklyGoalLink, submitted: WeeklyGoalLinkDraft) {
  if (stored.kind === 'focus' || submitted.kind === 'focus') {
    return stored.kind === 'focus' && submitted.kind === 'focus' && stored.focusId === submitted.focusId &&
      stored.target?.version === submitted.target?.version && stored.target?.section === submitted.target?.section && stored.target?.goal === submitted.target?.goal;
  }
  return stored.kind === submitted.kind && stored.label === submitted.label && stored.url === submitted.url;
}

/** True when the stored goals are exactly what saving the submitted goals over the base goals produces. */
function storedSubmission(base: WeeklyGoal[], stored: WeeklyGoal[], submitted: WeeklyGoalDraft[]) {
  return stored.length === submitted.length && submitted.every((draft, index) => {
    const goal = stored[index]!, original = base.find(item => item.id === goal.id);
    // A submitted goal without an ID must have been created by the stored save.
    if (draft.id ? draft.id !== goal.id : original) return false;
    return goal.text === draft.text && goal.description === draft.description && goal.completed === draft.completed &&
      goal.visibility === (draft.visibility ?? original?.visibility) &&
      goal.links.length === draft.links.length && draft.links.every((link, linkIndex) => sameLink(goal.links[linkIndex]!, link));
  });
}

const recentPlans = `SELECT DISTINCT ON (week_start) week_start, goals FROM weekly_plans
  WHERE user_id=$1 AND department_id=$2 AND week_start BETWEEN
    date_trunc('week',$3::date)::date-21 AND $3::date
  ORDER BY week_start DESC, version DESC`;

/** Each operation rechecks active membership under the same lock as membership changes. */
export function weeklyStore(db: Pool, now: () => Date = () => new Date(), transaction?: PoolClient, features?:FeatureConfig) {
  async function owned<T>(userId: string, work: (client: PoolClient, departmentId: string) => Promise<T>) {
    const operation = async (client: PoolClient) => {
      const department = await membership(client, userId);
      if (!department) throw new AccessError(403, 'Active department membership is required.');
      return work(client, department.id);
    };
    return transaction ? operation(transaction) : membershipWrite(db, operation);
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
    return { week, plans: plans.rows, updates: updates.rows.map(update => {
      const award=awards.rows.find(award=>award.date===update.date);
      return award ? {...update,rank:award.rank,points:award.points,postedAt:award.postedAt} : update;
    }), ...(drafts.rows.length ? {drafts:drafts.rows} : {}) };
  }
  return {
    hasRecentGoals: (userId: string) => owned(userId, async (client, department) => {
      const day = await memberCalendarDay(client, userId, now(), features);
      const { rows } = await client.query<{ available: boolean }>(`
        WITH plans AS (${recentPlans})
        SELECT EXISTS (SELECT 1 FROM plans WHERE jsonb_array_length(goals) > 0) AS available`,
        [userId, department, day]);
      return rows[0]!.available;
    }),
    recentHistory: (userId: string) => owned(userId, async (client, department) => {
      const day = await memberCalendarDay(client, userId, now(), features);
      const { rows: goals } = await client.query<HistoryGoal>(`
        WITH plans AS (
          ${recentPlans}
        ), updates AS (
          SELECT DISTINCT ON (update_date) week_start,update_date,goal_statuses,plan_version FROM daily_updates
          WHERE user_id=$1 AND department_id=$2 AND update_date BETWEEN
            date_trunc('week',$3::date)::date-21 AND $3::date
          ORDER BY update_date,created_at DESC,id DESC
        )
        SELECT to_char(p.week_start,'YYYY-MM-DD') AS week, g->>'id' AS id, g->>'text' AS title,
          left(coalesce(g->>'description',''),600) AS detail, coalesce(g->>'visibility','team') AS visibility,
          coalesce((g->>'completed')::boolean,false) AS completed, report.status, report.reported
        FROM plans p CROSS JOIN LATERAL jsonb_array_elements(p.goals) WITH ORDINALITY entries(g,ord)
        LEFT JOIN LATERAL (
          SELECT s->>'status' AS status,to_char(update_date,'YYYY-MM-DD') AS reported
          FROM updates u JOIN weekly_plans posted ON posted.user_id=$1 AND posted.department_id=$2
            AND posted.week_start=u.week_start AND posted.version=u.plan_version
          CROSS JOIN LATERAL jsonb_array_elements(u.goal_statuses) s
          WHERE u.week_start=p.week_start AND s->>'goalId'=g->>'id'
            AND EXISTS (SELECT 1 FROM jsonb_array_elements(posted.goals) snapshot
              WHERE snapshot->>'id'=g->>'id' AND snapshot->>'text'=g->>'text'
                AND coalesce(snapshot->>'description','')=coalesce(g->>'description',''))
          ORDER BY update_date DESC LIMIT 1
        ) report ON true
        ORDER BY p.week_start DESC,ord LIMIT 40`, [userId,department,day]);
      const { rows } = await client.query<{objective:string}>(`
        SELECT DISTINCT section->>'objective' AS objective
        FROM position_focuses f CROSS JOIN LATERAL jsonb_array_elements(f.sections) section
        WHERE f.user_id=$1 AND f.department_id=$2 AND f.period_end >= $3::date
          AND btrim(section->>'objective') <> ''
        ORDER BY objective`, [userId,department,day]);
      const existingObjectives = rows.map(row => row.objective);
      const {rows: initiatives} = await client.query<IdeaInitiative>(`
        SELECT i->>'id' AS id,i->>'name' AS name,coalesce(i->>'description','') AS description
        FROM department_direction d CROSS JOIN LATERAL jsonb_array_elements(d.initiatives) i
        WHERE department_id=$1 AND (i->>'archived')::boolean=false ORDER BY id`,[department]);
      return {goals, existingObjectives, initiatives, revision: createHash('sha256').update(JSON.stringify([department, goals, existingObjectives, initiatives])).digest('hex')};
    }),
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
    /** Edit only goal fields; retain saved focus snapshots, links and completion history. */
    changeGoal: (userId:string,week:string,version:number,goalId:string,create:boolean,change:{text:string;description:string;visibility?:unknown}) => owned(userId,async(client,department)=>{
      if(typeof change.text!=='string'||!change.text.trim()||change.text.trim().length>1000)throw new AccessError(400,'Enter a goal using 1–1,000 characters.');
      if(typeof change.description!=='string'||change.description.length>3000)throw new AccessError(400,'Use up to 3,000 characters for goal details in Slack.');
      if(change.visibility!==undefined&&(typeof change.visibility!=='string'||!['team','lead','private'].includes(change.visibility)))throw new AccessError(400,'Choose who can see this goal.');
      const saved=await read(client,userId,department,week),plan=saved.plans.at(-1),goals=plan?.goals??[];
      const prior=saved.plans.find(item=>item.version===version)?.goals??[],original=prior.find(goal=>goal.id===goalId);
      if(create?!!original:!original)throw new AccessError(400,'Choose a current weekly goal.');
      const edited:WeeklyGoal={...(original??{id:goalId,links:[]}),text:change.text.trim(),description:change.description,
        ...(change.visibility!==undefined?{visibility:change.visibility as WeeklyGoal['visibility']}:{})};
      const current=goals.find(goal=>goal.id===goalId);
      // The new goal ID and append-only version are also the durable retry receipt.
      if(plan?.version===version+1&&isDeepStrictEqual(current,edited))return saved;
      if((plan?.version??0)!==version)throw new AccessError(409,'Your weekly goals changed. Cancel and reopen the goal.');
      if(create&&goals.length>=10)throw new AccessError(400,'You can have up to ten weekly goals.');
      const next=create?[...goals,edited]:goals.map(goal=>goal.id===goalId?edited:goal);
      await client.query('INSERT INTO weekly_plans(user_id,department_id,week_start,version,goals) VALUES($1,$2,$3,$4,$5)',[userId,department,week,version+1,JSON.stringify(next)]);
      return read(client,userId,department,week);
    }),
    savePlan: (userId: string, week: string, draft: WeeklyPlanDraft) => owned(userId, async (client, department) => {
      const previous = await read(client, userId, department, week);
      const latest = previous.plans.at(-1), current = latest?.version ?? 0;
      if (draft.version !== current) {
        // A retry whose earlier reply was lost: the next version already holds exactly this save.
        const base = previous.plans.find(plan => plan.version === draft.version)?.goals ?? [];
        if (latest && current === draft.version + 1 && storedSubmission(base, latest.goals, draft.goals)) return previous;
        throw new AccessError(409, 'Your weekly plan changed in another window. Your edits are still here; reload the saved week before trying again.');
      }
      const existing = new Set(previous.plans.at(-1)?.goals.map(goal => goal.id));
      const used = new Set<string>();
      const goals: WeeklyGoal[] = [];
      for (const goal of draft.goals) {
        if (goal.id && (!existing.has(goal.id) || used.has(goal.id)))
          throw new AccessError(400, 'Choose each existing weekly goal only once.');
        const id = goal.id ?? randomUUID(); used.add(id);
        const links: WeeklyGoal['links'] = [];
        for (const link of goal.links) {
          if (link.kind === 'focus') {
            const focus = await readOwnedFocus(client, userId, department, link.focusId);
            if(link.target) {
              if(focus.status!=='confirmed')throw new AccessError(400,'Specific targets are available in confirmed focuses.');
              if(link.target.version!==focus.version)throw new AccessError(409,'This focus changed. Choose its current objective or SMART goal.');
              const section=focus.sections[link.target.section], goal=link.target.goal===null?undefined:section?.goals[link.target.goal];
              if(!section||link.target.goal!==null&&!goal)throw new AccessError(400,'Choose an objective or SMART goal in this focus.');
              links.push({kind:'focus',focusId:focus.id,title:focus.title,target:{...link.target,objective:section.objective,...(goal?{goalText:goal}:{})}});
            } else links.push({ kind: 'focus', focusId: focus.id, title: focus.title });
          } else links.push(link);
        }
        const visibility = goal.visibility ?? previous.plans.at(-1)?.goals.find(item => item.id === id)?.visibility;
        goals.push({ id, text: goal.text, ...(visibility ? {visibility} : {}), ...(goal.description !== undefined ? { description: goal.description } : {}),
          ...(goal.completed !== undefined ? { completed: goal.completed } : {}), links });
      }
      await client.query(`INSERT INTO weekly_plans(user_id,department_id,week_start,version,goals) VALUES($1,$2,$3,$4,$5)`,
        [userId, department, week, current + 1, JSON.stringify(goals)]);
      return read(client, userId, department, week);
    }),
    publish: (userId: string, week: string, draftId: string) => owned(userId, async (client, department) => {
      const record=await read(client,userId,department,week);
      const draft=record.drafts?.find(draft=>draft.id===draftId);
      if(!draft) throw new AccessError(404,'Daily draft not found.');
      if(draft.date!==await memberCalendarDay(client,userId,now(),features)) throw new AccessError(400,'Only today’s update can be posted. Check your timezone in Account.');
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
      await client.query(`INSERT INTO ${saveDraft ? 'daily_update_drafts' : 'daily_updates'}(id,user_id,department_id,week_start,plan_version,update_date,body,goal_statuses,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp())`, [randomUUID(), userId, department, week, current.version, draft.date, draft.body, JSON.stringify(goalStatuses)]);
      return read(client, userId, department, week);
    }),
  };
}
