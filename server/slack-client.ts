import type {SlackClient} from './slack-bot.js';
import {AccessError} from './membership.js';

/** HTTP 429 confirms rejection; it must never be mistaken for an ambiguous send. */
export class SlackRateLimitError extends AccessError {
 constructor(public readonly retryAfterSeconds:number) {super(503,'Slack rate limit reached. Retry after the stated delay.');}
}

function record(value:unknown):value is Record<string,unknown> {
 return !!value&&typeof value==='object'&&!Array.isArray(value);
}

/** Fixed Slack origin; redirects and remote error details never cross this seam. */
export function createSlackClient(options:{token:string;workspaceId:string;fetch?:typeof fetch}):SlackClient {
 const request=options.fetch??fetch;
 async function call(method:string,body:Record<string,unknown>,form=false,timeoutMs=15000) {
  try {
   const response=await request('https://slack.com/api/'+method,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(timeoutMs),
    headers:{Authorization:'Bearer '+options.token,'Content-Type':form?'application/x-www-form-urlencoded':'application/json'},
    body:form?new URLSearchParams(body as Record<string,string>):JSON.stringify(body),
   });
   if(!response.ok) {
    await response.body?.cancel();
    if(response.status===429) {
     const seconds=Number(response.headers.get('Retry-After'));
     throw new SlackRateLimitError(Number.isSafeInteger(seconds)&&seconds>0?Math.min(seconds,86400):60);
    }
    throw new Error();
   }
   if(!response.body)throw new Error();
   const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
   try {
    for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>512000)throw new Error();chunks.push(next.value);}
   } finally {await reader.cancel();}
   const value:unknown=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   if(!record(value))throw new Error();
   return value;
  } catch(error) {if(error instanceof SlackRateLimitError)throw error;throw new AccessError(503,'Slack is temporarily unavailable.');}
 }
 function requireSuccess(value:Record<string,unknown>) {
  if(value.ok!==true)throw new AccessError(503,'Slack could not confirm the operation.');
 }
 function verifiedUser(value:Record<string,unknown>) {
  if(value.ok===false&&['users_not_found','user_not_found'].includes(String(value.error)))return null;
  requireSuccess(value);
  const user=value.user;
  if(!record(user)||!record(user.profile))throw new AccessError(503,'Slack returned an invalid account.');
  if(user.deleted||user.is_bot||user.is_app_user||user.team_id!==options.workspaceId)return null;
  if(typeof user.id!=='string'||!/^[UW][A-Z0-9]+$/.test(user.id)||typeof user.profile.email!=='string')throw new AccessError(503,'Slack returned an invalid account.');
  return {id:user.id,email:user.profile.email,workspaceId:options.workspaceId};
 }
 return {
  async readChannelHistory(channelId,oldest,latest) {
   if(!/^C[A-Z0-9]+$/.test(channelId)||![oldest,latest].every(value=>/^\d+(?:\.\d+)?$/.test(value)))throw new AccessError(400,'Invalid Slack history request.');
   // Leave time for Lantern to respond within the TV controller's eight-second deadline.
   const value=await call('conversations.history',{channel:channelId,oldest,latest,limit:'100',inclusive:'true'},true,6000);
   requireSuccess(value);
   if(!Array.isArray(value.messages)||value.messages.length>100)throw new AccessError(503,'Slack returned invalid messages.');
   const messages=[];
   for(const message of value.messages){
    if(!record(message))throw new AccessError(503,'Slack returned invalid messages.');
    if(message.bot_id||message.bot_profile||message.subtype&&!['file_share','thread_broadcast'].includes(String(message.subtype)))continue;
    if(typeof message.user!=='string'||!/^[UW][A-Z0-9]+$/.test(message.user))continue;
    if(typeof message.ts!=='string'||!/^\d{10}\.\d{6}$/.test(message.ts)||typeof message.text!=='string'||message.text.length>40000)
     throw new AccessError(503,'Slack returned invalid messages.');
    if(message.text.trim())messages.push({user:message.user,ts:message.ts,text:message.text});
   }
   return {messages,hasMore:value.has_more===true};
  },
  async lookupUserByEmail(email) {
   return verifiedUser(await call('users.lookupByEmail',{email},true));
  },
  async lookupUserById(slackId) {
   if(!/^[UW][A-Z0-9]+$/.test(slackId))return null;
   const user=verifiedUser(await call('users.info',{user:slackId}));
   return user?.id===slackId?user:null;
  },
  async postMessage(message) {
   const value=await call('chat.postMessage',{...message,mrkdwn:false,unfurl_links:false,unfurl_media:false});
   requireSuccess(value);
   if(typeof value.channel!=='string'||typeof value.ts!=='string'||!/^\d+\.\d+$/.test(value.ts))throw new AccessError(503,'Slack returned an invalid delivery receipt.');
   return {channel:value.channel,ts:value.ts};
  },
  async pushView(triggerId,view) {requireSuccess(await call('views.push',{trigger_id:triggerId,view}));},
  async updateView(viewId,view,hash) {
   const value=await call('views.update',{view_id:viewId,view,...(hash?{hash}:{})});
   // A newer parent view already won; never replace it with a delayed retry.
   if(hash&&value.ok===false&&value.error==='hash_conflict')return;
   requireSuccess(value);
  },
  async openView(triggerId,view) {requireSuccess(await call('views.open',{trigger_id:triggerId,view}));},
 };
}
