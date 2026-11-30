import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createSlackBot, type SlackConnection, type SlackMessage} from './slack-bot.js';
import {resolveFeatureConfig} from './features.js';
import {coachingFixture} from './coach-test-support.js';

test('scheduled coaching waits for quiet edits, asks privately once and links to Goals',async()=>{
 const messages:SlackMessage[]=[],inputs:unknown[]=[];
 const connection:SlackConnection={workspaceId:'TWORK',appId:'AWORK',client:{
  lookupUserByEmail:async email=>({id:email==='member@example.test'?'UMEMBER':'U'+email.split('@')[0]!.toUpperCase(),email,workspaceId:'TWORK'}),openView:async()=>{},
  postMessage:async message=>{messages.push(message);return{channel:'DPRIVATE',ts:'1.1'};},
 }};
 const features=resolveFeatureConfig({LANTERN_FEATURES:'weekly-publishing=off'},'local');
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:connection});
 let time=new Date('2026-11-30T07:00:00Z');
 try {
  await f.request('member','/api/slack/bot','PUT',{mode:'team',channelId:'CTEAM',engineerId:f.ids.member});
  await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:0,goals:[{text:'Make a report',links:[]},{text:'PRIVATE',visibility:'private',links:[]}]});
  await f.admin.query("UPDATE weekly_plans SET created_at='2026-11-30T06:56:00Z'");
  connection.goalCoaching={memberIds:new Set([f.ids.member]),assess:async input=>{
   inputs.push(input);return {questions:[{goalId:input.assessGoalIds[0],text:'What decision should this report help someone make?'}]};
  }};
  const bot=()=>createSlackBot({db:f.runtime,connection,origin:f.origin,ownerEmail:'member@example.test',features,now:()=>time});
  assert.deepEqual(await bot().tick(),{failures:0});assert.equal(inputs.length,0);
  time=new Date('2026-11-30T07:01:00Z');
  await Promise.all([bot().tick(),bot().tick()]);
  assert.equal(messages.length,1);assert.equal(messages[0]!.channel,'UMEMBER');
  assert.match(messages[0]!.text,/What decision/);assert.doesNotMatch(JSON.stringify(inputs),/PRIVATE|example.test|links/);
  assert.match(JSON.stringify(messages[0]!.blocks),/view=goals/);
  await bot().tick();assert.equal(messages.length,1);
  const record=await (await f.request('member','/api/weeks/2026-11-30')).json();
  await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:1,goals:record.plans[0].goals.map((g:{text:string})=>({...g,text:g.text==='Make a report'?'Understand the report audience':g.text}))});
  await f.admin.query("UPDATE weekly_plans SET created_at='2026-11-30T07:01:00Z' WHERE version=2");
  time=new Date('2026-11-30T07:05:00Z');await bot().tick();assert.equal(messages.length,1);
  time=new Date('2026-11-30T07:06:00Z');await bot().tick();assert.equal(messages.length,2);
 } finally {await f.close();}
});

test('silent assessments persist, invalid guidance retries, and a superseded plan never sends',async()=>{
 const messages:SlackMessage[]=[];let calls=0,behavior='invalid';
 const connection:SlackConnection={workspaceId:'TWORK',appId:'AWORK',client:{
  lookupUserByEmail:async email=>({id:email==='member@example.test'?'UMEMBER':'U'+email.split('@')[0]!.toUpperCase(),email,workspaceId:'TWORK'}),openView:async()=>{},
  postMessage:async message=>{messages.push(message);return{channel:'DPRIVATE',ts:'1.1'};},
 }};
 const features=resolveFeatureConfig({LANTERN_FEATURES:'weekly-publishing=off'},'local');
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:connection});
 const time=new Date('2026-11-30T07:00:00Z');
 try {
  await f.request('member','/api/slack/bot','PUT',{mode:'team',channelId:'CTEAM',engineerId:f.ids.member});
  await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:0,goals:[{text:'Release safely',links:[]}]});
  await f.admin.query("UPDATE weekly_plans SET created_at='2026-11-30T06:50:00Z'");
  connection.goalCoaching={memberIds:new Set([f.ids.member]),assess:async input=>{
   calls++;
   if(behavior==='invalid')return {questions:[{goalId:'foreign',text:'Invented?'}]};
   if(behavior==='stale') {
    const record=await (await f.request('member','/api/weeks/2026-11-30')).json();
    await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:record.plans[0].version,goals:[{...record.plans[0].goals[0],text:'Changed during inference'}]});
    return {questions:[{goalId:input.assessGoalIds[0],text:'What changes?'}]};
   }
   return {questions:[]};
  }};
  const bot=()=>createSlackBot({db:f.runtime,connection,origin:f.origin,features,now:()=>time});
  assert.equal((await bot().tick()).failures,1);assert.equal(messages.length,0);
  behavior='stale';await bot().tick();assert.equal(messages.length,0);
  await f.admin.query("UPDATE weekly_plans SET created_at='2026-11-30T06:50:00Z'");
  behavior='silent';await bot().tick();const assessedCalls=calls;
  await bot().tick();assert.equal(calls,assessedCalls);assert.equal(messages.length,0);
 } finally {await f.close();}
});

test('coaching excludes completed draft goals and honors paused delivery, engineer mode and feature access',async()=>{
 const inputs:Array<{goals:Array<{goalId:string;text:string}>}>=[];
 const connection:SlackConnection={workspaceId:'TWORK',appId:'AWORK',client:{
  lookupUserByEmail:async email=>({id:'U'+email.split('@')[0]!.toUpperCase(),email,workspaceId:'TWORK'}),openView:async()=>{},
  postMessage:async()=>({channel:'DPRIVATE',ts:'1.1'}),
 }};
 const features=resolveFeatureConfig({},'local');
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:connection});
 const time=new Date('2026-11-30T07:00:00Z');
 try {
  await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:0,goals:[{text:'Completed',links:[]},{text:'Still active',links:[]},{text:'Lead only',visibility:'lead',links:[]}]});
  const record=await (await f.request('member','/api/weeks/2026-11-30')).json();
  await f.request('member','/api/weeks/2026-11-30/drafts','POST',{date:'2026-11-30',body:'PRIVATE DRAFT',planVersion:1,goalStatuses:[{goalId:record.plans[0].goals[0].id,status:'done'}]});
  await f.admin.query("UPDATE weekly_plans SET created_at='2026-11-30T06:50:00Z'");
  connection.goalCoaching={memberIds:new Set([f.ids.member]),assess:async input=>{inputs.push(input);return{questions:[]};}};
  const tick=(settings=features)=>createSlackBot({db:f.runtime,connection,origin:f.origin,features:settings,now:()=>time}).tick();
  await f.request('member','/api/slack/bot','PUT',{mode:'off',channelId:'CTEAM',engineerId:f.ids.member});
  await tick();assert.equal(inputs.length,0);
  await f.request('member','/api/slack/bot','PUT',{mode:'engineer',channelId:'CTEAM',engineerId:f.ids.peer});
  await tick();assert.equal(inputs.length,0);
  await f.request('member','/api/slack/bot','PUT',{mode:'team',channelId:'CTEAM',engineerId:f.ids.member});
  await tick(resolveFeatureConfig({LANTERN_FEATURES:'slack-updates=off'},'local'));assert.equal(inputs.length,0);
  await tick();assert.equal(inputs.length,1);assert.deepEqual(inputs[0]!.goals.map(g=>g.text),['Still active']);
 } finally {await f.close();}
});

test('revoked membership blocks guidance without starving another pilot member or leaking outsider goals',async()=>{
 const messages:SlackMessage[]=[];
 const connection:SlackConnection={workspaceId:'TWORK',appId:'AWORK',client:{
  lookupUserByEmail:async email=>({id:'U'+email.split('@')[0]!.toUpperCase(),email,workspaceId:'TWORK'}),openView:async()=>{},
  postMessage:async message=>{messages.push(message);return{channel:'DPRIVATE',ts:'1.1'};},
 }};
 const features=resolveFeatureConfig({LANTERN_FEATURES:'weekly-publishing=off'},'local');
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:connection});
 try {
  await f.request('member','/api/slack/bot','PUT',{mode:'team',channelId:'CTEAM',engineerId:f.ids.member});
  for(const role of ['member','peer','outsider'])await f.request(role,'/api/weeks/2026-11-30/plans','POST',{version:0,goals:[{text:role,links:[]}]});
  await f.admin.query("UPDATE weekly_plans SET created_at='2026-11-30T06:50:00Z'");
  connection.goalCoaching={memberIds:new Set([f.ids.member,f.ids.peer,f.ids.outsider]),assess:async input=>{
   assert.notEqual(input.goals[0]!.text,'outsider');
   if(input.goals[0]!.text==='member')await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[f.ids.member]);
   return{questions:[{goalId:input.assessGoalIds[0],text:'What will change this week?'}]};
  }};
  await createSlackBot({db:f.runtime,connection,origin:f.origin,features,now:()=>new Date('2026-11-30T07:00:00Z')}).tick();
  assert.equal(messages.length,1);assert.equal(messages[0]!.channel,'UPEER');
 } finally {await f.close();}
});

test('slow goal inference cannot hold up due reminder delivery',async()=>{
 const messages:SlackMessage[]=[];let start!:()=>void,release!:()=>void;
 const started=new Promise<void>(resolve=>start=resolve),waiting=new Promise<void>(resolve=>release=resolve);
 const connection:SlackConnection={workspaceId:'TWORK',appId:'AWORK',client:{
  lookupUserByEmail:async email=>({id:'U'+email.split('@')[0]!.toUpperCase(),email,workspaceId:'TWORK'}),openView:async()=>{},
  postMessage:async message=>{messages.push(message);return{channel:'DPRIVATE',ts:'1.1'};},
 }};
 const features=resolveFeatureConfig({LANTERN_FEATURES:'weekly-publishing=off'},'local');
 const f=await coachingFixture(undefined,features,{flagOwnerEmail:'member@example.test',slack:connection});
 let pending:Promise<unknown>|undefined;
 try {
  await f.request('member','/api/slack/bot','PUT',{mode:'engineer',channelId:'CTEAM',engineerId:f.ids.member});
  await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:0,goals:[{text:'Plan',links:[]}]});
  await f.admin.query("UPDATE weekly_plans SET created_at='2026-11-29T20:50:00Z'");
  connection.goalCoaching={memberIds:new Set([f.ids.member]),assess:async()=>{start();await waiting;return{questions:[]};}};
  pending=createSlackBot({db:f.runtime,connection,origin:f.origin,features,now:()=>new Date('2026-11-29T21:00:00Z')}).tick();
  await started;assert.equal(messages.length,1,'the due reminder arrives before model completion');
 } finally {release();await pending;await f.close();}
});
