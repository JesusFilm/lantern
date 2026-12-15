import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {TeamAvailabilityView} from '../shared/availability.js';
import {coachingFixture} from './coach-test-support.js';

// Test the dated HTTP contract; fixtures use isolated real PostgreSQL schemas.
test('saved contractor workdays appear separately from notices; missing settings remain unknown', async()=>{
 const f=await coachingFixture();
 try {
  const token=await (await f.request('member','/api/team-api-tokens','POST',{name:'Dashboard'})).json();
  const read=async(date:string)=>{
   const response=await fetch(f.origin+'/api/v1/team-availability?date='+date,{headers:{Authorization:'Bearer '+token.token}});
   assert.equal(response.status,200);return await response.json() as TeamAvailabilityView;
  };
  assert.equal((await f.request('member','/api/slack/preferences','PUT',{timezone:'Pacific/Auckland',workdays:[0,1],notificationsEnabled:true})).status,200);
  await f.admin.query("INSERT INTO slack_preferences(user_id,department_id,timezone,workdays) SELECT user_id,department_id,'Pacific/Auckland','[]' FROM memberships WHERE user_id=$1",[f.ids.peer]);
  assert.deepEqual((await (await f.request('peer','/api/slack/preferences')).json()).workdays,[],'an existing empty calendar must not silently enable reminders');
  const view=await read('2026-12-16');
  assert.deepEqual(view.workdays.find((day:{memberId:string})=>day.memberId===f.ids.member),{memberId:f.ids.member,status:'non-working',source:'manual',stale:false});
  assert.deepEqual(view.workdays.find((day:{memberId:string})=>day.memberId===f.ids.peer),{memberId:f.ids.peer,status:'unknown',source:null,stale:false});
  assert.ok(!view.workdays.some((day:{memberId:string})=>day.memberId===f.ids.outsider));
  assert.deepEqual(view.notices,[]);
  assert.equal((await read('2026-12-14')).workdays.find((day:{memberId:string})=>day.memberId===f.ids.member)!.status,'working');
  await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[f.ids.member]);
  const peerToken=await (await f.request('peer','/api/team-api-tokens','POST',{name:'Peer dashboard'})).json();
  const remaining=await (await fetch(f.origin+'/api/v1/team-availability?date=2026-12-16',{headers:{Authorization:'Bearer '+peerToken.token}})).json() as TeamAvailabilityView;
  assert.ok(!remaining.workdays.some((day:{memberId:string})=>day.memberId===f.ids.member));
 } finally {await f.close();}
});

test('payroll schedules override manual settings by date and cannot be changed through account settings',async()=>{
 const f=await coachingFixture(undefined,undefined,{now:()=>new Date('2026-12-16T00:00:00Z')});
 try {
  await f.request('peer','/api/slack/preferences','PUT',{timezone:'Pacific/Auckland',workdays:[0,1,2,3,4],notificationsEnabled:true});
  await f.request('lead','/api/availability-mappings','PUT',{source:'ipayroll',externalPersonId:'private-staff',memberId:f.ids.peer});
  const importer=await (await f.request('lead','/api/availability-tokens','POST',{name:'Collector'})).json();
  const token=await (await f.request('member','/api/team-api-tokens','POST',{name:'Dashboard'})).json();
  const observedAt=new Date().toISOString();
  const days=[5,5,0,0,0,0,0].map(workingHours=>({workingHours,workingDays:workingHours?1:0}));
  const publish=()=>fetch(f.origin+'/api/v1/availability-imports',{method:'POST',headers:{Authorization:'Bearer '+importer.token,'Content-Type':'application/json'},body:JSON.stringify({source:'ipayroll',complete:true,observedAt,coverageStart:'2026-12-14',coverageEnd:'2026-12-20',records:[{sourceId:'private-schedule',externalPersonId:'private-staff',kind:'work-schedule',startDate:'2026-12-14',endDate:'2026-12-20',days}]})});
  assert.equal((await publish()).status,201);
  assert.equal((await publish()).status,200,'identical retry is safe');
  const read=async(date:string)=> await (await fetch(f.origin+'/api/v1/team-availability?date='+date,{headers:{Authorization:'Bearer '+token.token}})).json() as TeamAvailabilityView;
  const wednesday=await read('2026-12-16');
  assert.deepEqual(wednesday.workdays.find((day:{memberId:string})=>day.memberId===f.ids.peer),{memberId:f.ids.peer,status:'non-working',source:'ipayroll',stale:false,scheduledHours:0,observedAt});
  assert.deepEqual(wednesday.notices,[],'a schedule is not approved leave or out-of-office evidence');
  assert.ok(!JSON.stringify(wednesday).includes('private-'));
  const monday=await read('2026-12-14');
  assert.equal(monday.workdays.find((day:{memberId:string})=>day.memberId===f.ids.peer)!.status,'working');
  assert.equal(monday.workdays.find((day:{memberId:string})=>day.memberId===f.ids.peer)!.scheduledHours,5,'a shorter day is still working');
  assert.equal((await read('2026-12-21')).workdays.find((day:{memberId:string})=>day.memberId===f.ids.peer)!.status,'unknown','do not extend date coverage into a recurring assumption');
  const account=await (await f.request('peer','/api/slack/preferences')).json();
  assert.deepEqual(account.workdays,[0,1]);
  assert.equal(account.workdaySchedule.source,'ipayroll');
  assert.equal(account.workdaySchedule.weekStart,'2026-12-14');
  assert.equal((await f.request('peer','/api/slack/preferences','PUT',{timezone:'UTC',workdays:[0,1,2],notificationsEnabled:true})).status,409);
  const timezone=await f.request('peer','/api/slack/preferences','PUT',{timezone:'UTC',workdays:[0,1],notificationsEnabled:true});
  assert.equal(timezone.status,200,'timezone remains editable');
  assert.equal((await timezone.json()).workdaySchedule.source,'ipayroll');
  assert.equal((await f.request('member','/api/slack/preferences','PUT',{timezone:'UTC',workdays:[0],notificationsEnabled:true})).status,200,'contractors can still select their workdays');
 }finally{await f.close();}
});

test('failed or leave-only imports cannot release payroll ownership, and stale schedules cannot mark someone off',async()=>{
 const f=await coachingFixture(undefined,undefined,{now:()=>new Date('2026-12-16T00:00:00Z')});
 try{
  await f.request('lead','/api/availability-mappings','PUT',{source:'ipayroll',externalPersonId:'staff',memberId:f.ids.peer});
  await f.request('peer','/api/slack/preferences','PUT',{timezone:'Pacific/Auckland',workdays:[0,2],notificationsEnabled:true});
  const importer=await (await f.request('lead','/api/availability-tokens','POST',{name:'Collector'})).json();
  const old=new Date(Date.now()-37*3600_000).toISOString();
  const schedule={sourceId:'schedule',externalPersonId:'staff',kind:'work-schedule',startDate:'2026-12-14',endDate:'2026-12-20',days:[5,5,0,0,0,0,0].map(workingHours=>({workingHours,workingDays:workingHours?1:0}))};
  const post=(records:unknown[],observedAt:string)=>fetch(f.origin+'/api/v1/availability-imports',{method:'POST',headers:{Authorization:'Bearer '+importer.token,'Content-Type':'application/json'},body:JSON.stringify({source:'ipayroll',complete:true,observedAt,coverageStart:'2026-12-14',coverageEnd:'2026-12-20',records})});
  assert.equal((await post([schedule],old)).status,201);
  const read=async()=> (await (await f.request('member','/api/team-availability?date=2026-12-16')).json()).workdays.find((day:{memberId:string})=>day.memberId===f.ids.peer);
  const stale=await read();assert.equal(stale.status,'unknown');assert.equal(stale.source,'ipayroll');assert.equal(stale.stale,true);
  for(const changed of [
   {...schedule,memberId:f.ids.member},
   {...schedule,externalPersonId:'unmapped'},
   {...schedule,days:[{workingHours:null,workingDays:0}]},
   {...schedule,days:schedule.days.slice(1)},
   {...schedule,days:schedule.days.map(()=>({workingHours:0,workingDays:1}))},
   {...schedule,days:schedule.days.map(()=>({workingHours:25,workingDays:1}))},
  ])assert.ok([400,409].includes((await post([changed],new Date().toISOString())).status));
  assert.deepEqual(await read(),stale,'invalid source reads cannot clear prior data');
  assert.equal((await post([],new Date().toISOString())).status,201,'legacy leave-only snapshots still reconcile leave');
  const account=await (await f.request('peer','/api/slack/preferences')).json();
  assert.equal(account.workdaySchedule.source,'ipayroll','omitting schedules is not evidence that the source setting was removed');
  assert.equal((await f.request('peer','/api/slack/preferences','PUT',{timezone:'UTC',workdays:[0,1,2,3,4],notificationsEnabled:true})).status,409);
 }finally{await f.close();}
});
