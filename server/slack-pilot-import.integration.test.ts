import assert from 'node:assert/strict';
import {test} from 'node:test';
import {coachingFixture} from './coach-test-support.js';
import {importSlackPilot} from './slack-pilot-import.js';

test('pilot import preserves verified schedules and receipts while leaving production delivery paused',async()=>{
 const f=await coachingFixture(undefined,undefined,{flagOwnerEmail:'member@example.test'});
 try {
  const department=(await f.admin.query('SELECT department_id AS id FROM memberships WHERE user_id=$1',[f.ids.member])).rows[0].id;
  const plan={workspaceId:'TWORK',departmentId:department,engineerId:f.ids.member,channelId:'CENGINEERING',recipients:[{memberId:f.ids.member,slackId:'UMEMBER',matchedEmail:'member@example.test',source:'email',timezone:'America/Chicago',workdays:[0,1]}],deliveries:[{job:`reminder:${f.ids.member}:2026-11-30:10:UMEMBER`,channel:'DENGINEER',messageTs:'123.456'},{job:`digest:${department}:2026-11-30`,channel:'CENGINEERING',messageTs:'124.456',cutoff:'2026-11-30T03:15:00Z'}]};
  await importSlackPilot(f.admin,plan,'member@example.test');await importSlackPilot(f.admin,plan,'member@example.test');
  const settings=await (await f.request('member','/api/slack/preferences')).json();assert.equal(settings.timezone,'America/Chicago');assert.deepEqual(settings.workdays,[0,1]);assert.equal(settings.connected,true);
  assert.equal((await (await f.request('member','/api/slack/bot')).json()).mode,'off');
  assert.equal((await f.admin.query('SELECT 1 FROM slack_deliveries')).rowCount,2);
  const conflicting={...plan,recipients:[{...plan.recipients[0]!,slackId:'UOTHER'}]};
  await assert.rejects(importSlackPilot(f.admin,conflicting,'member@example.test'),/conflict/i);
  assert.equal((await f.admin.query('SELECT slack_user_id FROM slack_accounts')).rows[0].slack_user_id,'UMEMBER');
 } finally {await f.close();}
});

test('pilot import refuses cross-department members, ambiguous delivery and unknown ownership fields atomically',async()=>{
 const f=await coachingFixture();
 try {
  const department=(await f.admin.query('SELECT department_id AS id FROM memberships WHERE user_id=$1',[f.ids.member])).rows[0].id;
  const plan={workspaceId:'TWORK',departmentId:department,engineerId:f.ids.member,channelId:'CENGINEERING',recipients:[{memberId:f.ids.outsider,slackId:'UOUTSIDE',matchedEmail:'outsider@example.test',source:'email',timezone:'Pacific/Auckland',workdays:[0,1,2,3,4]}],deliveries:[]};
  await assert.rejects(importSlackPilot(f.admin,plan,'member@example.test'),/active.*department/i);
  await assert.rejects(importSlackPilot(f.admin,{...plan,role:'owner'},'member@example.test'),/invalid/i);
  const ambiguous={...plan,recipients:[{...plan.recipients[0]!,memberId:f.ids.member,slackId:'UMEMBER',matchedEmail:'member@example.test'}],deliveries:[{job:`reminder:${f.ids.member}:2026-11-30:10:UMEMBER`,channel:'DENGINEER',messageTs:'123.456',status:'uncertain'}]};
  await assert.rejects(importSlackPilot(f.admin,ambiguous,'member@example.test'),/invalid/i);
  assert.equal((await f.admin.query('SELECT 1 FROM slack_accounts')).rowCount,0);
  assert.equal((await f.admin.query('SELECT 1 FROM slack_bot_settings')).rowCount,0);
 } finally {await f.close();}
});
