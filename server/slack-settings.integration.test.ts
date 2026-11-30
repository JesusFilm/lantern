import assert from 'node:assert/strict';
import {test} from 'node:test';
import {coachingFixture} from './coach-test-support.js';

test('members persist their own Slack timezone, workdays and notification preference', async()=>{
 const f=await coachingFixture();
 try {
  const initial=await f.request('member','/api/slack/preferences');
  assert.equal(initial.status,200);
  assert.deepEqual(await initial.json(),{timezone:'Pacific/Auckland',workdays:[0,1,2,3,4],notificationsEnabled:true,connected:false});
  const saved=await f.request('member','/api/slack/preferences','PUT',{timezone:'America/Chicago',workdays:[0,2,4],notificationsEnabled:true});
  assert.equal(saved.status,200);
  assert.deepEqual(await saved.json(),{timezone:'America/Chicago',workdays:[0,2,4],notificationsEnabled:true,connected:false});
  assert.deepEqual(await (await f.request('member','/api/slack/preferences')).json(),{timezone:'America/Chicago',workdays:[0,2,4],notificationsEnabled:true,connected:false});
  assert.equal((await (await f.request('peer','/api/slack/preferences')).json()).timezone,'Pacific/Auckland');
 } finally {await f.close();}
});

test('private drafts publish on the member’s local date rather than Auckland’s date', async()=>{
 const f=await coachingFixture(undefined,undefined,{now:()=>new Date('2026-11-30T03:30:00Z')});
 try {
  // Enable the existing publishing journey and select Sunday evening in Los Angeles.
  const {resolveFeatureConfig}=await import('./features.js');
  const {createApp}=await import('./app.js');
  f.server.removeAllListeners('request');
  f.server.on('request',createApp(f.runtime,{origin:f.origin,now:()=>new Date('2026-11-30T03:30:00Z'),features:resolveFeatureConfig({},'local')}));
  assert.equal((await f.request('member','/api/slack/preferences','PUT',{timezone:'America/Los_Angeles',workdays:[0,1,2,3,4],notificationsEnabled:true})).status,200);
  assert.equal((await f.request('member','/api/weeks/2026-11-23/plans','POST',{version:0,goals:[{text:'Release safely',links:[]}]})).status,201);
  const saved=await f.request('member','/api/weeks/2026-11-23/drafts','POST',{date:'2026-11-29',body:'Finished Sunday work.',planVersion:1,goalStatuses:[]});
  assert.equal(saved.status,201);
  const record=await saved.json();
  const published=await f.request('member','/api/weeks/2026-11-23/publish','POST',{draftId:record.drafts[0].id});
  assert.equal(published.status,201);
  assert.equal((await published.json()).updates[0].date,'2026-11-29');
  const future=await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:0,goals:[{text:'Monday work',links:[]}]});
  assert.equal(future.status,201);
  assert.equal((await f.request('member','/api/weeks/2026-11-30/drafts','POST',{date:'2026-11-30',body:'Still Sunday here.',planVersion:1,goalStatuses:[]})).status,400);
 } finally {await f.close();}
});

test('invalid settings, client ownership claims and inactive membership cannot change preferences',async()=>{
 const f=await coachingFixture();
 try {
  for(const body of [
   {timezone:'Pacific/Auckland',workdays:[],notificationsEnabled:true},
   {timezone:'Pacific/Auckland',workdays:[0],notificationsEnabled:false},
   {timezone:'Not/AZone',workdays:[0],notificationsEnabled:true},
   {timezone:'Pacific/Auckland',workdays:[0,0],notificationsEnabled:true},
   {timezone:'Pacific/Auckland',workdays:[5],notificationsEnabled:true},
   {timezone:'Pacific/Auckland',workdays:[6],notificationsEnabled:true},
   {timezone:'Pacific/Auckland',workdays:[7],notificationsEnabled:true},
   {timezone:'Pacific/Auckland',workdays:[true],notificationsEnabled:true},
   {timezone:'Pacific/Auckland',workdays:[],notificationsEnabled:'yes'},
   {timezone:'Pacific/Auckland',workdays:[0],notificationsEnabled:true,userId:f.ids.peer},
  ]) assert.equal((await f.request('member','/api/slack/preferences','PUT',body)).status,400);
  assert.deepEqual((await (await f.request('member','/api/slack/preferences')).json()).workdays,[0,1,2,3,4]);
  assert.equal((await f.request('member','/api/slack/preferences','PUT',{timezone:'Pacific/Auckland',workdays:[0],notificationsEnabled:true})).status,200);
  await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[f.ids.member]);
  assert.equal((await f.request('member','/api/slack/preferences')).status,403);
  assert.equal((await f.request('member','/api/slack/preferences','PUT',{timezone:'UTC',workdays:[0],notificationsEnabled:true})).status,403);
  await f.admin.query('UPDATE memberships SET deleted_at=NULL WHERE user_id=$1',[f.ids.member]);
  assert.deepEqual(await (await f.request('member','/api/slack/preferences')).json(),{timezone:'Pacific/Auckland',workdays:[0],notificationsEnabled:true,connected:false});
 } finally {await f.close();}
});

test('hidden settings and unauthenticated requests do not expose or accept preferences',async()=>{
 const {resolveFeatureConfig}=await import('./features.js');
 const f=await coachingFixture(undefined,resolveFeatureConfig({LANTERN_FEATURES:'slack-updates=off'},'local'));
 try {
  assert.equal((await f.request('member','/api/slack/preferences')).status,404);
  assert.equal((await f.request('nobody','/api/slack/preferences')).status,401);
 } finally {await f.close();}
});

test('only the configured owner can control the department bot',async()=>{
 const f=await coachingFixture(undefined,undefined,{flagOwnerEmail:'member@example.test'});
 try {
  const initial=await f.request('member','/api/slack/bot');
  assert.equal(initial.status,200);
  assert.equal((await initial.json()).mode,'off');
  assert.equal((await (await f.request('member','/api/session')).json()).slackBotOwner,true);
  assert.equal((await (await f.request('peer','/api/session')).json()).slackBotOwner,false);
  assert.equal((await f.request('member','/api/slack/bot','PUT',{mode:'team',channelId:'CENGINEERING',engineerId:f.ids.member})).status,503);
  const changed=await f.request('member','/api/slack/bot','PUT',{mode:'off',channelId:'CENGINEERING',engineerId:f.ids.member});
  assert.equal(changed.status,200);
  assert.equal((await changed.json()).channelId,'CENGINEERING');
  assert.equal((await f.request('lead','/api/slack/bot')).status,403);
  assert.equal((await f.request('peer','/api/slack/bot','PUT',{mode:'team',channelId:'COTHER',engineerId:f.ids.peer})).status,403);
  assert.equal((await (await f.request('member','/api/slack/bot')).json()).mode,'off');
 } finally {await f.close();}
});

test('hidden Slack settings leave session, draft validation and publication on the default Auckland date',async()=>{
 const {resolveFeatureConfig}=await import('./features.js');
 const f=await coachingFixture(undefined,resolveFeatureConfig({LANTERN_FEATURES:'slack-updates=off'},'local'),{now:()=>new Date('2026-11-30T03:30:00Z')});
 try{
  await f.admin.query("INSERT INTO slack_preferences(user_id,department_id,timezone,workdays,notifications_enabled) SELECT $1,department_id,'America/Los_Angeles','[0,1,2,3,4]',true FROM memberships WHERE user_id=$1",[f.ids.member]);
  assert.equal((await (await f.request('member','/api/session')).json()).timezone,undefined);
  assert.equal((await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:0,goals:[{text:'Monday',links:[]}]})).status,201);
  const response=await f.request('member','/api/weeks/2026-11-30/drafts','POST',{date:'2026-11-30',body:'Monday progress.',planVersion:1,goalStatuses:[]});assert.equal(response.status,201);
  const record=await response.json();assert.equal((await f.request('member','/api/weeks/2026-11-30/publish','POST',{draftId:record.drafts[0].id})).status,201);
 }finally{await f.close();}
});

test('loading a signed-in session does not wait for an unrelated membership write lock',async()=>{
 const f=await coachingFixture();const lock=await f.admin.connect();
 try{
  await lock.query('BEGIN');await lock.query('SELECT pg_advisory_xact_lock(603106)');
  const response=await fetch(f.origin+'/api/session',{headers:{Cookie:'lantern-session=member'},signal:AbortSignal.timeout(1000)});
  assert.equal(response.status,200);const session:unknown=await response.json();
  assert.ok(session&&typeof session==='object'&&'user' in session);const user=session.user;
  assert.ok(user&&typeof user==='object'&&'id' in user);assert.equal(user.id,f.ids.member);
 }finally{await lock.query('ROLLBACK');lock.release();await f.close();}
});
