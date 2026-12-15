import {featureEnabled,type FeatureConfig} from './features.js';
import type {Pool, PoolClient} from 'pg';
import {payrollSchedules,payrollWeek} from './workdays.js';
import type {SlackAccountSettings, SlackPreferences} from '../shared/slack.js';
import {AccessError, membership, membershipWrite} from './membership.js';
import {localCalendarDay} from '../shared/team-points.js';

export async function memberTimezone(db: Pool | PoolClient, userId: string): Promise<string> {
  const result = await db.query<{timezone:string}>(`SELECT p.timezone FROM slack_preferences p JOIN memberships m
    ON m.user_id=p.user_id AND m.department_id=p.department_id AND m.deleted_at IS NULL WHERE p.user_id=$1`,[userId]);
  return result.rows[0]?.timezone ?? 'Pacific/Auckland';
}

export async function memberCalendarDay(db: Pool | PoolClient, userId: string, now: Date, features?:FeatureConfig): Promise<string> {
 if(features) {
  const user=await db.query<{email:string}>('SELECT email FROM users WHERE id=$1',[userId]);
  if(!featureEnabled(features,'slack-updates',user.rows[0]?.email))return localCalendarDay(now,'Pacific/Auckland');
 }
 return localCalendarDay(now,await memberTimezone(db,userId));
}

export function validateSlackPreferences(input: SlackPreferences): SlackPreferences {
  try {
    if (typeof input.timezone !== 'string' || input.timezone.length > 100 || !/[a-z]/i.test(input.timezone)) throw new Error();
    new Intl.DateTimeFormat('en', {timeZone: input.timezone}).format();
  } catch { throw new AccessError(400, 'Choose a valid IANA timezone.'); }
  if (!Array.isArray(input.workdays) || input.workdays.length < 1 || input.workdays.length > 5 || new Set(input.workdays).size !== input.workdays.length
    || input.workdays.some(day => !Number.isInteger(day) || day < 0 || day > 4))
    throw new AccessError(400, 'Choose at least one Monday–Friday workday, each at most once.');
  if (input.notificationsEnabled !== true) throw new AccessError(400, 'Personal update reminders must stay enabled.');
  return {...input, workdays: [...input.workdays].sort((a,b) => a-b)};
}

/** The caller supplies a resolved principal; membership and department remain authoritative. */
export function slackPreferencesStore(db: Pool, now:()=>Date=()=>new Date()) {
  async function owned<T>(userId: string, work: (client: PoolClient, departmentId: string) => Promise<T>) {
    return membershipWrite(db, async client => {
      const department = await membership(client, userId);
      if (!department) throw new AccessError(403, 'Active department membership is required.');
      return work(client, department.id);
    });
  }
  async function read(client: PoolClient, userId: string, departmentId: string): Promise<SlackAccountSettings> {
    const result = await client.query<SlackPreferences>(`SELECT timezone,workdays,notifications_enabled AS "notificationsEnabled"
      FROM slack_preferences WHERE user_id=$1 AND department_id=$2`, [userId,departmentId]);
    const account=await client.query('SELECT 1 FROM slack_accounts WHERE user_id=$1',[userId]);
    const payroll=(await payrollSchedules(client,departmentId)).get(userId);
    const manual=result.rows[0];
    return {...(manual ?? {timezone:'Pacific/Auckland',workdays:[0,1,2,3,4],notificationsEnabled:true}),
      ...(payroll?payrollWeek(payroll,now()):{}),connected:!!account.rowCount};
  }
  return {
    get: (userId: string) => owned(userId, (client,department) => read(client,userId,department)),
    put: (userId: string, input: SlackPreferences) => owned(userId, async(client,department) => {
      const current=await read(client,userId,department);
      if(current.workdaySchedule && (!Array.isArray(input.workdays) || JSON.stringify([...input.workdays].sort((a,b)=>a-b))!==JSON.stringify(current.workdays)))
        throw new AccessError(409,'Your workdays are managed by iPayroll. Refresh your settings.');
      const value = validateSlackPreferences(current.workdaySchedule?{...input,workdays:[0]}:input);
      // Keep the manual fallback intact while payroll owns the selection.
      if(current.workdaySchedule){
        await client.query(`INSERT INTO slack_preferences(user_id,department_id,timezone,workdays,notifications_enabled)
          VALUES($1,$2,$3,'[]',true) ON CONFLICT(user_id,department_id) DO UPDATE SET timezone=EXCLUDED.timezone`,[userId,department,value.timezone]);
        return read(client,userId,department);
      }
      await client.query(`INSERT INTO slack_preferences(user_id,department_id,timezone,workdays,notifications_enabled)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,department_id) DO UPDATE
        SET timezone=EXCLUDED.timezone,workdays=EXCLUDED.workdays,notifications_enabled=EXCLUDED.notifications_enabled`,
      [userId,department,value.timezone,JSON.stringify(value.workdays),value.notificationsEnabled]);
      return read(client,userId,department);
    }),
  };
}
