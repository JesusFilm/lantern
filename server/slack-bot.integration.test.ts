import {randomUUID} from 'node:crypto';
import {linkedOwner} from './owner-administration.js';
import {DepartmentError, departmentFailure} from './department-lifecycle.js';
import {createSlackBot} from './slack-bot.js';
import {SlackRateLimitError} from './slack-client.js';
import {resolveFeatureConfig} from './features.js';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {coachingFixture} from './coach-test-support.js';

// These are the external Slack transport, not substitutes for Lantern storage.
function slack() {
 const messages:Array<{channel:string;text:string;blocks?:unknown[]}>=[];
 return {messages,connection:{workspaceId:'TWORK',appId:'AWORK',client:{
  lookupUserByEmail:async(email:string)=> email==='member@example.test'?{id:'UMEMBER',email,workspaceId:'TWORK'}:null,
  postMessage:async(message:{channel:string;text:string;blocks?:unknown[]})=>{messages.push(message);return{channel:'DENGINEER',ts:String(messages.length)+'.000001'};},
  openView:async()=>{},
 }}};
}

test('an owner test automatically connects the verified account and keeps both messages private in team mode',async()=>{
 const external=slack();
 const f=await coachingFixture(undefined,undefined,{flagOwnerEmail:'member@example.test',slack:external.connection,now:()=>new Date('2026-11-30T03:15:00Z')});
 try {
  assert.equal((await f.request('member','/api/slack/bot','PUT',{mode:'team',channelId:'CENGINEERING',engineerId:f.ids.peer})).status,200);
  const sent=await f.request('member','/api/slack/bot/test','POST',{});
  assert.equal(sent.status,200);
  assert.equal(external.messages.length,2);
  assert.ok(external.messages.every(message=>message.channel==='UMEMBER'));
  assert.ok(JSON.stringify(external.messages[0]!.blocks).includes('lantern-update'));
  assert.equal((await (await f.request('member','/api/slack/preferences')).json()).connected,true);
  assert.equal((await f.request('member','/api/slack/bot/test','POST',{})).status,200);
  assert.equal(external.messages.length,2,'the same dated test is not sent twice');
  assert.equal((await f.request('peer','/api/slack/bot/test','POST',{})).status,403);
  assert.equal((await f.request('member','/api/slack/bot/test','POST',{userId:f.ids.peer})).status,400);
 } finally {await f.close();}
});


test('production scheduling matches the engineer, sends each due hour once and stops after a posted update',async()=>{
 const external=slack(),features=resolveFeatureConfig({LANTERN_FEATURES:'weekly-publishing=off'},'local');
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:external.connection});
 let time=new Date('2026-11-29T21:00:00Z');
 const options={db:f.runtime,connection:external.connection,origin:f.origin,ownerEmail:'member@example.test',features,now:()=>time};
 try {
  await f.request('member','/api/slack/bot','PUT',{mode:'engineer',channelId:'CENGINEERING',engineerId:f.ids.member});
  await createSlackBot(options).tick();
  assert.equal(external.messages.length,1);
  assert.equal(external.messages[0]!.channel,'UMEMBER');
  assert.match(external.messages[0]!.text,/Lantern/);
  await createSlackBot(options).tick();
  assert.equal(external.messages.length,1,'restart preserves the hourly delivery record');
  time=new Date('2026-11-29T22:00:00Z');
  await createSlackBot(options).tick();
  assert.equal(external.messages.length,2);
  assert.notEqual(external.messages[0]!.text,external.messages[1]!.text,'successive hourly reminders vary');
  assert.doesNotMatch(external.messages[1]!.text,/points|podium/,'points are hidden when publishing is off');
  await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:0,goals:[{text:'Release safely',links:[]}]});
  await f.request('member','/api/weeks/2026-11-30/updates','POST',{date:'2026-11-30',body:'Release posted.',planVersion:1,goalStatuses:[]});
  time=new Date('2026-11-29T23:00:00Z');
  await createSlackBot(options).tick();
  assert.equal(external.messages.length,2,'a posted update suppresses the next hour');
  assert.equal((await (await f.request('member','/api/slack/preferences')).json()).connected,true);
 } finally {await f.close();}
});

test('scheduled digests include published posts since the last successful digest across personal dates',async()=>{
 const external=slack(),inputs:Array<Array<{updateId:string;body:string}>>=[];
 const connection={...external.connection,client:{...external.connection.client,lookupUserByEmail:async(email:string)=>({id:'U'+email.split('@')[0]!.toUpperCase(),email,workspaceId:'TWORK'})},digest:async(sources:Array<{updateId:string;body:string}>)=>{
  inputs.push(sources);return {progress:sources.map(source=>({updateId:source.updateId,quote:source.body})),blockers:[],help:[]};
 }};
 const features=resolveFeatureConfig({LANTERN_FEATURES:'weekly-publishing=off'},'local');
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:connection});
 let time=new Date('2026-11-30T03:15:00Z');
 const options={db:f.runtime,connection,origin:f.origin,ownerEmail:'member@example.test',features,now:()=>time};
 try {
  await f.request('member','/api/account','PATCH',{name:'Jian Wei Chong'});
  await f.request('member','/api/slack/bot','PUT',{mode:'team',channelId:'CENGINEERING',engineerId:f.ids.member});
  for(const role of ['member','peer','outsider']) {
   const date=role==='peer'?'2026-11-29':'2026-11-30',week=role==='peer'?'2026-11-23':'2026-11-30';
   await f.request(role,`/api/weeks/${week}/plans`,'POST',{version:0,goals:[{text:'SECRET goal',links:[],visibility:'private'}]});
   assert.equal((await f.request(role,`/api/weeks/${week}/updates`,'POST',{date,body:role==='outsider'?'SECRET outsider':'Published '+role,planVersion:1,goalStatuses:[]})).status,201);
  }
  await f.admin.query("UPDATE daily_updates SET created_at='2026-11-30T01:00:00Z'");
  await f.migration.query('SELECT owner_set_suspension($1,true)', [f.ids.peer]);
  assert.deepEqual(await createSlackBot(options).tick(),{failures:0});
  assert.equal(external.messages.length,1);
  assert.equal(external.messages[0]!.channel,'CENGINEERING');
  assert.match(external.messages[0]!.text,/Jian Wei: Published member/);
  assert.match(external.messages[0]!.text,/Published peer/,'Sunday’s US update is included in Monday’s NZ digest');
  assert.doesNotMatch(JSON.stringify(inputs),/SECRET|goal|email/);
  assert.ok(!JSON.stringify(external.messages[0]).includes('Open Lantern'));
  await createSlackBot(options).tick();assert.equal(external.messages.length,1);
  assert.equal(inputs.length,1,'restart does not repeat inference for a delivered digest');
  time=new Date('2026-12-01T03:15:00Z');
  assert.deepEqual(await createSlackBot(options).tick(),{failures:0});
  assert.equal(external.messages.length,1,'an empty scheduled digest is silent');
  assert.equal(inputs.length,1,'an empty interval requires no inference');
  assert.deepEqual((await f.admin.query("SELECT digest_cutoff FROM slack_deliveries WHERE job_key LIKE 'digest:%'")).rows.map(row=>row.digest_cutoff.toISOString()),['2026-11-30T03:15:00.000Z'],'empty ticks do not reserve the day or advance the last successful cutoff');
  await createSlackBot(options).tick();
  assert.equal(external.messages.length,1,'restart during the empty interval stays silent');

  assert.equal((await f.request('member','/api/weeks/2026-11-30/updates','POST',{date:'2026-12-01',body:'Late but within today’s digest window.',planVersion:1,goalStatuses:[]})).status,201);
  await f.admin.query("UPDATE daily_updates SET created_at='2026-12-01T03:16:00Z' WHERE body='Late but within today’s digest window.'");
  time=new Date('2026-12-01T03:17:00Z');
  assert.deepEqual(await createSlackBot(options).tick(),{failures:0});
  assert.equal(external.messages.length,2,'a new post during the same window still produces one digest');
  assert.match(external.messages[1]!.text,/Late but within today’s digest window/);
  assert.doesNotMatch(external.messages[1]!.text,/Published member|Published peer/);
  assert.equal(inputs.length,2);
  await createSlackBot(options).tick();
  assert.equal(external.messages.length,2,'the successful nonempty digest is not repeated');
 } finally {await f.close();}
});

test('model failures retry before delivery, while an ambiguous Slack digest blocks later digests',async()=>{
 const external=slack();let valid=false,failSlack=false;
 const connection={...external.connection,client:{...external.connection.client,
  postMessage:async(message:{channel:string;text:string;blocks?:unknown[]})=>{if(failSlack)throw new Error('transport timeout');return external.connection.client.postMessage(message);},
 },digest:async(sources:Array<{updateId:string;body:string}>)=>({progress:[{updateId:sources[0]!.updateId,quote:valid?sources[0]!.body:'Invented release.'}],blockers:[],help:[]})};
 const features=resolveFeatureConfig({LANTERN_FEATURES:'weekly-publishing=off'},'local');
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:connection});
 let time=new Date('2026-11-30T03:15:00Z');
 const options={db:f.runtime,connection,origin:f.origin,ownerEmail:'member@example.test',features,now:()=>time};
 try {
  await f.request('member','/api/slack/bot','PUT',{mode:'engineer',channelId:'CENGINEERING',engineerId:f.ids.member});
  await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:0,goals:[{text:'Ship',links:[]}]});
  await f.request('member','/api/weeks/2026-11-30/updates','POST',{date:'2026-11-30',body:'Released search.',planVersion:1,goalStatuses:[]});
  await f.admin.query("UPDATE daily_updates SET created_at='2026-11-30T01:00:00Z'");
  assert.equal((await createSlackBot(options).tick()).failures,1);
  assert.equal(external.messages.length,0,'invented text is not sent');
  assert.equal((await f.admin.query('SELECT 1 FROM slack_deliveries')).rowCount,0,'model failure does not reserve delivery');
  valid=true;failSlack=true;
  assert.equal((await createSlackBot(options).tick()).failures,1);
  assert.equal((await f.admin.query('SELECT status FROM slack_deliveries')).rows[0].status,'uncertain');
  failSlack=false;
  assert.equal((await createSlackBot(options).tick()).failures,1);
  time=new Date('2026-12-01T03:15:00Z');
  assert.equal((await createSlackBot(options).tick()).failures,1);
  assert.equal(external.messages.length,0,'uncertain delivery requires reconciliation, including on later days');
 } finally {await f.close();}
});

test('a member losing access during model selection cannot appear in the delivered digest',async()=>{
 const external=slack();let revoke:()=>Promise<void>=async()=>{};
 const connection={...external.connection,digest:async(sources:Array<{updateId:string;body:string}>)=>{
  await revoke();return {progress:sources.map(source=>({updateId:source.updateId,quote:source.body})),blockers:[],help:[]};
 }};
 const features=resolveFeatureConfig({LANTERN_FEATURES:'weekly-publishing=off'},'local');
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:connection});
 try {
  await f.request('member','/api/slack/bot','PUT',{mode:'engineer',channelId:'CENGINEERING',engineerId:f.ids.member});
  await f.request('peer','/api/weeks/2026-11-30/plans','POST',{version:0,goals:[{text:'Ship',links:[]}]});
  await f.request('peer','/api/weeks/2026-11-30/updates','POST',{date:'2026-11-30',body:'Sensitive prior member update.',planVersion:1,goalStatuses:[]});
  await f.admin.query("UPDATE daily_updates SET created_at='2026-11-30T01:00:00Z'");
  revoke=async()=>{await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[f.ids.peer]);};
  const result=await createSlackBot({db:f.runtime,connection,origin:f.origin,ownerEmail:'member@example.test',features,now:()=>new Date('2026-11-30T03:15:00Z')}).tick();
  assert.equal(result.failures,1);
  assert.equal(external.messages.length,0);
  assert.equal((await f.admin.query('SELECT 1 FROM slack_deliveries')).rowCount,0);
 } finally {await f.close();}
});


test('reminders encourage actual weekly points and available places without recycling ended members’ awards',async()=>{
 const external=slack(),features=resolveFeatureConfig({},'local');
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:external.connection,now:()=>new Date('2026-12-01T21:00:00Z')});
 let time=new Date('2026-12-01T21:00:00Z');
 const options={db:f.runtime,connection:external.connection,origin:f.origin,features,now:()=>time};
 try {
  assert.equal((await f.request('member','/api/slack/bot','PUT',{mode:'engineer',channelId:'CENGINEERING',engineerId:f.ids.member})).status,200);
  await f.admin.query(`INSERT INTO daily_update_points(user_id,department_id,update_date,rank,points)
    SELECT $1,m.department_id,'2026-11-30',1,5 FROM memberships m WHERE m.user_id=$1`,[f.ids.member]);
  for(const id of [f.ids.peer,f.ids.outsider])await f.admin.query(`INSERT INTO daily_update_points(user_id,department_id,update_date,rank,points)
    SELECT $1,m.department_id,'2026-12-02',1,5 FROM memberships m WHERE m.user_id=$1`,[id]);
  await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[f.ids.peer]);
  await createSlackBot(options).tick();
  assert.equal(external.messages.length,1);
  assert.match(external.messages[0]!.text,/5 points this week/);
  assert.match(external.messages[0]!.text,/second place \(3 points\)/);
  const score=await(await f.request('member','/api/team-points?date=2026-12-02')).json();
  assert.equal(score.nextPlace,2);
  await f.admin.query(`INSERT INTO daily_update_points(user_id,department_id,update_date,rank,points)
    SELECT $1,m.department_id,'2026-12-02',3,2 FROM memberships m WHERE m.user_id=$1`,[f.ids.lead]);
  time=new Date('2026-12-01T22:00:00Z');await createSlackBot(options).tick();
  assert.equal(external.messages.length,2);
  assert.match(external.messages[1]!.text,/5 points this week/);
  assert.doesNotMatch(external.messages[1]!.text,/place \(|podium/,'no podium claim after places are allocated');
  assert.notEqual(external.messages[0]!.text.split('\n')[0],external.messages[1]!.text.split('\n')[0]);
  assert.equal((await f.request('member','/api/slack/bot/test','POST',{})).status,200);
  assert.match(external.messages[2]!.text,/5 points this week/,'owner previews use the enabled scoring feature too');
 } finally {await f.close();}
});

test('a private digest rechecks its Slack mapping after inference and leaves a stale destination unclaimed',async()=>{
 const external=slack();let change=async()=>{};
 const connection={...external.connection,digest:async(sources:Array<{updateId:string;body:string}>)=>{
  await change();return{progress:sources.map(source=>({updateId:source.updateId,quote:source.body})),blockers:[],help:[]};
 }};
 const features=resolveFeatureConfig({LANTERN_FEATURES:'weekly-publishing=off'},'local');
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:connection,now:()=>new Date('2026-11-30T03:15:00Z')});
 try {
  await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:0,goals:[{text:'Ship',links:[]}]});
  await f.request('member','/api/weeks/2026-11-30/updates','POST',{date:'2026-11-30',body:'Published update.',planVersion:1,goalStatuses:[]});
  await f.admin.query("UPDATE daily_updates SET created_at='2026-11-30T01:00:00Z'");
  change=async()=>{await f.admin.query("UPDATE slack_accounts SET slack_user_id='UREPLACEMENT' WHERE user_id=$1",[f.ids.member]);};
  assert.equal((await f.request('member','/api/slack/bot/test','POST',{})).status,409);
  assert.equal(external.messages.length,1,'the digest is not sent to the superseded private account');
  assert.equal((await f.admin.query("SELECT 1 FROM slack_deliveries WHERE job_key LIKE '%:digest'")).rowCount,0);
  change=async()=>{};
  assert.equal((await f.request('member','/api/slack/bot/test','POST',{})).status,200);
  assert.equal(external.messages.at(-1)!.channel,'UREPLACEMENT');
 }finally{await f.close();}
});

test('a reminder waiting for scoring rechecks a saved calendar before claiming its old local slot',async()=>{
 const external=slack(),features=resolveFeatureConfig({},'local');
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:external.connection});
 const blocker=await f.migration.connect();
 async function waiting(fragment:string) {
  for(let attempt=0;attempt<100;attempt++) {
   const active=await f.runtime.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE $1",['%'+fragment+'%']);
   if(active.rowCount)return;
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.fail('expected the fixture database lock wait: '+fragment);
 }
 try {
  await f.request('member','/api/slack/bot','PUT',{mode:'engineer',channelId:'CENGINEERING',engineerId:f.ids.member});
  await blocker.query('BEGIN');await blocker.query('LOCK TABLE daily_update_points IN ACCESS EXCLUSIVE MODE');
  const pending=createSlackBot({db:f.runtime,connection:external.connection,origin:f.origin,features,now:()=>new Date('2026-11-29T21:00:00Z')}).tick();
  await waiting('AS "nextPlace"');
  const saved=f.request('member','/api/slack/preferences','PUT',{timezone:'America/Los_Angeles',workdays:[0,1,2,3,4],notificationsEnabled:true});
  await waiting('pg_advisory_xact_lock');
  await blocker.query('COMMIT');assert.equal((await saved).status,200);await pending;
  assert.equal(external.messages.length,0,'the old Monday Auckland slot is Sunday on the saved calendar');
  assert.equal((await f.admin.query('SELECT 1 FROM slack_deliveries')).rowCount,0);
 }finally{await blocker.query('ROLLBACK');blocker.release();await f.close();}
});

test('a confirmed Slack rate limit retains a durable retry deadline without blocking later digests',async()=>{
 const external=slack();let attempts=0,time=new Date('2026-11-30T03:15:00Z');
 const connection={...external.connection,client:{...external.connection.client,postMessage:async(message:{channel:string;text:string;blocks?:unknown[]})=>{
  attempts++;if(attempts===1)throw new SlackRateLimitError(120);return external.connection.client.postMessage(message);
 }}};
 const features=resolveFeatureConfig({LANTERN_FEATURES:'weekly-publishing=off'},'local');
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:connection});
 const options={db:f.runtime,connection,origin:f.origin,features,now:()=>time};
 try {
  await f.request('member','/api/slack/bot','PUT',{mode:'engineer',channelId:'CENGINEERING',engineerId:f.ids.member});
  await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:0,goals:[{text:'Ship',links:[]}]});
  const plan=await (await f.request('member','/api/weeks/2026-11-30')).json();
  assert.equal((await f.request('member','/api/weeks/2026-11-30/updates','POST',{date:'2026-11-30',body:'',planVersion:1,goalStatuses:[{goalId:plan.plans[0].goals[0].id,status:'on-track'}]})).status,201);
  await f.admin.query("UPDATE daily_updates SET created_at='2026-11-30T01:00:00Z'");
  assert.equal((await createSlackBot(options).tick()).failures,1);
  const receipt=await f.admin.query('SELECT status,retry_after FROM slack_deliveries');
  assert.equal(receipt.rows[0].status,'retry');assert.equal(receipt.rows[0].retry_after.toISOString(),'2026-11-30T03:17:00.000Z');
  time=new Date('2026-11-30T03:16:00Z');await createSlackBot(options).tick();assert.equal(attempts,1,'a restarted scheduler respects Retry-After');
  time=new Date('2026-11-30T03:17:00Z');await createSlackBot(options).tick();assert.equal(attempts,2);assert.equal(external.messages.length,1);
  assert.equal((await f.admin.query('SELECT status FROM slack_deliveries')).rows[0].status,'sent');
  assert.match(external.messages[0]!.text,/Goal statuses were saved/,'a status-only published update is not empty');
  time=new Date('2026-12-01T03:15:00Z');assert.equal((await createSlackBot(options).tick()).failures,0);assert.equal(external.messages.length,1);
 }finally{await f.close();}
});


test('a large digest interval processes bounded model batches and advances its successful cutoff',async()=>{
 const external=slack(),seen=new Set<string>();let calls=0,invalid=true,time=new Date('2026-11-30T03:15:00Z');
 const connection={...external.connection,digest:async(sources:Array<{updateId:string;body:string}>)=>{
  calls++;assert.ok(JSON.stringify(sources).length<=80000,'each inference request respects the input bound');
  for(const source of sources)seen.add(source.updateId);
  return{progress:sources.slice(0,5).map(source=>({updateId:source.updateId,quote:invalid&&calls===2?'Invented later-batch release.':source.body.slice(0,30)})),blockers:[],help:[]};
 }};
 const features=resolveFeatureConfig({LANTERN_FEATURES:'weekly-publishing=off'},'local');
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:connection});
 const options={db:f.runtime,connection,origin:f.origin,features,now:()=>time};
 try {
  await f.request('member','/api/slack/bot','PUT',{mode:'engineer',channelId:'CENGINEERING',engineerId:f.ids.member});
  await f.admin.query(`INSERT INTO weekly_plans(user_id,department_id,week_start,version,goals)
   SELECT m.user_id,m.department_id,w::date,1,'[]'::jsonb FROM memberships m
   CROSS JOIN generate_series('2026-11-09'::date,'2026-11-23'::date,interval '7 days') w WHERE m.user_id=$1`,[f.ids.member]);
  await f.admin.query(`INSERT INTO daily_updates(id,user_id,department_id,week_start,plan_version,update_date,body,created_at)
   SELECT gen_random_uuid(),p.user_id,p.department_id,p.week_start,1,p.week_start+n,
   'Released '||(p.week_start+n)::text||' '||repeat('x',3980),'2026-11-30T01:00:00Z'
   FROM weekly_plans p CROSS JOIN generate_series(0,6) n WHERE p.user_id=$1`,[f.ids.member]);
  assert.equal((await createSlackBot(options).tick()).failures,1);
  assert.equal(external.messages.length,0,'a later invalid batch prevents partial delivery');
  assert.equal((await f.admin.query('SELECT 1 FROM slack_deliveries')).rowCount,0);
  invalid=false;calls=0;seen.clear();
  assert.equal((await createSlackBot(options).tick()).failures,0);
  assert.equal(seen.size,21,'every published source is considered before advancing the cutoff');
  assert.equal(calls,2);assert.equal(external.messages.length,1);
  assert.match(external.messages[0]!.text,/2026-11-28/,'later batches can contribute highlights');
  assert.ok(external.messages[0]!.text.length<=2900);
  time=new Date('2026-12-01T03:15:00Z');assert.equal((await createSlackBot(options).tick()).failures,0);
  assert.equal(external.messages.length,1,'the next empty interval is silent');assert.equal(calls,2);
 }finally{await f.close();}
});

test('archive suspends scheduled deliveries and team-token access until the department is restored',async t=>{
  const external=slack();
  const features=resolveFeatureConfig({LANTERN_FEATURES:'weekly-publishing=off'},'local');
  const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:external.connection});
  t.after(f.close);
  const department=(await f.admin.query('SELECT department_id FROM memberships WHERE user_id=$1',[f.ids.member])).rows[0].department_id;
  const created=await f.request('member','/api/team-api-tokens','POST',{name:'Archive check'});
  assert.equal(created.status,201);
  const {token}=await created.json();
  const readTeam=()=>fetch(f.origin+'/api/v1/team-updates?date=2026-11-30',{headers:{Authorization:'Bearer '+token}});
  assert.equal((await readTeam()).status,200);
  assert.equal((await f.request('member','/api/slack/bot','PUT',{mode:'engineer',channelId:'CENGINEERING',engineerId:f.ids.member})).status,200);
  const bot=createSlackBot({db:f.runtime,connection:external.connection,origin:f.origin,
    ownerEmail:'member@example.test',features,now:()=>new Date('2026-11-29T21:00:00Z')});
  await f.runtime.query("SELECT change_owner_department($1,1,'archive',NULL)",[department]);
  await bot.tick();
  assert.equal(external.messages.length,0);
  assert.equal((await readTeam()).status,401);
  await f.runtime.query("SELECT change_owner_department($1,2,'restore',NULL)",[department]);
  await bot.tick();
  assert.equal(external.messages.length,1);
  assert.equal((await readTeam()).status,200);
});

test('archive can retry after an in-flight Slack send and other departments remain writable', async t => {
  const external = slack();
  let entered!: () => void, resume!: () => void;
  const sending = new Promise<void>(resolve => { entered = resolve; });
  const transport = new Promise<void>(resolve => { resume = resolve; });
  const connection = { ...external.connection, client: { ...external.connection.client,
    async postMessage(message: Parameters<typeof external.connection.client.postMessage>[0]) {
      entered();
      await transport;
      return external.connection.client.postMessage(message);
    },
  }};
  const features = resolveFeatureConfig({ LANTERN_FEATURES: 'weekly-publishing=off,owner-api=on' }, 'local');
  const f = await coachingFixture(undefined, features, { flagOwnerEmail: 'member@example.test', slack: connection });
  t.after(f.close);
  const settings = await f.request('member', '/api/slack/bot', 'PUT', {
    mode: 'engineer', channelId: 'CENGINEERING', engineerId: f.ids.member,
  });
  assert.equal(settings.status, 200);
  await f.admin.query("UPDATE users SET google_sub='jesusfilm:owner' WHERE id=$1", [f.ids.lead]);
  const {rows: [member]} = await f.admin.query('SELECT department_id FROM memberships WHERE user_id=$1', [f.ids.member]);
  const {rows: [outsider]} = await f.admin.query('SELECT department_id FROM memberships WHERE user_id=$1', [f.ids.outsider]);
  const archive = async (id: string, ref = randomUUID()) => {
    const owner = await linkedOwner(f.runtime, new Set(['lead@example.test']), 'owner',
      {adapter:'rest', ref, client:'slack-test'}, {perOwner:60, overall:240}, features, true, 'archive', id);
    return owner.run('archive', {id, revision:1});
  };
  const bot = createSlackBot({ db: f.runtime, connection, features, origin: f.origin, now: () => new Date('2026-11-29T21:00:00Z') });
  const tick = bot.tick();
  try {
    await Promise.race([sending, tick.then(() => assert.fail('expected Slack delivery'))]);
    assert.deepEqual((await f.admin.query('SELECT status FROM slack_deliveries')).rows, [{status:'sending'}]);
    const ref = randomUUID();
    await assert.rejects(archive(member.department_id, ref), error =>
      error instanceof DepartmentError && error.status === 409 &&
      error.code === 'department_delivery_in_progress' && /retry/i.test(error.message));
    assert.deepEqual((await f.admin.query(
      'SELECT actor_id,action,target_id,outcome FROM owner_audit WHERE request_ref=$1', [ref],
    )).rows, [{actor_id:f.ids.lead, action:'archive', target_id:member.department_id, outcome:'department_delivery_in_progress'}]);
    await archive(outsider.department_id);
  } finally {
    resume();
    await tick;
  }
  assert.deepEqual((await f.admin.query('SELECT status FROM slack_deliveries')).rows, [{status:'sent'}]);
  await archive(member.department_id);
  assert.equal(departmentFailure({code:'55P03'}), undefined, 'ordinary database lock failures remain storage errors');
  await bot.tick();
  assert.equal(external.messages.length, 1);
});

test('reminders use payroll workdays instead of a saved manual fallback in both scheduling and final delivery checks',async()=>{
 const external=slack(),features=resolveFeatureConfig({},'local');
 let time=new Date('2026-11-29T21:00:00Z'); // Monday 10 am Auckland.
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:external.connection,now:()=>time});
 try{
  await f.request('member','/api/slack/preferences','PUT',{timezone:'Pacific/Auckland',workdays:[2],notificationsEnabled:true});
  await f.request('member','/api/slack/bot','PUT',{mode:'engineer',channelId:'CENGINEERING',engineerId:f.ids.member});
  await f.request('lead','/api/availability-mappings','PUT',{source:'ipayroll',externalPersonId:'fixture-staff',memberId:f.ids.member});
  const importer=await (await f.request('lead','/api/availability-tokens','POST',{name:'Collector'})).json();
  const posted=await fetch(f.origin+'/api/v1/availability-imports',{method:'POST',headers:{Authorization:'Bearer '+importer.token,'Content-Type':'application/json'},body:JSON.stringify({source:'ipayroll',complete:true,observedAt:new Date().toISOString(),coverageStart:'2026-11-30',coverageEnd:'2026-12-06',records:[{sourceId:'schedule',externalPersonId:'fixture-staff',kind:'work-schedule',startDate:'2026-11-30',endDate:'2026-12-06',days:[8,0,0,0,0,0,0].map(workingHours=>({workingHours,workingDays:workingHours?1:0}))}]})});
  assert.equal(posted.status,201);
  await createSlackBot({db:f.runtime,connection:external.connection,origin:f.origin,ownerEmail:'member@example.test',features,now:()=>time}).tick();
  assert.equal(external.messages.length,1);
  assert.equal((await f.request('member','/api/slack/preferences','PUT',{timezone:'America/Los_Angeles',workdays:[0],notificationsEnabled:true})).status,200);
  time=new Date('2026-11-30T21:00:00Z'); // NZ Tuesday off; Los Angeles Monday at 1 pm.
  await createSlackBot({db:f.runtime,connection:external.connection,origin:f.origin,ownerEmail:'member@example.test',features,now:()=>time}).tick();
  assert.equal(external.messages.length,1,'payroll dates remain Auckland dates when reminder timezone differs');
 }finally{await f.close();}
});

test('daily update reminders pause for full-day approved leave and resume after a payroll correction', async () => {
 const external = slack(), features = resolveFeatureConfig({}, 'local');
 let time = new Date('2026-11-30T21:00:00Z'); // Monday 1 pm in Los Angeles, Tuesday in Auckland.
 const f = await coachingFixture(undefined, features, {flagOwnerEmail:'member@example.test', slack:external.connection});
 try {
  assert.equal((await f.request('member', '/api/slack/preferences', 'PUT', {
   timezone:'America/Los_Angeles', workdays:[0,1,2,3,4], notificationsEnabled:true,
  })).status, 200);
  assert.equal((await f.request('member', '/api/slack/bot', 'PUT', {mode:'engineer', channelId:'CENGINEERING', engineerId:f.ids.member})).status, 200);
  assert.equal((await f.request('lead', '/api/availability-mappings', 'PUT', {
   source:'ipayroll', externalPersonId:'fixture-staff', memberId:f.ids.member,
  })).status, 200);
  const importer = await (await f.request('lead', '/api/availability-tokens', 'POST', {name:'Collector'})).json();
  const leave = {sourceId:'leave', externalPersonId:'fixture-staff', kind:'leave', startDate:'2026-12-01', endDate:'2026-12-01'};
  async function importLeave(record: typeof leave & {partialDuration?: {amount: number; unit: string}}, observedAt: string) {
   const response = await fetch(f.origin+'/api/v1/availability-imports', {
    method:'POST', headers:{Authorization:'Bearer '+importer.token, 'Content-Type':'application/json'},
    body:JSON.stringify({source:'ipayroll', complete:true, observedAt, coverageStart:'2026-11-30', coverageEnd:'2026-12-04', records:[record]}),
   });
   assert.equal(response.status, 201);
  }
  const bot = createSlackBot({db:f.runtime, connection:external.connection, origin:f.origin, features, now:() => time});
  await importLeave(leave, '2026-11-30T18:00:00.000Z');
  assert.deepEqual(await bot.tick(), {failures:0});
  assert.equal(external.messages.length, 0, 'Tuesday Auckland leave suppresses the Monday Los Angeles reminder');
  await importLeave({...leave, partialDuration:{amount:2, unit:'hours'}}, '2026-11-30T21:01:00.000Z');
  time = new Date('2026-11-30T21:01:00Z');
  assert.deepEqual(await bot.tick(), {failures:0});
  assert.equal(external.messages.length, 1, 'corrected part-day leave leaves the slot eligible');
 } finally { await f.close(); }
});
