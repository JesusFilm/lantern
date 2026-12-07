import { fixtureEnd } from "./fixture-dates.js";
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

async function goalError(response:Response) {
 const value=await response.json();
 assert.ok(value&&typeof value==='object'&&'response_action' in value&&'errors' in value);
 const errors=value.errors;
 assert.ok(errors&&typeof errors==='object'&&'goal-text' in errors&&typeof errors['goal-text']==='string');
 return {response_action:value.response_action,errors:{'goal-text':errors['goal-text']}};
}

async function world(publishing=true, logging?:import('./logging.js').ApplicationLogging) {
 const views:Array<Record<string,any>>=[],pushed:Array<Record<string,any>>=[],refreshed:Array<{id:string;view:Record<string,any>;hash?:string}>=[],secret='a'.repeat(32);
 let time=new Date('2026-11-30T03:30:00Z');
 const slack={workspaceId:'TWORK',appId:'AWORK',signingSecret:secret,client:{
  lookupUserByEmail:async(email:string)=>({id:'UMEMBER',email,workspaceId:'TWORK'}),
  lookupUserById:async(id:string)=>id==='UMEMBER'?{id,email:'member@example.test',workspaceId:'TWORK'}:null,
  postMessage:async(message:{channel:string})=>({channel:message.channel,ts:'123.456'}),
  openView:async(_trigger:string,view:Record<string,unknown>)=>{views.push(view);},
  pushView:async(_trigger:string,view:Record<string,unknown>)=>{pushed.push(view);},
  updateView:async(id:string,view:Record<string,unknown>,hash?:string)=>{refreshed.push({id,view,hash});},
 }};
 const configured=resolveFeatureConfig({LANTERN_FEATURES:publishing?'':'weekly-publishing=off'},'local');
 const features={...configured,states:new Map(configured.states)};
 const f=await coachingFixture(undefined,features,{logging,flagOwnerEmail:'member@example.test',slack,now:()=>time});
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
 return {...f,views,pushed,refreshed,features,command,signed,open,payload,submit,slackClient:slack.client,setTime:(value:string)=>{time=new Date(value);}};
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
  const view=await f.open();assert.match(view.blocks[0].text.text,/Sunday, 29th of November/);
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
 const events:string[]=[];
 const f=await world(true,{async emit(event){events.push(event);}});
 try {
  const payload=f.payload(await f.open());
  await f.migration.query("CREATE FUNCTION fail_slack_form() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic write failure'; END $$; CREATE TRIGGER fail_slack_form BEFORE UPDATE ON slack_update_forms FOR EACH ROW EXECUTE FUNCTION fail_slack_form()");
  const failed=await formError(await f.submit(payload));assert.equal(failed.response_action,'errors');
  assert.deepEqual(events,['server.exception']);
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

test('Slack offers only supported input lengths and preserves longer saved updates in a read-only modal',async()=>{
 const f=await world();
 try {
  const view=await f.open();assert.equal(view.blocks[1].element.max_length,3000);
  const rejected=await formError(await f.submit(f.payload(view,'x'.repeat(3001))));assert.match(rejected.errors.update,/3,000/);
  const body='Saved detail. '.repeat(250);
  assert.ok(body.length>3000&&body.length<=4000);
  assert.equal((await f.request('member','/api/weeks/2026-11-30/drafts','POST',{date:'2026-11-30',body,planVersion:1,goalStatuses:[]})).status,201);
  const count=(await f.admin.query('SELECT 1 FROM slack_update_forms')).rowCount;
  const longer=await f.open();assert.equal(longer.submit,undefined);assert.ok(longer.blocks.every((b:Record<string,unknown>)=>b.type!=='input'));
  assert.match(longer.blocks[0].text.text,/Lantern/);assert.equal(longer.blocks.slice(1).map((b:any)=>b.text.text).join(''),body);
  assert.equal((await f.admin.query('SELECT 1 FROM slack_update_forms')).rowCount,count);
  const after=await (await f.request('member','/api/weeks/2026-11-30')).json();assert.equal(after.drafts[0].body,body);assert.equal(after.updates.length,0);
 }finally{await f.close();}
});

test('Slack keeps statuses only for goals still present in the current weekly plan',async()=>{
 const f=await world();
 try {
  const saved=await (await f.request('member','/api/weeks/2026-11-30')).json();
  const goalId=saved.plans[0].goals[0].id;
  const drafted=await (await f.request('member','/api/weeks/2026-11-30/drafts','POST',{date:'2026-11-30',body:'Earlier progress.',planVersion:1,goalStatuses:[{goalId,status:'done'}]})).json();
  assert.equal((await f.request('member','/api/weeks/2026-11-30/publish','POST',{draftId:drafted.drafts[0].id})).status,201);
  assert.equal((await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:1,goals:[{text:'Replacement goal',links:[]}]})).status,201);
  assert.deepEqual(await (await f.submit(f.payload(await f.open()))).json(),{});
  const after=await (await f.request('member','/api/weeks/2026-11-30')).json();assert.deepEqual(after.updates[0].goalStatuses,[]);
 }finally{await f.close();}
});


test('a signed first update connects the exact verified email while delivery is paused',async()=>{
 const f=await world();
 try{
  assert.equal((await f.request('member','/api/slack/bot','PUT',{mode:'off',channelId:'CENGINEERING',engineerId:f.ids.member})).status,200);
  await f.admin.query('DELETE FROM slack_accounts WHERE user_id=$1',[f.ids.member]);
  assert.equal((await f.request('member','/api/slack/bot')).status,200);
  const view=await f.open();assert.equal(view.type,'modal');
  const account=await f.admin.query('SELECT user_id,slack_user_id,source FROM slack_accounts');
  assert.deepEqual(account.rows,[{user_id:f.ids.member,slack_user_id:'UMEMBER',source:'email'}]);
  assert.deepEqual(await (await f.submit(f.payload(view))).json(),{});
  assert.equal((await f.admin.query('SELECT mode FROM slack_bot_settings')).rows[0].mode,'off');
 }finally{await f.close();}
});


test('automatic signed linking rejects a foreign workspace, unverified email, hidden feature and inactive membership',async()=>{
 const f=await world();
 try{
  await f.admin.query('DELETE FROM slack_accounts WHERE user_id=$1',[f.ids.member]);
  for(const remote of [{id:'UMEMBER',email:'member@example.test',workspaceId:'TOTHER'},{id:'UMEMBER',email:'unknown@example.test',workspaceId:'TWORK'}]){
   f.slackClient.lookupUserById=async()=>remote;assert.equal((await f.signed('/integrations/slack/commands',f.command)).status,403);
  }
  f.slackClient.lookupUserById=async()=>({id:'UMEMBER',email:'member@example.test',workspaceId:'TWORK'});
  f.features.states.set('slack-updates','off');assert.equal((await f.signed('/integrations/slack/commands',f.command)).status,404);
  f.features.states.set('slack-updates','on');await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[f.ids.member]);
  assert.equal((await f.signed('/integrations/slack/commands',f.command)).status,403);
  assert.equal((await f.admin.query('SELECT 1 FROM slack_accounts')).rowCount,0);assert.equal((await f.admin.query('SELECT 1 FROM slack_update_forms')).rowCount,0);
 }finally{await f.close();}
});


test('Slack displays the approved date and encouragement, and saves selected goal statuses without saving the prompt',async()=>{
 const f=await world();
 try {
  const view=await f.open();
  assert.equal(view.blocks[0].text.text.split('\n')[0],'Monday, 30th of November');
  assert.match(view.blocks[0].text.text,/Small steps|What|Give|Progress|Got|Your|A |Let|Behind|Bring|Some|Put|Tell|No /);
  const goal=view.blocks.find((block:any)=>block.block_id?.startsWith('goal-'));
  assert.ok(goal);
  const payload=f.payload(view);Object.assign(payload.view.state.values,{[goal.block_id]:{status:{selected_option:{value:'blocked'}}}});
  assert.deepEqual(await (await f.submit(payload)).json(),{});
  const saved=await (await f.request('member','/api/weeks/2026-11-30')).json();
  assert.equal(saved.updates[0].body,'Released search safely.');
  assert.equal(saved.updates[0].goalStatuses[0].status,'blocked');
 } finally {await f.close();}
});


test('Slack adds and edits goals alongside an unsaved update, preserves links and privacy, and safely replays saves',async()=>{
 const f=await world();
 try {
  const original=await (await f.request('member','/api/weeks/2026-11-30')).json();
  const goal=original.plans[0].goals[0];
  await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:1,goals:[{...goal,description:'Original details',visibility:'private',completed:true,links:[{kind:'issue',label:'Search issue',url:'https://example.test/issue/1'}]}]});
  const view=await f.open();
  const action=(value:string)=>({type:'block_actions',team:{id:'TWORK'},api_app_id:'AWORK',user:{id:'UMEMBER'},trigger_id:'edit-trigger',actions:[{action_id:'lantern-goal',value}],view:{...view,id:'VPARENT',hash:'parent-hash',state:{values:{update:{body:{value:'Keep my unsaved update.'}}}}}});
  const send=(payload:unknown)=>f.signed('/integrations/slack/actions',{payload:JSON.stringify(payload)});
  const edit=view.blocks.flatMap((b:any)=>b.elements??[b.accessory]).find((e:any)=>e?.action_id==='lantern-goal'&&e.value===goal.id);
  assert.ok(edit);
  assert.equal((await send(action(edit.value))).status,200);
  const editor=f.pushed.at(-1)!;assert.ok(editor);
  const submit={type:'view_submission',team:{id:'TWORK'},api_app_id:'AWORK',user:{id:'UMEMBER'},view:{callback_id:editor.callback_id,private_metadata:editor.private_metadata,state:{values:{'goal-text':{text:{value:'Ship improved search'}},'goal-description':{description:{value:'New details'}},'goal-visibility':{visibility:{selected_option:{value:'lead'}}}}}}};
  assert.deepEqual(await (await send(submit)).json(),{});
  assert.deepEqual(await (await send(submit)).json(),{});
  let saved=await (await f.request('member','/api/weeks/2026-11-30')).json();
  assert.equal(saved.plans.length,3);assert.equal(saved.updates.length,0);
  assert.equal(saved.plans.at(-1).goals[0].text,'Ship improved search');
  assert.equal(saved.plans.at(-1).goals[0].visibility,'lead');
  assert.equal(saved.plans.at(-1).goals[0].description,'New details');
  assert.equal(saved.plans.at(-1).goals[0].completed,true);
  assert.deepEqual(saved.plans.at(-1).goals[0].links[0],{kind:'issue',label:'Search issue',url:'https://example.test/issue/1'});
  assert.equal(f.refreshed.at(-1)!.id,'VPARENT');assert.equal(f.refreshed.at(-1)!.hash,'parent-hash');
  assert.equal(f.refreshed.at(-1)!.view.blocks.find((b:any)=>b.block_id==='update').element.action_id,'body');
  assert.equal((await send(action('new'))).status,200);
  const add=f.pushed.at(-1)!;
  submit.view.private_metadata=add.private_metadata;
  submit.view.state.values['goal-text'].text.value='Prepare demo';
  assert.deepEqual(await (await send(submit)).json(),{});
  assert.deepEqual(await (await send(submit)).json(),{});
  saved=await (await f.request('member','/api/weeks/2026-11-30')).json();assert.equal(saved.plans.length,4);assert.equal(saved.plans.at(-1).goals.length,2);
  assert.deepEqual(await (await f.submit(f.payload(view,'Keep my unsaved update.'))).json(),{});
  saved=await (await f.request('member','/api/weeks/2026-11-30')).json();assert.equal(saved.updates[0].body,'Keep my unsaved update.');assert.equal(saved.updates[0].planVersion,4);
 } finally {await f.close();}
});

test('Slack accepts a status-only post and rejects a completely empty post even without publishing points',async()=>{
 for(const publishing of [true,false]) {
  const f=await world(publishing);
  try {
   const view=await f.open(),empty=f.payload(view,'');
   assert.equal((await formError(await f.submit(empty))).response_action,'errors');
   const block=view.blocks.find((b:any)=>b.block_id?.startsWith('goal-'));
   Object.assign(empty.view.state.values,{[block.block_id]:{status:{selected_option:{value:'on-track'}}}});
   assert.deepEqual(await (await f.submit(empty)).json(),{});
   const saved=await (await f.request('member','/api/weeks/2026-11-30')).json();assert.equal(saved.updates.length,1);assert.equal(saved.updates[0].body,'');assert.equal(saved.updates[0].goalStatuses[0].status,'on-track');
  } finally {await f.close();}
 }
});

async function openGoal(f:Awaited<ReturnType<typeof world>>,view:Record<string,any>,value='new',user='UMEMBER') {
 return f.signed('/integrations/slack/actions',{payload:JSON.stringify({type:'block_actions',team:{id:'TWORK'},api_app_id:'AWORK',user:{id:user},trigger_id:'goal-trigger',actions:[{action_id:'lantern-goal',value}],view:{...view,id:'VPARENT',hash:'parent-hash'}})});
}
function goalSubmission(editor:Record<string,any>,text='Prepare demo',description='Useful details',visibility?:unknown) {
 return {type:'view_submission',team:{id:'TWORK'},api_app_id:'AWORK',user:{id:'UMEMBER'},view:{callback_id:editor.callback_id,private_metadata:editor.private_metadata,state:{values:{'goal-text':{text:{value:text}},'goal-description':{description:{value:description}},...(visibility===undefined?{}:{'goal-visibility':{visibility:{selected_option:{value:visibility}}}})}}}};
}
async function sendGoal(f:Awaited<ReturnType<typeof world>>,payload:unknown) {
 return f.signed('/integrations/slack/actions',{payload:JSON.stringify(payload)});
}

test('Slack creates the first weekly goal and recovers a failed parent refresh without duplicating it',async()=>{
 const f=await world();
 try {
  await f.request('member','/api/slack/preferences','PUT',{timezone:'America/Los_Angeles',workdays:[0,1,2,3,4],notificationsEnabled:true});
  const view=await f.open();assert.ok(view.blocks.some((b:any)=>b.text?.text.includes('first goal')));
  assert.equal((await openGoal(f,view)).status,200);
  const payload=goalSubmission(f.pushed.at(-1)!);
  const update=f.slackClient.updateView;f.slackClient.updateView=async()=>{throw new Error('synthetic network failure');};
  const failed=await goalError(await sendGoal(f,payload));assert.match(failed.errors['goal-text'],/goal is saved/);
  let saved=await (await f.request('member','/api/weeks/2026-11-23')).json();assert.equal(saved.plans.length,1);assert.equal(saved.updates.length,0);
  f.slackClient.updateView=update;
  assert.deepEqual(await (await sendGoal(f,payload)).json(),{});
  assert.deepEqual(await (await f.submit(f.payload(view))).json(),{});
  saved=await (await f.request('member','/api/weeks/2026-11-23')).json();assert.equal(saved.plans.length,1);assert.equal(saved.updates.length,1);
 } finally {await f.close();}
});

test('Slack goal edits reject foreign actors, stale browser plans, invalid fields, expired dates and ended memberships',async()=>{
 const f=await world();
 try {
  const view=await f.open();
  assert.equal((await openGoal(f,view,'new','UPEER')).status,403);
  assert.equal((await openGoal(f,view,'00000000-0000-4000-8000-000000000000')).status,400);
  assert.equal((await openGoal(f,view)).status,200);
  const editor=f.pushed.at(-1)!;
  for(const payload of [goalSubmission(editor,''),goalSubmission(editor,'x'.repeat(1001)),goalSubmission(editor,'Goal','x'.repeat(3001)),goalSubmission(editor,'Goal','','public'),goalSubmission(editor,'Goal','',['team'])]) {
   assert.equal((await goalError(await sendGoal(f,payload))).response_action,'errors');
  }
  const cross=goalSubmission(editor);cross.user.id='UPEER';assert.equal((await sendGoal(f,cross)).status,403);
  const browser={version:1,goals:[{text:'Newer browser goal',links:[]}]};
  await f.request('member','/api/weeks/2026-11-30/plans','POST',browser);
  const stale=await goalError(await sendGoal(f,goalSubmission(editor)));assert.match(stale.errors['goal-text'],/changed/);
  const fresh=await f.open();await openGoal(f,fresh);const recent=f.pushed.at(-1)!;
  f.features.states.set('slack-updates','off');assert.equal((await sendGoal(f,goalSubmission(recent))).status,404);f.features.states.set('slack-updates','on');
  f.setTime('2026-11-30T03:51:00Z');assert.match((await goalError(await sendGoal(f,goalSubmission(recent)))).errors['goal-text'],/date or form/);
  f.setTime('2026-11-30T03:30:00Z');await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[f.ids.member]);
  assert.equal((await sendGoal(f,goalSubmission(recent))).status,403);
 } finally {await f.close();}
});

test('Slack goal and parent form changes roll back together, with stale retries unable to overwrite a different goal edit',async()=>{
 const f=await world();
 try {
  const view=await f.open();await openGoal(f,view);const editor=f.pushed.at(-1)!;
  const payload=goalSubmission(editor);
  await f.migration.query("CREATE FUNCTION fail_goal_form() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic write failure'; END $$; CREATE TRIGGER fail_goal_form BEFORE UPDATE ON slack_update_forms FOR EACH ROW EXECUTE FUNCTION fail_goal_form()");
  assert.equal((await goalError(await sendGoal(f,payload))).response_action,'errors');
  let saved=await (await f.request('member','/api/weeks/2026-11-30')).json();assert.equal(saved.plans.length,1);assert.equal(f.refreshed.length,0);
  await f.migration.query('DROP TRIGGER fail_goal_form ON slack_update_forms');
  assert.deepEqual(await (await sendGoal(f,payload)).json(),{});
  const changed=goalSubmission(editor,'Different retry');assert.equal((await goalError(await sendGoal(f,changed))).response_action,'errors');
  saved=await (await f.request('member','/api/weeks/2026-11-30')).json();assert.equal(saved.plans.length,2);assert.equal(saved.plans.at(-1).goals.at(-1).text,'Prepare demo');
 } finally {await f.close();}
});

test('Slack preserves saved focus snapshots and hidden privacy while editing only goal fields',async()=>{
 const f=await world();
 try {
  const draft={title:'Testing focus',goalDateChanges:[{section:0,goal:0,targetDate:null}],start:'2026-01-01',end:fixtureEnd,sections:[{kind:'normal',objective:'Improve release confidence',goals:['Smoke test the apps']}]};
  const created=await (await f.request('member','/api/focuses','POST',draft)).json();
  await f.request('member','/api/coach/focuses/'+created.id+'/request','POST',{version:created.version});
  const focus=(await (await f.request('lead','/api/coach/focuses/'+created.id+'/confirm','POST',{version:created.version})).json()).focus;
  const response=await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:1,goals:[{text:'Linked private work',visibility:'private',links:[{kind:'focus',focusId:focus.id,target:{version:focus.version,section:0,goal:0}}]}]});assert.equal(response.status,201);
  const goal=(await response.json()).plans.at(-1).goals[0];
  f.features.states.set('weekly-goal-privacy','off');f.features.states.set('weekly-focus-links','off');
  const view=await f.open();await openGoal(f,view,goal.id);const editor=f.pushed.at(-1)!;
  assert.ok(!editor.blocks.some((b:any)=>b.block_id==='goal-visibility'));
  assert.equal((await sendGoal(f,goalSubmission(editor,'Changed title','Changed details','team'))).status,404);
  assert.deepEqual(await (await sendGoal(f,goalSubmission(editor,'Changed title','Changed details',undefined))).json(),{});
  const saved=await (await f.request('member','/api/weeks/2026-11-30')).json();
  assert.equal(saved.plans.at(-1).goals[0].visibility,'private');assert.deepEqual(saved.plans.at(-1).goals[0].links,goal.links);
  const peer=await (await f.request('peer','/api/team-updates?date=2026-11-30')).json();assert.doesNotMatch(JSON.stringify(peer),/Linked private work|Changed title|Changed details|Smoke test the apps/);
 } finally {await f.close();}
});

test('Slack respects ten-goal and long-details limits without truncating saved data',async()=>{
 const f=await world();
 try {
  const goals=Array.from({length:10},(_,i)=>({text:'Goal '+(i+1),description:i===0?'x'.repeat(3001):'',links:[]}));
  const saved=await (await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:1,goals})).json();
  const view=await f.open();assert.ok(view.blocks.length<100);
  assert.ok(!view.blocks.some((b:any)=>b.elements?.some((e:any)=>e.value==='new')));
  assert.equal((await openGoal(f,view)).status,400);
  await openGoal(f,view,saved.plans.at(-1).goals[0].id);
  const editor=f.pushed.at(-1)!;assert.equal(editor.submit,undefined);assert.match(editor.blocks[0].text.text,/3,000/);
  const after=await (await f.request('member','/api/weeks/2026-11-30')).json();assert.equal(after.plans.at(-1).goals[0].description.length,3001);assert.equal(after.plans.length,2);
 } finally {await f.close();}
});

test('Slack accepts the encoded source view for ten maximum-length Unicode goals while bounding oversized requests',async()=>{
 const f=await world();
 try {
  const goals=Array.from({length:10},(_,i)=>({text:String(i)+'漢'.repeat(999),links:[]}));
  const plan=await (await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:1,goals})).json();
  await f.request('member','/api/weeks/2026-11-30/drafts','POST',{date:'2026-11-30',body:'漢'.repeat(3000),planVersion:2,goalStatuses:[]});
  const view=await f.open();view.state={values:{update:{body:{value:'漢'.repeat(3000)}}}};
  assert.ok(Buffer.byteLength(new URLSearchParams({payload:JSON.stringify(view)}).toString())>65536);
  assert.equal((await openGoal(f,view,plan.plans.at(-1).goals[0].id)).status,200);
  assert.equal(f.pushed.at(-1)!.callback_id,'lantern-goal');
  assert.equal((await f.signed('/integrations/slack/actions',{payload:'x'.repeat(270000)})).status,413);
 } finally {await f.close();}
});

test('a suspended Slack member cannot submit an open form or open another one', async (t) => {
  const f = await world();
  t.after(f.close);
  const view = await f.open();
  await f.migration.query('SELECT owner_set_suspension($1,true)', [f.ids.member]);
  const submitted = await f.submit(f.payload(view));
  const count = f.views.length;
  await f.signed('/integrations/slack/commands', f.command);
  assert.equal(f.views.length, count);
  assert.equal((await f.admin.query('SELECT FROM daily_updates WHERE user_id=$1', [f.ids.member])).rowCount, 0);
  assert.ok(submitted.status === 403 || (await submitted.text()).includes('errors'));
});
