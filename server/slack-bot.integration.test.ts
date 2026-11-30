import {createSlackBot} from './slack-bot.js';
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
 const f=await coachingFixture(undefined,undefined,{flagOwnerEmail:'member@example.test',slack:external.connection});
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
  await createSlackBot(options).tick();
  assert.equal(external.messages.length,2);
  assert.match(external.messages[1]!.text,/No updates posted/,'already included posts do not repeat');
  assert.equal(inputs.length,1,'an empty interval requires no inference');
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
