import type {Pool} from 'pg';
import {AccessError,membership,membershipWrite} from './membership.js';
import {normalizeEmail,isAdmitted} from './admission.js';
import {validateSlackPreferences} from './slack-preferences.js';
import {date} from './week-date.js';

function object(value:unknown,keys:string[]):asserts value is Record<string,unknown> {
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))throw new AccessError(400,'Invalid pilot import.');
}
function uuid(value:unknown):value is string {return typeof value==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);}
function invalid():never {throw new AccessError(400,'Invalid pilot import.');}

/** Operator-only import: requires the scoped admin connection, never a web route. */
export async function importSlackPilot(db:Pool,input:unknown,ownerEmail:string|undefined) {
 object(input,['workspaceId','departmentId','engineerId','channelId','recipients','deliveries']);
 const {workspaceId,departmentId,engineerId,channelId,recipients,deliveries}=input;
 if(typeof workspaceId!=='string'||!/^T[A-Z0-9]+$/.test(workspaceId)||!uuid(departmentId)||!uuid(engineerId)
  ||typeof channelId!=='string'||!/^C[A-Z0-9]+$/.test(channelId)||!Array.isArray(recipients)||recipients.length>1000||!Array.isArray(deliveries)||deliveries.length>10000)invalid();
 return membershipWrite(db,async client=>{
  if(!ownerEmail)throw new AccessError(403,'Configure the bot owner before importing.');
  const owners=await client.query<{id:string;email:string}>('SELECT id,email FROM users WHERE lower(btrim(email))=$1',[normalizeEmail(ownerEmail)]);
  const owner=owners.rows[0];
  if(owners.rowCount!==1||!owner||!await isAdmitted(client,owner)||(await membership(client,owner.id))?.id!==departmentId)
   throw new AccessError(403,'The configured owner needs active membership in the import department.');
  if((await membership(client,engineerId))?.id!==departmentId)throw new AccessError(400,'The engineer needs active department membership.');
  const settings=await client.query<{mode:string}>('SELECT mode FROM slack_bot_settings WHERE department_id=$1',[departmentId]);
  if(settings.rows[0]&&settings.rows[0].mode!=='off')throw new AccessError(409,'Pause production delivery before importing.');
  const members=new Map<string,string>();
  for(const person of recipients) {
   object(person,['memberId','slackId','matchedEmail','source','timezone','workdays','notificationsEnabled']);
   if(!uuid(person.memberId)||typeof person.slackId!=='string'||!/^[UW][A-Z0-9]+$/.test(person.slackId)||typeof person.matchedEmail!=='string'
    ||!['email','owner'].includes(String(person.source))||typeof person.timezone!=='string'||!Array.isArray(person.workdays)||!person.workdays.every(day=>typeof day==='number')
    ||person.notificationsEnabled!==undefined&&typeof person.notificationsEnabled!=='boolean'||members.has(person.memberId)||[...members.values()].includes(person.slackId))invalid();
   const preferences=validateSlackPreferences({timezone:person.timezone,workdays:person.workdays,notificationsEnabled:person.notificationsEnabled??true});
   const user=(await client.query<{id:string;email:string}>('SELECT id,email FROM users WHERE id=$1',[person.memberId])).rows[0];
   if(!user||!await isAdmitted(client,user)||(await membership(client,user.id))?.id!==departmentId)throw new AccessError(400,'Every imported member needs active approved department membership.');
   const email=normalizeEmail(user.email);
   if(person.source==='email'&&normalizeEmail(person.matchedEmail)!==email)throw new AccessError(409,'An imported account email conflicts with Lantern.');
   const existing=await client.query<{userId:string;workspace:string;slackId:string}>('SELECT user_id AS "userId",workspace_id AS workspace,slack_user_id AS "slackId" FROM slack_accounts WHERE user_id=$1 OR (workspace_id=$2 AND slack_user_id=$3)',[user.id,workspaceId,person.slackId]);
   if(existing.rows.some(row=>row.userId!==user.id||row.workspace!==workspaceId||row.slackId!==person.slackId))throw new AccessError(409,'An imported Slack mapping conflicts with an existing account.');
   await client.query(`INSERT INTO slack_accounts(user_id,workspace_id,slack_user_id,matched_email,source) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,[user.id,workspaceId,person.slackId,email,person.source]);
   await client.query(`INSERT INTO slack_preferences(user_id,department_id,timezone,workdays,notifications_enabled) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,[user.id,departmentId,preferences.timezone,JSON.stringify(preferences.workdays),preferences.notificationsEnabled]);
   members.set(user.id,person.slackId);
  }
  if(!members.has(engineerId))throw new AccessError(400,'Include the engineer in the verified import.');
  for(const receipt of deliveries) {
   object(receipt,['job','channel','messageTs','cutoff']);
   if(typeof receipt.job!=='string'||typeof receipt.channel!=='string'||!/^D[A-Z0-9]+$|^C[A-Z0-9]+$/.test(receipt.channel)||typeof receipt.messageTs!=='string'||!/^\d+\.\d+$/.test(receipt.messageTs))invalid();
   const parts=receipt.job.split(':');let cutoff:Date|null=null;
   if(parts[0]==='reminder') {
    if(parts.length!==5||members.get(parts[1]!)!==parts[4]||!date(parts[2])||!/^1[0-6]$/.test(parts[3]!)||receipt.cutoff!==undefined)invalid();
   } else if(parts[0]==='digest') {
    if(parts.length!==3||parts[1]!==departmentId||!date(parts[2])||typeof receipt.cutoff!=='string'||!Number.isFinite(Date.parse(receipt.cutoff)))invalid();
    cutoff=new Date(receipt.cutoff);
   } else invalid();
   const existing=await client.query<{status:string;channel:string;messageTs:string;cutoff:Date|null}>('SELECT status,channel_id AS channel,message_ts AS "messageTs",digest_cutoff AS cutoff FROM slack_deliveries WHERE job_key=$1',[receipt.job]);
   if(existing.rows.some(row=>row.status!=='sent'||row.channel!==receipt.channel||row.messageTs!==receipt.messageTs||row.cutoff?.getTime()!==cutoff?.getTime()))throw new AccessError(409,'An imported delivery conflicts with an existing receipt.');
   await client.query(`INSERT INTO slack_deliveries(job_key,department_id,status,channel_id,message_ts,digest_cutoff) VALUES($1,$2,'sent',$3,$4,$5) ON CONFLICT DO NOTHING`,[receipt.job,departmentId,receipt.channel,receipt.messageTs,cutoff]);
  }
  await client.query(`INSERT INTO slack_bot_settings(department_id,mode,channel_id,engineer_id,updated_by) VALUES($1,'off',$2,$3,$4) ON CONFLICT DO NOTHING`,[departmentId,channelId,engineerId,owner.id]);
  return {members:members.size,deliveries:deliveries.length,mode:'off' as const};
 });
}
