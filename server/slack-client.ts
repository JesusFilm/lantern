import type {SlackClient} from './slack-bot.js';
import {AccessError} from './membership.js';

function record(value:unknown):value is Record<string,unknown> {
 return !!value&&typeof value==='object'&&!Array.isArray(value);
}

/** Fixed Slack origin; redirects and remote error details never cross this seam. */
export function createSlackClient(options:{token:string;workspaceId:string;fetch?:typeof fetch}):SlackClient {
 const request=options.fetch??fetch;
 async function call(method:string,body:Record<string,unknown>,form=false) {
  try {
   const response=await request('https://slack.com/api/'+method,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer '+options.token,'Content-Type':form?'application/x-www-form-urlencoded':'application/json'},
    body:form?new URLSearchParams(body as Record<string,string>):JSON.stringify(body),
   });
   if(!response.ok||!response.body)throw new Error();
   const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
   try {
    for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>512000)throw new Error();chunks.push(next.value);}
   } finally {await reader.cancel();}
   const value:unknown=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   if(!record(value))throw new Error();
   return value;
  } catch {throw new AccessError(503,'Slack is temporarily unavailable.');}
 }
 function requireSuccess(value:Record<string,unknown>) {
  if(value.ok!==true)throw new AccessError(503,'Slack could not confirm the operation.');
 }
 return {
  async lookupUserByEmail(email) {
   const value=await call('users.lookupByEmail',{email},true);
   if(value.ok===false&&value.error==='users_not_found')return null;
   requireSuccess(value);
   const user=value.user;
   if(!record(user)||!record(user.profile))throw new AccessError(503,'Slack returned an invalid account.');
   if(user.deleted||user.is_bot||user.is_app_user||user.team_id!==options.workspaceId)return null;
   if(typeof user.id!=='string'||!/^[UW][A-Z0-9]+$/.test(user.id)||typeof user.profile.email!=='string')throw new AccessError(503,'Slack returned an invalid account.');
   return {id:user.id,email:user.profile.email,workspaceId:options.workspaceId};
  },
  async postMessage(message) {
   const value=await call('chat.postMessage',{...message,mrkdwn:false,unfurl_links:false,unfurl_media:false});
   requireSuccess(value);
   if(typeof value.channel!=='string'||typeof value.ts!=='string'||!/^\d+\.\d+$/.test(value.ts))throw new AccessError(503,'Slack returned an invalid delivery receipt.');
   return {channel:value.channel,ts:value.ts};
  },
  async openView(triggerId,view) {requireSuccess(await call('views.open',{trigger_id:triggerId,view}));},
 };
}
