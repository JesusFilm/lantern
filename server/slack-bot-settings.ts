import type {Pool,PoolClient} from 'pg';
import type {SlackBotSettings} from '../shared/slack.js';
import {AccessError,membership,membershipWrite} from './membership.js';

export function slackBotSettingsStore(db:Pool,ownerEmail?:string) {
 async function owned<T>(actorId:string,work:(client:PoolClient,department:string)=>Promise<T>) {
  return membershipWrite(db,async client=>{
   const actor=await client.query<{email:string}>('SELECT email FROM users WHERE id=$1',[actorId]);
   const department=await membership(client,actorId);
   if(!ownerEmail || actor.rows[0]?.email.trim().toLowerCase()!==ownerEmail.trim().toLowerCase() || !department)
    throw new AccessError(403,'Only the configured owner with active membership can control the bot.');
   return work(client,department.id);
  });
 }
 async function read(client:PoolClient,department:string,actorId:string) {
  const saved=await client.query<SlackBotSettings>(`SELECT mode,channel_id AS "channelId",engineer_id AS "engineerId"
   FROM slack_bot_settings WHERE department_id=$1`,[department]);
  const members=await client.query<{id:string;name:string}>(`SELECT u.id,u.name FROM users u JOIN memberships m ON m.user_id=u.id
   JOIN approved_emails a ON u.suspended_at IS NULL AND a.email=lower(btrim(u.email)) WHERE m.department_id=$1 AND m.deleted_at IS NULL ORDER BY lower(u.name),u.id`,[department]);
  return {...(saved.rows[0]??{mode:'off' as const,channelId:'',engineerId:actorId}),members:members.rows};
 }
 return {
  get:(actorId:string)=>owned(actorId,(client,department)=>read(client,department,actorId)),
  put:(actorId:string,input:SlackBotSettings)=>owned(actorId,async(client,department)=>{
   if(!['off','engineer','team'].includes(input.mode) || typeof input.channelId!=='string' || !/^(?:[CG][A-Z0-9]{2,79})?$/.test(input.channelId)
    || input.mode==='team'&&!input.channelId || typeof input.engineerId!=='string' || !/^[a-f0-9-]{36}$/i.test(input.engineerId))
    throw new AccessError(400,'Choose a delivery mode, Slack channel and engineer.');
   const state=await read(client,department,actorId);
   if(!state.members.some(member=>member.id===input.engineerId))throw new AccessError(400,'Choose an active member of your department as engineer.');
   await client.query(`INSERT INTO slack_bot_settings(department_id,mode,channel_id,engineer_id,updated_by)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(department_id) DO UPDATE SET mode=EXCLUDED.mode,channel_id=EXCLUDED.channel_id,
    engineer_id=EXCLUDED.engineer_id,updated_by=EXCLUDED.updated_by,updated_at=now()`,[department,input.mode,input.channelId,input.engineerId,actorId]);
   return read(client,department,actorId);
  }),
 };
}
