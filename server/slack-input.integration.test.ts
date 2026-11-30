import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {test} from 'node:test';
import {coachingFixture} from './coach-test-support.js';
import {resolveFeatureConfig} from './features.js';

async function formError(response:Response) {
 const value=await response.json();
 assert.ok(value&&typeof value==='object'&&'response_action' in value&&'errors' in value);
 const errors=value.errors;
 assert.ok(errors&&typeof errors==='object'&&'update' in errors&&typeof errors.update==='string');
 return {response_action:value.response_action,errors:{update:errors.update}};
}

async function world(publishing=true) {
 const views:Array<Record<string,any>>=[],secret='a'.repeat(32);
 let time=new Date('2026-11-30T03:30:00Z');
 const slack={workspaceId:'TWORK',appId:'AWORK',signingSecret:secret,client:{
  lookupUserByEmail:async(email:string)=>({id:'UMEMBER',email,workspaceId:'TWORK'}),
  postMessage:async(message:{channel:string})=>({channel:message.channel,ts:'123.456'}),
  openView:async(_trigger:string,view:Record<string,unknown>)=>{views.push(view);},
 }};
 const configured=resolveFeatureConfig({LANTERN_FEATURES:publishing?'':'weekly-publishing=off'},'local');
 const features={...configured,states:new Map(configured.states)};
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack,now:()=>time});
 async function signed(path:string,fields:Record<string,string>,valid=true,timestamp=String(time.getTime()/1000)) {
  const body=new URLSearchParams(fields).toString();
  const signature='v0='+createHmac('sha256',secret).update('v0:'+timestamp+':'+body).digest('hex');
  return fetch(f.origin+path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','X-Slack-Request-Timestamp':timestamp,'X-Slack-Signature':valid?signature:'v0='+'0'.repeat(64)},body});
 }
 const command={team_id:'TWORK',api_app_id:'AWORK',user_id:'UMEMBER',trigger_id:'trigger-1',command:'/lantern'};
 async function open() {
  const response=await signed('/integrations/slack/commands',command);assert.equal(response.status,200,await response.text());
  return views.at(-1)!;
 }
 function payload(view:Record<string,any>,body='Released search safely.') {
  return {type:'view_submission',team:{id:'TWORK'},api_app_id:'AWORK',user:{id:'UMEMBER'},view:{callback_id:'lantern-update',private_metadata:view.private_metadata,state:{values:{update:{body:{value:body}}}}}};
 }
 const submit=(value:ReturnType<typeof payload>)=>signed('/integrations/slack/actions',{payload:JSON.stringify(value)});
 assert.equal((await f.request('member','/api/slack/bot/test','POST',{})).status,200);
 assert.equal((await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:0,goals:[{text:'Release search',links:[]}]})).status,201);
 return {...f,views,features,command,signed,open,payload,submit,setTime:(value:string)=>{time=new Date(value);}};
}

test('signed Slack forms post only for their linked member and replay without duplicate points',async()=>{
 const f=await world();
 try {
  assert.equal((await f.signed('/integrations/slack/commands',f.command,false)).status,401);
  assert.equal(f.views.length,0);
  const payload=f.payload(await f.open());
  const posted=await f.submit(payload);
  assert.equal(posted.status,200);assert.deepEqual(await posted.json(),{});
  const record=await (await f.request('member','/api/weeks/2026-11-30')).json();
  assert.equal(record.updates.length,1);assert.equal(record.updates[0].body,'Released search safely.');
  assert.equal(record.updates[0].points,5);
  const retries=await Promise.all([f.submit(payload),f.submit(payload)]);
  for(const response of retries){assert.equal(response.status,200);assert.deepEqual(await response.json(),{});}
  assert.equal((await f.admin.query('SELECT 1 FROM daily_updates')).rowCount,1);
  assert.equal((await f.admin.query('SELECT 1 FROM daily_update_points')).rowCount,1);
  payload.user.id='UPEER';assert.equal((await f.submit(payload)).status,403);
 } finally {await f.close();}
});

test('Slack rejects forged, expired, wrong-workspace, wrong-app, unlinked and hidden requests',async()=>{
 const f=await world();
 try {
  for(const patch of [{team_id:'TOTHER'},{api_app_id:'AOTHER'},{user_id:'UUNKNOWN'}])assert.equal((await f.signed('/integrations/slack/commands',{...f.command,...patch})).status,403);
  assert.equal((await f.signed('/integrations/slack/commands',f.command,true,'1796000000')).status,401);
  f.features.states.set('slack-updates','off');
  assert.equal((await f.signed('/integrations/slack/commands',f.command)).status,404);
  assert.equal(f.views.length,0);
 } finally {await f.close();}
});

test('Slack preserves existing private goal statuses and refuses a form when newer browser work exists',async()=>{
 const f=await world();
 try {
  const plan=await (await f.request('member','/api/weeks/2026-11-30')).json();
  const status={goalId:plan.plans[0].goals[0].id,status:'done'};
  const draft={date:'2026-11-30',body:'Private draft text.',planVersion:1,goalStatuses:[status]};
  assert.equal((await f.request('member','/api/weeks/2026-11-30/drafts','POST',draft)).status,201);
  const view=await f.open();
  assert.equal(view.blocks[1].element.initial_value,'Private draft text.');
  assert.deepEqual(await (await f.submit(f.payload(view))).json(),{});
  const record=await (await f.request('member','/api/weeks/2026-11-30')).json();
  assert.deepEqual(record.updates[0].goalStatuses,[status]);
  const stale=await f.open();
  assert.equal((await f.request('member','/api/weeks/2026-11-30/drafts','POST',{...draft,body:'Newer browser draft.'})).status,201);
  const rejected=await formError(await f.submit(f.payload(stale,'Older Slack edit.')));
  assert.equal(rejected.response_action,'errors');assert.match(rejected.errors.update,/changed/);
  const after=await (await f.request('member','/api/weeks/2026-11-30')).json();
  assert.equal(after.drafts[0].body,'Newer browser draft.');assert.equal(after.updates[0].body,'Released search safely.');
  assert.equal((await f.admin.query('SELECT 1 FROM daily_update_points')).rowCount,1);
 } finally {await f.close();}
});

test('Slack uses the personal update date and refuses forms after expiry, date rollover or membership removal',async()=>{
 const f=await world();
 try {
  await f.request('member','/api/slack/preferences','PUT',{timezone:'America/Los_Angeles',workdays:[0,1,2,3,4],notificationsEnabled:true});
  await f.request('member','/api/weeks/2026-11-23/plans','POST',{version:0,goals:[{text:'Sunday release',links:[]}]});
  const view=await f.open();assert.match(view.blocks[0].text.text,/2026-11-29/);
  assert.deepEqual(await (await f.submit(f.payload(view))).json(),{});
  const record=await (await f.request('member','/api/weeks/2026-11-23')).json();assert.equal(record.updates[0].date,'2026-11-29');
  const stale=await f.open();
  f.setTime('2026-11-30T03:51:00Z');
  assert.equal((await formError(await f.submit(f.payload(stale)))).response_action,'errors');
  f.setTime('2026-11-30T07:59:00Z');const midnight=await f.open();f.setTime('2026-11-30T08:01:00Z');
  const changed=await formError(await f.submit(f.payload(midnight)));assert.match(changed.errors.update,/date/);
  const removed=await f.open();await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[f.ids.member]);
  assert.equal((await f.submit(f.payload(removed))).status,403);
  assert.equal((await f.admin.query('SELECT 1 FROM daily_updates')).rowCount,1);
 } finally {await f.close();}
});

test('Slack publication and its replay receipt roll back together and can be retried',async()=>{
 const f=await world();
 try {
  const payload=f.payload(await f.open());
  await f.migration.query("CREATE FUNCTION fail_slack_form() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic write failure'; END $$; CREATE TRIGGER fail_slack_form BEFORE UPDATE ON slack_update_forms FOR EACH ROW EXECUTE FUNCTION fail_slack_form()");
  const failed=await formError(await f.submit(payload));assert.equal(failed.response_action,'errors');
  for(const table of ['daily_update_drafts','daily_updates','daily_update_points'])assert.equal((await f.admin.query('SELECT 1 FROM '+table)).rowCount,0);
  await f.migration.query('DROP TRIGGER fail_slack_form ON slack_update_forms');
  assert.deepEqual(await (await f.submit(payload)).json(),{});
  assert.equal((await f.admin.query('SELECT 1 FROM daily_updates')).rowCount,1);
 } finally {await f.close();}
});

test('Slack respects legacy publishing without awarding hidden posting points',async()=>{
 const f=await world(false);
 try {
  assert.deepEqual(await (await f.submit(f.payload(await f.open()))).json(),{});
  assert.equal((await f.admin.query('SELECT 1 FROM daily_updates')).rowCount,1);
  assert.equal((await f.admin.query('SELECT 1 FROM daily_update_points')).rowCount,0);
  assert.equal((await f.admin.query('SELECT 1 FROM daily_update_drafts')).rowCount,0);
 } finally {await f.close();}
});

test('the reminder action opens the same private posting form without leaving Slack',async()=>{
 const f=await world();
 try {
  const action={type:'block_actions',team:{id:'TWORK'},api_app_id:'AWORK',user:{id:'UMEMBER'},trigger_id:'button-trigger',actions:[{action_id:'lantern-update'}]};
  const opened=await f.signed('/integrations/slack/actions',{payload:JSON.stringify(action)});
  assert.equal(opened.status,200);
  assert.equal(f.views.length,1);
  assert.deepEqual(await (await f.submit(f.payload(f.views[0]!))).json(),{});
  assert.equal((await f.admin.query('SELECT 1 FROM daily_updates')).rowCount,1);
 } finally {await f.close();}
});
