import {coachingPlan,prepareGoalCoaching,type GoalCoaching,type PreparedGoalCoaching} from './slack-goal-coaching.js';
import {slackReminder,type ReminderScore} from '../shared/slack-reminders.js';
import {teamPointsStore} from './team-points.js';
import {localCalendarDay} from '../shared/team-points.js';
import {featureEnabled,resolveFeatureConfig,type FeatureConfig} from './features.js';
import {slackPreferencesStore} from './slack-preferences.js';
import {payrollSchedules,payrollWeek} from './workdays.js';
import {hasFullDayPayrollLeave} from './availability.js';
import type {Pool,PoolClient} from 'pg';
import {AccessError,membership,membershipWrite} from './membership.js';
import {isAdmitted,normalizeEmail} from './admission.js';
import {memberCalendarDay} from './slack-preferences.js';
import {slackBotSettingsStore} from './slack-bot-settings.js';
import {SlackRateLimitError} from './slack-client.js';
import {prepareDigest,type DigestSelector} from './slack-digest.js';

export interface SlackUser {id:string;email:string;workspaceId:string}
export interface SlackMessage {channel:string;text:string;blocks?:Array<Record<string,unknown>>}
export interface SlackHistory {messages:{user:string;ts:string;text:string}[];hasMore:boolean}
export interface SlackTeamFeed {departmentId:string;channelId:string;channelName:string}
export interface SlackClient {
 readChannelHistory?(channelId:string,oldest:string,latest:string):Promise<SlackHistory>;
 lookupUserByEmail(email:string):Promise<SlackUser|null>;
 lookupUserById?(slackId:string):Promise<SlackUser|null>;
 postMessage(message:SlackMessage):Promise<{channel:string;ts:string}>;
 pushView?(triggerId:string,view:Record<string,unknown>):Promise<void>;
 updateView?(viewId:string,view:Record<string,unknown>,hash?:string):Promise<void>;
 openView(triggerId:string,view:Record<string,unknown>):Promise<void>;
}
export interface SlackConnection {workspaceId:string;appId:string;client:SlackClient;signingSecret?:string;digest?:DigestSelector;goalCoaching?:GoalCoaching;teamFeeds?:SlackTeamFeed[]}
interface Member {id:string;email:string;departmentId:string}

// Claim under the membership lock, then carry only the department lock across
// the commit and Slack call. Archive uses the same order and never waits for a send.
async function runSlackDelivery(
 db: Pool, departmentId: string, claim: (client: PoolClient) => Promise<boolean>,
 send: (client: PoolClient) => Promise<void>,
) {
 const client = await db.connect();
 let reusable = false;
 let disconnected = false;
 const connectionLost = () => { disconnected = true; };
 client.on('error', connectionLost);
 try {
  await client.query('BEGIN');
  let claimed: boolean;
  try {
   await client.query('SELECT pg_advisory_xact_lock(603106)');
   claimed = await claim(client);
   if (claimed) await client.query('SELECT pg_advisory_lock_shared(603107, hashtext($1))', [departmentId]);
   await client.query('COMMIT');
  } catch (error) {
   await client.query('ROLLBACK');
   // Discard the session in case it acquired the department lock before an error.
   throw error;
  }
  if (!claimed) {
   reusable = true;
   return;
  }
  try {
   await send(client);
  } finally {
   const result = await client.query('SELECT pg_advisory_unlock_shared(603107, hashtext($1)) AS released', [departmentId]);
   reusable = result.rows[0].released;
  }
 } finally {
  client.removeListener('error', connectionLost);
  client.release(disconnected || !reusable);
 }
}

/** Owns matching and delivery; transport receives no Lantern credential or SQL access. */
export function createSlackBot(options:{onOperationError?:(operation:string)=>void;db:Pool;connection:SlackConnection;origin:string;ownerEmail?:string;features?:FeatureConfig;now?:()=>Date}) {
 const {db,connection,origin}=options,now=options.now??(()=>new Date());
 async function member(client:Pool|PoolClient,userId:string):Promise<Member> {
  const user=await client.query<{id:string;email:string}>('SELECT id,email FROM users WHERE id=$1',[userId]);
  const person=user.rows[0],department=await membership(client,userId);
  if(!person||!department||!await isAdmitted(client,person))throw new AccessError(403,'Active approved membership is required.');
  return {...person,departmentId:department.id};
 }
 async function connect(userId:string):Promise<{person:Member;slackId:string}> {
  const person=await member(db,userId);
  const existing=await db.query<{slackId:string;email:string;source:string}>(`SELECT slack_user_id AS "slackId",matched_email AS email,source
   FROM slack_accounts WHERE user_id=$1 AND workspace_id=$2`,[userId,connection.workspaceId]);
  const saved=existing.rows[0];
  if(saved && (saved.source==='owner'||saved.email===normalizeEmail(person.email)))return{person,slackId:saved.slackId};
  const duplicate=await db.query('SELECT id FROM users WHERE lower(btrim(email))=$1',[normalizeEmail(person.email)]);
  if(duplicate.rowCount!==1)throw new AccessError(409,'This account needs an owner to resolve its Slack mapping.');
  const remote=await connection.client.lookupUserByEmail(normalizeEmail(person.email));
  if(!remote||remote.workspaceId!==connection.workspaceId||normalizeEmail(remote.email)!==normalizeEmail(person.email)||!/^[UW][A-Z0-9]+$/.test(remote.id))
   throw new AccessError(409,'No matching Slack account was found. Ask the owner to check the account email.');
  try {
   return await membershipWrite(db,async client=>{
    const current=await member(client,userId);
    if(normalizeEmail(current.email)!==normalizeEmail(person.email)||current.departmentId!==person.departmentId)
     throw new AccessError(409,'Your account changed. Try again.');
    const unique=await client.query('SELECT id FROM users WHERE lower(btrim(email))=$1',[normalizeEmail(current.email)]);
    if(unique.rowCount!==1)throw new AccessError(409,'This account needs an owner to resolve its Slack mapping.');
    await client.query(`INSERT INTO slack_accounts(user_id,workspace_id,slack_user_id,matched_email,source)
     VALUES($1,$2,$3,$4,'email') ON CONFLICT(user_id) DO UPDATE SET workspace_id=EXCLUDED.workspace_id,
     slack_user_id=EXCLUDED.slack_user_id,matched_email=EXCLUDED.matched_email,source='email'`,
    [userId,connection.workspaceId,remote.id,normalizeEmail(current.email)]);
    return{person:current,slackId:remote.id};
   });
  } catch(error) {
   if(error&&typeof error==='object'&&'code' in error&&error.code==='23505')throw new AccessError(409,'This Slack account is already connected. Ask the owner to resolve the conflict.');
   throw error;
  }
 }
 async function reminder(person:Member,date:string,hour:number) {
  let score:ReminderScore|undefined;
  if(featureEnabled(options.features??resolveFeatureConfig({},'production'),'weekly-publishing',person.email)) {
   const points=await teamPointsStore(db).day(person.id,date,person.departmentId);
   const own=points.members.find(member=>member.id===person.id);
   if(own)score={weeklyPoints:own.weeklyPoints,nextPlace:points.nextPlace};
  }
  return slackReminder(person.id,date,hour,score);
 }
 async function deliver(job:string,actor:Member,destination:string,text:string,guard?:{mode:string;engineerId:string;channelId:string;date?:string;hour?:number;digestCutoff?:Date;coaching?:PreparedGoalCoaching},blocks?:Array<Record<string,unknown>>,sourceIds:string[]=[]) {
  await runSlackDelivery(db,actor.departmentId,async client=>{
   const current=await member(client,actor.id);
   if(current.departmentId!==actor.departmentId)throw new AccessError(403,'Your department changed.');
   if(/^[UW]/.test(destination)) {
    const mapping=await client.query<{email:string;source:string}>(`SELECT matched_email AS email,source FROM slack_accounts
     WHERE user_id=$1 AND workspace_id=$2 AND slack_user_id=$3`,[actor.id,connection.workspaceId,destination]);
    const saved=mapping.rows[0];
    if(!saved||saved.source!=='owner'&&saved.email!==normalizeEmail(current.email))
     throw new AccessError(409,'Your Slack account changed while preparing delivery. Try again.');
   }
   if(guard) {
    const setting=await client.query<{mode:string;engineerId:string;channelId:string}>(`SELECT mode,engineer_id AS "engineerId",channel_id AS "channelId" FROM slack_bot_settings WHERE department_id=$1`,[actor.departmentId]);
    const active=setting.rows[0];
    if(!active||active.mode!==guard.mode||active.engineerId!==guard.engineerId||active.channelId!==guard.channelId)return false;
    if(guard.coaching) {
     if(!connection.goalCoaching?.memberIds.has(actor.id)||!featureEnabled(options.features??resolveFeatureConfig({},'production'),'slack-updates',current.email))return false;
     const preferences=await client.query('SELECT notifications_enabled,timezone FROM slack_preferences WHERE user_id=$1 AND department_id=$2',[actor.id,actor.departmentId]);
     if(preferences.rows[0]?.notifications_enabled===false||localCalendarDay(now(),preferences.rows[0]?.timezone??'Pacific/Auckland')!==guard.coaching.date)return false;
     const latest=await coachingPlan(client,actor.id,actor.departmentId,guard.coaching.week);
     if(JSON.stringify(latest)!==JSON.stringify(guard.coaching.plan)||!latest||now().getTime()-latest.createdAt.getTime()<300000)return false;
    }
    if(guard.date&&guard.hour!==undefined) {
     const saved=await client.query<{timezone:string;workdays:number[];enabled:boolean}>(`SELECT timezone,workdays,notifications_enabled AS enabled
      FROM slack_preferences WHERE user_id=$1 AND department_id=$2`,[actor.id,actor.departmentId]);
     const preferences=saved.rows[0]??{timezone:'Pacific/Auckland',workdays:[0,1,2,3,4],enabled:true};
     const payroll=(await payrollSchedules(client,actor.departmentId)).get(actor.id);
     const instant=now(),date=localCalendarDay(instant,preferences.timezone),weekday=(new Date(date+'T12:00:00Z').getUTCDay()+6)%7;
     const schedule=payroll?payrollWeek(payroll,instant):undefined;
     const parts=new Intl.DateTimeFormat('en-GB',{timeZone:preferences.timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(instant);
     const hour=Number(parts.find(part=>part.type==='hour')!.value),minute=Number(parts.find(part=>part.type==='minute')!.value);
     const working=schedule?schedule.workdaySchedule.statusToday==='working':preferences.workdays.includes(weekday);
     if(!preferences.enabled||weekday>4||!working||date!==guard.date||hour!==guard.hour||hour<10||hour>16||minute>=5)return false;
     if(await hasFullDayPayrollLeave(client,actor.departmentId,actor.id,localCalendarDay(instant,'Pacific/Auckland')))return false;
    }
    if(guard.date && (await client.query('SELECT 1 FROM daily_updates WHERE user_id=$1 AND department_id=$2 AND update_date=$3 LIMIT 1',[actor.id,actor.departmentId,guard.date])).rowCount)return false;
   }
   if(sourceIds.length) {
    const allowed=await client.query(`SELECT d.id FROM daily_updates d JOIN users u ON u.id=d.user_id
     JOIN memberships m ON m.user_id=d.user_id AND m.department_id=d.department_id AND m.deleted_at IS NULL
     JOIN approved_emails a ON a.email=lower(btrim(u.email))
     WHERE d.department_id=$1 AND d.id=ANY($2::uuid[])`,[actor.departmentId,sourceIds]);
    if(allowed.rowCount!==sourceIds.length)throw new AccessError(409,'Team access changed while preparing the digest.');
   }
   const claim=await client.query(`INSERT INTO slack_deliveries(job_key,department_id,status,digest_cutoff) VALUES($1,$2,'sending',$3)
    ON CONFLICT(job_key) DO UPDATE SET status='sending',retry_after=NULL,digest_cutoff=EXCLUDED.digest_cutoff
    WHERE slack_deliveries.status='retry' AND slack_deliveries.retry_after<=$4 RETURNING job_key`,[job,actor.departmentId,guard?.digestCutoff??null,now()]);
   if(claim.rowCount) {
    if(guard?.coaching) {
     for(const assessment of guard.coaching.assessments)await client.query(`INSERT INTO weekly_goal_assessments
      (user_id,department_id,week_start,plan_version,goal_id,fingerprint,questions) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
      [actor.id,actor.departmentId,guard.coaching.week,guard.coaching.plan.version,assessment.goalId,assessment.fingerprint,JSON.stringify(assessment.questions)]);
     for(const key of guard.coaching.keys)await client.query("INSERT INTO slack_deliveries(job_key,department_id,status) VALUES($1,$2,'sent') ON CONFLICT DO NOTHING",[key,actor.departmentId]);
     if(guard.coaching.silent)await client.query("UPDATE slack_deliveries SET status='sent' WHERE job_key=$1",[job]);
    }
    return !guard?.coaching?.silent;
   }
   const previous=await client.query<{status:string}>('SELECT status FROM slack_deliveries WHERE job_key=$1',[job]);
   if(previous.rows[0]?.status!=='sent'&&previous.rows[0]?.status!=='retry')throw new AccessError(503,'A previous delivery needs reconciliation before retrying.');
   return false;
  }, async client => {
   try {
    const result=await connection.client.postMessage({channel:destination,text,blocks:blocks??[{type:'section',text:{type:'plain_text',text}},
     {type:'actions',elements:[{type:'button',action_id:'lantern-update',text:{type:'plain_text',text:'Post update'},style:'primary'},
      {type:'button',text:{type:'plain_text',text:'Open Lantern'},url:origin}]}]});
    await client.query("UPDATE slack_deliveries SET status='sent',channel_id=$2,message_ts=$3 WHERE job_key=$1",[job,result.channel,result.ts]);
   } catch(error) {
    if(error instanceof SlackRateLimitError) {
     await client.query("UPDATE slack_deliveries SET status='retry',retry_after=$2 WHERE job_key=$1",[job,new Date(now().getTime()+error.retryAfterSeconds*1000)]);
     throw error;
    }
    await client.query("UPDATE slack_deliveries SET status='uncertain' WHERE job_key=$1",[job]);
    throw new AccessError(503,'Slack delivery could not be confirmed. Check the delivery before retrying.');
   }
  });
 }
 async function scheduledDigest(setting:{departmentId:string;mode:string;engineerId:string;channelId:string}) {
  const instant=now(),date=localCalendarDay(instant,'Pacific/Auckland');
  const weekday=new Date(date+'T12:00:00Z').getUTCDay();
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Pacific/Auckland',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(instant);
  const hour=Number(parts.find(part=>part.type==='hour')!.value),minute=Number(parts.find(part=>part.type==='minute')!.value);
  if(weekday===0||weekday===6||hour!==16||minute<15||minute>=30)return;
  const actor=await member(db,setting.engineerId);
  if(actor.departmentId!==setting.departmentId||!featureEnabled(options.features??resolveFeatureConfig({},'production'),'slack-updates',actor.email))return;
  const destination=setting.mode==='engineer'?(await connect(actor.id)).slackId:setting.channelId;
  const job=`digest:${setting.departmentId}:${date}`;
  const existing=await db.query<{status:string;retryAfter:Date|null}>('SELECT status,retry_after AS "retryAfter" FROM slack_deliveries WHERE job_key=$1',[job]);
  if(existing.rows[0]?.status==='sent')return;
  if(existing.rows[0]?.status==='retry'&&existing.rows[0].retryAfter&&existing.rows[0].retryAfter>instant)return;
  const unresolved=await db.query("SELECT 1 FROM slack_deliveries WHERE department_id=$1 AND job_key LIKE 'digest:%' AND status IN ('sending','uncertain') LIMIT 1",[setting.departmentId]);
  if(unresolved.rowCount)throw new AccessError(503,'A previous digest needs delivery reconciliation.');
  const previous=await db.query<{cutoff:Date}>("SELECT max(digest_cutoff) AS cutoff FROM slack_deliveries WHERE department_id=$1 AND job_key LIKE 'digest:%' AND status='sent'",[setting.departmentId]);
  const start=previous.rows[0]?.cutoff??new Date(instant.getTime()-86400000);
  const content=await prepareDigest(db,setting.departmentId,start,instant,date,connection.digest);
  // No published updates: leave delivery and its successful cutoff untouched,
  // so a post later in this scheduling window is still eligible.
  if(!content.sourceIds.length)return;
  await deliver(job,actor,destination,content.text,{...setting,digestCutoff:instant},content.blocks,content.sourceIds);
 }
 const unmatched=new Map<string,number>();
 return {
  async tick() {
   const features=options.features??resolveFeatureConfig({},'production');
   const settings=await db.query<{departmentId:string;mode:'engineer'|'team';engineerId:string;channelId:string}>(`SELECT b.department_id AS "departmentId",b.mode,b.engineer_id AS "engineerId",b.channel_id AS "channelId"
    FROM slack_bot_settings b JOIN departments d ON d.id=b.department_id AND d.deleted_at IS NULL WHERE b.mode<>'off'`);
   let failures=0;
   function failed(error:unknown, operation:string) {
    failures++;
    if (!(error instanceof AccessError) || error.status >= 500) options.onOperationError?.(operation);
   }
   const coachingWork:Array<()=>Promise<void>>=[];
   for(const setting of settings.rows) {
    const people=await db.query<{id:string;email:string}>(`SELECT u.id,u.email FROM users u JOIN memberships m ON m.user_id=u.id
     JOIN approved_emails a ON u.suspended_at IS NULL AND a.email=lower(btrim(u.email)) WHERE m.department_id=$1 AND m.deleted_at IS NULL
     AND ($2='team' OR u.id=$3) ORDER BY u.id`,[setting.departmentId,setting.mode,setting.engineerId]);
    for(const person of people.rows) {
     if(!featureEnabled(features,'slack-updates',person.email))continue;
     const cacheKey=person.id+':'+person.email;
     if((unmatched.get(cacheKey)??0)>now().getTime())continue;
     try {
      const linked=await connect(person.id);
      const preferences=await slackPreferencesStore(db,now).get(person.id);
      const instant=now(),date=localCalendarDay(instant,preferences.timezone);
      const weekday=(new Date(date+'T12:00:00Z').getUTCDay()+6)%7;
      const parts=new Intl.DateTimeFormat('en-GB',{timeZone:preferences.timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(instant);
      const hour=Number(parts.find(part=>part.type==='hour')!.value),minute=Number(parts.find(part=>part.type==='minute')!.value);
      if(preferences.notificationsEnabled&&connection.goalCoaching?.memberIds.has(person.id)) {
       const assess=connection.goalCoaching.assess;
       coachingWork.push(async()=>{
        const coaching=await prepareGoalCoaching(db,assess,linked.person,linked.slackId,date,now());
        if(coaching) {
         const url=origin+'/?page=week&week='+coaching.week+'&view=goals';
         await deliver(coaching.job,linked.person,linked.slackId,coaching.text,{...setting,coaching},[
          {type:'section',text:{type:'plain_text',text:coaching.text||'Review goals in Lantern.'}},
          {type:'actions',elements:[{type:'button',text:{type:'plain_text',text:'Review goals in Lantern'},url}]},
         ]);
        }
       });
      }
      const working=preferences.workdaySchedule?preferences.workdaySchedule.statusToday==='working':preferences.workdays.includes(weekday);
      if(weekday>4||!preferences.notificationsEnabled||!working||hour<10||hour>16||minute>=5)continue;
      await deliver(`reminder:${person.id}:${date}:${hour}:${linked.slackId}`,linked.person,linked.slackId,
       await reminder(linked.person,date,hour),{...setting,date,hour});
     } catch(error) {
      failed(error, 'slack.reminder');
      if(error instanceof AccessError && (error.status===409||error.status===403))unmatched.set(cacheKey,now().getTime()+3600000);
     }
    }
    try {await scheduledDigest(setting);}catch(error) {failed(error, 'slack.digest');}
   }
   for(const work of coachingWork)try {await work();}catch(error) {failed(error, 'slack.goal_coaching');}
   return {failures};
  },
  async test(actorId:string) {
   await slackBotSettingsStore(db,options.ownerEmail).get(actorId);
   const {person,slackId}=await connect(actorId),date=await memberCalendarDay(db,actorId,now());
   const prefix='test:'+actorId+':'+date;
   await deliver(prefix+':reminder',person,slackId,'Lantern bot test.\n\n'+await reminder(person,date,10));
   const content=await prepareDigest(db,person.departmentId,new Date(now().getTime()-86400000),now(),date,connection.digest);
   await deliver(prefix+':digest',person,slackId,'ENGINEER TEST — '+content.text,undefined,content.blocks,content.sourceIds);
   return {status:'sent' as const};
  },
 };
}
