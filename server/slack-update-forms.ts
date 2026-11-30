import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {SlackConnection,SlackUser} from './slack-bot.js';
import {AccessError,membership,membershipWrite} from './membership.js';
import {isAdmitted,normalizeEmail} from './admission.js';
import {featureEnabled,requireFeature,type FeatureConfig} from './features.js';
import {memberCalendarDay} from './slack-preferences.js';
import {weeklyStore} from './weekly.js';

interface Form {
 id:string;userId:string;departmentId:string;workspaceId:string;slackId:string;
 date:string;week:string;planVersion:number;baseDraftId:string|null;basePublicationId:string|null;
 explicitPublishing:boolean;expiresAt:Date;submissionHash:string|null;updateId:string|null;
}

/** Owns the nonce, author binding and atomic publication/replay receipt. */
export function slackUpdateForms(db:Pool,connection:SlackConnection,features:FeatureConfig,now:()=>Date) {
 async function actor(client:PoolClient,slackId:unknown,remote?:SlackUser|null) {
  if(typeof slackId!=='string')throw new AccessError(403,'No connected Slack member was found.');
  const result=await client.query<{id:string;email:string;source:string;matchedEmail:string}>(`SELECT u.id,u.email,a.source,a.matched_email AS "matchedEmail"
   FROM slack_accounts a JOIN users u ON u.id=a.user_id WHERE a.workspace_id=$1 AND a.slack_user_id=$2`,[connection!.workspaceId,slackId]);
  let person=result.rows[0];
  if(!person&&remote&&remote.id===slackId&&remote.workspaceId===connection.workspaceId) {
   const email=normalizeEmail(remote.email);
   const users=await client.query<{id:string;email:string}>('SELECT id,email FROM users WHERE lower(btrim(email))=$1',[email]);
   const user=users.rows[0];
   if(users.rowCount!==1||!user||!await isAdmitted(client,user)||!await membership(client,user.id))throw new AccessError(403,'No connected Slack member was found.');
   requireFeature(features,'slack-updates',user.email);
   const existing=await client.query('SELECT 1 FROM slack_accounts WHERE user_id=$1 OR (workspace_id=$2 AND slack_user_id=$3)',[user.id,connection.workspaceId,slackId]);
   if(existing.rowCount)throw new AccessError(409,'This account needs an owner to resolve its Slack mapping.');
   try {await client.query("INSERT INTO slack_accounts(user_id,workspace_id,slack_user_id,matched_email,source) VALUES($1,$2,$3,$4,'email')",[user.id,connection.workspaceId,slackId,email]);}
   catch(error){if(error&&typeof error==='object'&&'code' in error&&error.code==='23505')throw new AccessError(409,'This account needs an owner to resolve its Slack mapping.');throw error;}
   person={...user,source:'email',matchedEmail:email};
  }
  if(!person||!await isAdmitted(client,person)||person.source==='email'&&normalizeEmail(person.email)!==person.matchedEmail)
   throw new AccessError(403,'No connected Slack member was found.');
  const department=await membership(client,person.id);
  if(!department)throw new AccessError(403,'Active department membership is required.');
  requireFeature(features,'slack-updates',person.email);
  return {...person,departmentId:department.id,slackId};
 }
 return {
  async open(slackId:unknown) {
   if(typeof slackId!=='string'||!/^[UW][A-Z0-9]+$/.test(slackId))throw new AccessError(403,'No connected Slack member was found.');
   const existing=await db.query('SELECT 1 FROM slack_accounts WHERE workspace_id=$1 AND slack_user_id=$2',[connection.workspaceId,slackId]);
   const remote=existing.rowCount?undefined:await connection.client.lookupUserById?.(slackId);
   return membershipWrite(db,async client=>{
    const person=await actor(client,slackId,remote),date=await memberCalendarDay(client,person.id,now());
    const monday=new Date(date+'T12:00:00Z');monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
    const week=monday.toISOString().slice(0,10),store=weeklyStore(db,now,client,features),saved=await store.get(person.id,week),plan=saved.plans.at(-1);
    if(!plan)throw new AccessError(409,'Save this week’s goals in Lantern before posting an update.');
    const explicit=featureEnabled(features,'weekly-publishing',person.email),draft=saved.drafts?.find(item=>item.date===date),published=saved.updates.find(item=>item.date===date);
    const current=explicit&&draft&&!draft.supersededByPublication?draft:published;
    if(current?.body&&current.body.length>3000)return {type:'modal',callback_id:'lantern-update-read-only',title:{type:'plain_text',text:'Daily update'},close:{type:'plain_text',text:'Close'},blocks:[
     {type:'section',text:{type:'plain_text',text:'Your saved update is longer than Slack’s 3,000-character input limit. Edit it in Lantern. Your full text is unchanged.'}},
     ...Array.from({length:Math.ceil(current.body.length/2000)},(_,index)=>({type:'section',text:{type:'plain_text',text:current.body.slice(index*2000,(index+1)*2000)}})),
    ]};
    const id=randomUUID();
    await client.query(`INSERT INTO slack_update_forms(id,user_id,department_id,workspace_id,slack_user_id,update_date,week_start,plan_version,base_draft_id,base_publication_id,explicit_publishing,expires_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[id,person.id,person.departmentId,connection!.workspaceId,person.slackId,date,week,plan.version,draft?.id??null,published?.id??null,explicit,new Date(now().getTime()+1200000)]);
    return {type:'modal',callback_id:'lantern-update',private_metadata:id,title:{type:'plain_text',text:'Daily update'},submit:{type:'plain_text',text:published?'Update':'Post update'},close:{type:'plain_text',text:'Cancel'},blocks:[
     {type:'section',text:{type:'plain_text',text:'Post your update for '+date+'. Your existing goal statuses are kept. This shares the update with your department.'}},
     {type:'input',block_id:'update',label:{type:'plain_text',text:'Your update'},element:{type:'plain_text_input',action_id:'body',multiline:true,max_length:3000,...(current?.body?{initial_value:current.body}:{})}},
    ]};
   });
  },
  async submit(slackId:unknown,formId:string,body:string) {
   if(!body.trim()||body.length>3000)throw new AccessError(400,'Write an update using 1–3,000 characters. For longer updates, use Lantern.');
   await membershipWrite(db,async client=>{
    const person=await actor(client,slackId);
    const result=await client.query<Form>(`SELECT id,user_id AS "userId",department_id AS "departmentId",workspace_id AS "workspaceId",slack_user_id AS "slackId",
     to_char(update_date,'YYYY-MM-DD') AS date,to_char(week_start,'YYYY-MM-DD') AS week,plan_version AS "planVersion",base_draft_id AS "baseDraftId",base_publication_id AS "basePublicationId",
     explicit_publishing AS "explicitPublishing",expires_at AS "expiresAt",submission_hash AS "submissionHash",update_id AS "updateId" FROM slack_update_forms WHERE id=$1`,[formId]);
    const form=result.rows[0];
    if(!form||form.userId!==person.id||form.departmentId!==person.departmentId||form.workspaceId!==connection!.workspaceId||form.slackId!==person.slackId)
     throw new AccessError(403,'This update form does not belong to your current account.');
    const hash=createHash('sha256').update(body).digest('hex');
    if(form.updateId){if(form.submissionHash!==hash)throw new AccessError(409,'This form was already posted. Open /lantern again to edit it.');return;}
    if(form.expiresAt.getTime()<now().getTime()||form.date!==await memberCalendarDay(client,person.id,now()))throw new AccessError(409,'The date or form has changed. Keep your text and open /lantern again.');
    if(form.explicitPublishing!==featureEnabled(features,'weekly-publishing',person.email))throw new AccessError(409,'Posting settings changed. Open /lantern again.');
    const store=weeklyStore(db,now,client,features),saved=await store.get(person.id,form.week),draft=saved.drafts?.find(item=>item.date===form.date),published=saved.updates.find(item=>item.date===form.date);
    if(saved.plans.at(-1)?.version!==form.planVersion||(draft?.id??null)!==form.baseDraftId||(published?.id??null)!==form.basePublicationId)
     throw new AccessError(409,'Your goals or update changed in Lantern. Keep your text and open /lantern again.');
    const current=form.explicitPublishing&&draft&&!draft.supersededByPublication?draft:published;
    const next=await store.addUpdate(person.id,form.week,{date:form.date,body,planVersion:form.planVersion,goalStatuses:(current?.goalStatuses??[]).filter(status=>saved.plans.at(-1)!.goals.some(goal=>goal.id===status.goalId))},form.explicitPublishing);
    const entry=form.explicitPublishing?next.drafts!.find(item=>item.date===form.date)!:next.updates.find(item=>item.date===form.date)!;
    if(form.explicitPublishing)await store.publish(person.id,form.week,entry.id);
    await client.query('UPDATE slack_update_forms SET submission_hash=$2,update_id=$3 WHERE id=$1',[form.id,hash,entry.id]);
   });
  },
 };
}
