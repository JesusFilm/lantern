import assert from 'node:assert/strict';
import {test} from 'node:test';
import {coachingFixture} from './coach-test-support.js';
import type {SlackConnection} from './slack-bot.js';
import {resolveFeatureConfig} from './features.js';
import {removeMember} from './membership.js';
import type {TeamSlackMessages} from '../shared/team-slack.js';
import {SlackRateLimitError} from './slack-client.js';

test('Slack rate limits suppress repeated upstream reads and Monday rollover replaces the snapshot',async()=>{
 let now=new Date('2026-11-29T10:59:30Z'),calls=0,limited=true;
 const connection:SlackConnection={workspaceId:'TWORK',appId:'AWORK',teamFeeds:[],client:{lookupUserByEmail:async()=>null,postMessage:async()=>{throw Error('no send')},openView:async()=>{},
  readChannelHistory:async()=>{calls++;if(limited)throw new SlackRateLimitError(120);return {messages:[],hasMore:false};},
 }};
 const f=await coachingFixture(undefined,undefined,{slack:connection,now:()=>now});
 try{
  const department=(await f.admin.query('SELECT department_id FROM memberships WHERE user_id=$1',[f.ids.member])).rows[0].department_id;
  connection.teamFeeds!.push({departmentId:department,channelId:'CTEAM',channelName:'ds-nz'});
  const token=await(await f.request('member','/api/team-api-tokens','POST',{name:'TV'})).json();
  const read=()=>fetch(f.origin+'/api/v1/team-slack-messages',{headers:{Authorization:'Bearer '+token.token}});
  let responses=await Promise.all([read(),read()]);
  assert.ok(responses.every(response=>response.status===503&&response.headers.get('retry-after')==='120'));assert.equal(calls,1);
  // A week boundary must still honor the channel's upstream rate limit.
  now=new Date(now.getTime()+61_000);await read();assert.equal(calls,1);
  now=new Date(now.getTime()+60_000);limited=false;
  const data=await(await read()).json() as TeamSlackMessages;assert.equal(calls,2);assert.equal(data.since,'2026-11-29T11:00:00.000Z');
 }finally{await f.close();}
});

test('team Slack feed uses an operator-selected channel and rechecks department access on cached reads',async()=>{
 let calls=0,fail=false;
 const connection:SlackConnection={workspaceId:'TWORK',appId:'AWORK',teamFeeds:[],client:{
  lookupUserByEmail:async()=>null,postMessage:async()=>{throw Error('must not send')},openView:async()=>{},
  readChannelHistory:async(channel,oldest,latest)=>{
   calls++;assert.equal(channel,'CTEAM');assert.equal(oldest,'1795345200');assert.equal(latest,'1795485600');
   if(fail)throw Error('private upstream details');
   return {hasMore:false,messages:[
    {user:'UMEMBER',ts:'1795482000.000001',text:'Hello <@UPEER> &amp; <https://example.test|the team>'},
    {user:'UUNKNOWN',ts:'1795482001.000001',text:'An unmapped colleague'},
    {user:'UOUTSIDE',ts:'1795482002.000001',text:'Channel participant'},
    {user:'UMEMBER',ts:'1795345199.999999',text:'Last week'},
   ]};
  },
 }};
 let now=new Date('2026-11-24T02:00:00Z');
 const f=await coachingFixture(undefined,undefined,{slack:connection,now:()=>now});
 try{
  const department=(await f.admin.query('SELECT department_id FROM memberships WHERE user_id=$1',[f.ids.member])).rows[0].department_id;
  connection.teamFeeds!.push({departmentId:department,channelId:'CTEAM',channelName:'ds-nz'});
  for(const [role,slackId] of [['member','UMEMBER'],['peer','UPEER'],['outsider','UOUTSIDE']] as const)
   await f.admin.query("INSERT INTO slack_accounts(user_id,workspace_id,slack_user_id,matched_email,source) VALUES($1,'TWORK',$2,$3,'email')",[f.ids[role],slackId,role+'@example.test']);
  const token=await(await f.request('member','/api/team-api-tokens','POST',{name:'TV'})).json();
  const outsider=await(await f.request('outsider','/api/team-api-tokens','POST',{name:'Other TV'})).json();
  const read=(bearer=token.token,query='')=>fetch(f.origin+'/api/v1/team-slack-messages'+query,{headers:{Authorization:'Bearer '+bearer}});
  assert.equal((await f.request('member','/api/v1/team-slack-messages')).status,401);
  assert.equal((await read('invalid')).status,401);assert.equal(calls,0);
  assert.equal((await read(outsider.token)).status,404);assert.equal(calls,0);
  assert.equal((await read(token.token,'?channel=COTHER')).status,400);assert.equal(calls,0);
  let response=await read();assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  let data=await response.json() as TeamSlackMessages;assert.equal(data.channel.name,'ds-nz');assert.equal(data.messages.length,3);
  const own=data.messages.find(m=>m.memberId===f.ids.member);
  assert.ok(own);assert.equal(own.text,'Hello peer & the team');assert.equal(own.at,'2026-11-24T01:00:00.000Z');
  assert.equal(data.messages.filter((m:{memberId:string|null})=>m.memberId===null).length,2,'cross-department identities are not exposed');
  assert.equal(JSON.stringify(data).includes(f.ids.outsider),false);
  await read();assert.equal(calls,1,'one Slack read per channel per minute');
  const otherDepartment=(await f.admin.query('SELECT department_id FROM memberships WHERE user_id=$1',[f.ids.outsider])).rows[0].department_id;
  connection.teamFeeds!.push({departmentId:otherDepartment,channelId:'CTEAM',channelName:'ds-nz'});
  const otherData=await(await read(outsider.token)).json() as TeamSlackMessages;
  assert.equal(calls,1,'departments explicitly sharing a channel share its upstream snapshot');
  assert.equal(otherData.messages.find(message=>message.memberId===f.ids.outsider)?.text,'Channel participant');
  assert.equal(JSON.stringify(otherData).includes(f.ids.member),false,'shared history never shares author mappings');
  await removeMember(f.admin,f.ids.peer);
  data=await(await read()).json() as TeamSlackMessages;assert.equal(data.messages.find(m=>m.memberId===f.ids.member)!.text,'Hello Slack member & the team');
  now=new Date(now.getTime()+61_000);fail=true;
  response=await read();assert.equal(response.status,503);assert.doesNotMatch(await response.text(),/private upstream details/);
  await f.request('member','/api/team-api-tokens/'+token.id,'DELETE');assert.equal((await read()).status,401);
 }finally{await f.close();}
});

test('team Slack messages are hidden without the team API flag or feed configuration',async()=>{
 const f=await coachingFixture(undefined,resolveFeatureConfig({LANTERN_FEATURES:'team-api=off'},'local'));
 try{assert.equal((await f.request('member','/api/v1/team-slack-messages')).status,404);}finally{await f.close();}
 const unconfigured=await coachingFixture();
 try{
  const token=await(await unconfigured.request('member','/api/team-api-tokens','POST',{name:'TV'})).json();
  assert.equal((await fetch(unconfigured.origin+'/api/v1/team-slack-messages',{headers:{Authorization:'Bearer '+token.token}})).status,404);
 }finally{await unconfigured.close();}
});
