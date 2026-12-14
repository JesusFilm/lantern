import type {Pool} from 'pg';
import type {SlackConnection,SlackHistory} from './slack-bot.js';
import type {TeamAPIActor} from './team-api-tokens.js';
import {AccessError,membership} from './membership.js';
import {SlackRateLimitError} from './slack-client.js';
import type {TeamSlackMessages} from '../shared/team-slack.js';

/** Only operator-selected channels; Slack credentials and raw identities stay here. */
export function teamSlackFeed(db:Pool,connection:SlackConnection|undefined,now:()=>Date){
 const cache=new Map<string,{until:number;week:string;result:Promise<SlackHistory>}>();
 let retryUntil=0;
 return async(actor:TeamAPIActor):Promise<TeamSlackMessages>=>{
  const feed=connection?.teamFeeds?.find(value=>value.departmentId===actor.departmentId);
  const read=connection?.client.readChannelHistory;
  if(!connection||!feed||!read)throw new AccessError(404,'Slack feed is not configured for this department.');
  const instant=now();
  if(instant.getTime()<retryUntil)throw new SlackRateLimitError(Math.ceil((retryUntil-instant.getTime())/1000));
  const start=await db.query<{since:Date}>(`SELECT date_trunc('week',$1::timestamptz AT TIME ZONE 'Pacific/Auckland') AT TIME ZONE 'Pacific/Auckland' AS since`,[instant]);
  const since=start.rows[0]!.since.toISOString(),oldest=String(start.rows[0]!.since.getTime()/1000);
  let saved=cache.get(feed.channelId);
  if(!saved||saved.week!==since||saved.until<=instant.getTime()){
   saved={until:instant.getTime()+60000,week:since,result:read(feed.channelId,oldest,String(instant.getTime()/1000))};
   cache.set(feed.channelId,saved);
  }
  let history:SlackHistory;
  try{history=await saved.result;}catch(error){
   if(error instanceof SlackRateLimitError){retryUntil=Math.max(retryUntil,instant.getTime()+error.retryAfterSeconds*1000);saved.until=retryUntil;throw error;}
   throw new AccessError(503,'Slack messages are temporarily unavailable.');
  }
  // Authorization and mappings are live even when the channel snapshot is cached.
  const current=await membership(db,actor.id);
  if(current?.id!==actor.departmentId)throw new AccessError(403,'Active department membership is required.');
  const people=await db.query<{id:string;name:string;slackId:string}>(`SELECT u.id,u.name,a.slack_user_id AS "slackId"
   FROM slack_accounts a JOIN users u ON u.id=a.user_id JOIN memberships m ON m.user_id=u.id
   JOIN approved_emails approved ON approved.email=lower(btrim(u.email))
   WHERE a.workspace_id=$1 AND m.department_id=$2 AND m.deleted_at IS NULL AND u.suspended_at IS NULL
   AND (a.source='owner' OR a.matched_email=lower(btrim(u.email)))`,[connection.workspaceId,actor.departmentId]);
  const names=new Map(people.rows.map(person=>[person.slackId,person]));
  const text=(value:string)=>value
   .replace(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g,(_match,id:string)=>names.get(id)?.name??'Slack member')
   .replace(/<#[A-Z0-9]+\|([^>]+)>/g,'#$1')
   .replace(/<((?:https?:\/\/|mailto:)[^>|]+)(?:\|([^>]+))?>/g,(_match,url:string,label:string|undefined)=>label??url)
   .replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
  return {channel:{id:feed.channelId,name:feed.channelName},since,hasMore:history.hasMore,
   messages:history.messages.filter(message=>Number(message.ts)>=Number(oldest)&&Number(message.ts)<=instant.getTime()/1000)
    .map(message=>({id:feed.channelId+':'+message.ts,memberId:names.get(message.user)?.id??null,
     text:text(message.text),at:new Date(Number(message.ts)*1000).toISOString()}))};
 };
}
