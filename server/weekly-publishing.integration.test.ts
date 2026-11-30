import type { TeamPoints } from '../shared/team-points.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveFeatureConfig } from './features.js';
import { coachingFixture } from './coach-test-support.js';

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const start = new Date(today + 'T12:00:00Z'); start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
const week = start.toISOString().slice(0, 10), path = '/api/weeks/' + week;

test('daily drafts survive reload privately; posting publishes once and updates retain the original points', async t => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({}, 'local')); t.after(() => f.close());
  const plan=await(await f.request('member', path + '/plans', 'POST', { version: 0, goals: [{ text: 'Ship the guide', links: [] }] })).json();
  const goalId=plan.plans[0].goals[0].id;
  const draft = { date: today, body: 'Private work in progress', planVersion: 1, goalStatuses: [{goalId,status:'on-track'}] };
  const response = await f.request('member', path + '/drafts', 'POST', draft);
  assert.equal(response.status, 201);
  const saved = await response.json();
  assert.equal(saved.drafts[0].body, draft.body);
  assert.deepEqual(saved.updates, []);
  assert.equal((await (await f.request('member', path)).json()).drafts[0].id, saved.drafts[0].id);
  assert.deepEqual((await (await f.request('peer', path)).json()).drafts ?? [], []);
  const team = () => f.request('peer', '/api/team-updates?date=' + today).then(r => r.json());
  assert.equal((await team()).members.find((m: { id: string }) => m.id === f.ids.member).update, null);
  const publish = () => f.request('member', path + '/publish', 'POST', { draftId: saved.drafts[0].id });
  const posted = await publish(); assert.equal(posted.status, 201);
  const entry = (await posted.json()).updates[0];
  assert.equal(entry.points, 5); assert.equal(entry.rank, 1); assert.ok(entry.postedAt);
  assert.equal((await team()).members.find((m: { id: string }) => m.id === f.ids.member).update.body, draft.body);
  assert.equal((await publish()).status, 201);
  const edit = await (await f.request('member', path + '/drafts', 'POST', { ...draft, body: 'Ready for review', goalStatuses:[{goalId,status:'blocked'}] })).json();
  assert.equal((await team()).members.find((m: { id: string }) => m.id === f.ids.member).update.body, draft.body);
  assert.equal((await team()).members.find((m: { id: string }) => m.id === f.ids.member).update.goalStatuses[0].status,'on-track');
  const updated = await f.request('member', path + '/publish', 'POST', { draftId: edit.drafts[0].id });
  assert.equal(updated.status, 201);
  const latest = (await updated.json()).updates[0];
  assert.equal(latest.body, 'Ready for review');
  assert.equal(latest.goalStatuses[0].status,'blocked');
  assert.equal(latest.points, 5); assert.equal(latest.rank, 1); assert.equal(latest.postedAt, entry.postedAt);
});

test('the TV bearer API returns the daily podium and weekly points scoped to its department', async t => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({}, 'local')); t.after(() => f.close());
  const token = await (await f.request('member', '/api/team-api-tokens', 'POST', { name: 'TV' })).json();
  const tv = (query = '') => fetch(f.origin + '/api/v1/team-points' + query, { headers: { Authorization: 'Bearer ' + token.token } });
  const empty = await tv(); assert.equal(empty.status, 200);
  const initial = await empty.json() as TeamPoints;
  assert.equal(initial.date, today); assert.equal(initial.week, week); assert.equal(initial.timezone, 'Pacific/Auckland');
  assert.equal(initial.nextPlace,1);
  assert.deepEqual(initial.podium, []); assert.equal(initial.members.length, 3);
  for (const actor of ['peer', 'lead', 'member', 'outsider']) {
    await f.request(actor, path + '/plans', 'POST', { version: 0, goals: [{ text: actor + ' work', links: [] }] });
    const saved = await (await f.request(actor, path + '/drafts', 'POST', { date: today, body: actor + ' update', planVersion: 1, goalStatuses: [] })).json();
    if(actor!=='outsider') {
      const view=await fetch(f.origin+'/api/v1/team-updates?date='+today,{headers:{Authorization:'Bearer '+token.token}});
      assert.equal(view.status,200);
      assert.equal((await view.text()).includes(actor+' update'),false);
    }
    assert.equal((await f.request(actor, path + '/publish', 'POST', { draftId: saved.drafts[0].id })).status, 201);
  }
  const points = await (await tv()).json() as TeamPoints;
  assert.equal(points.nextPlace,4);
  assert.deepEqual(points.podium.map(m => [m.id,m.rank,m.dailyPoints]), [[f.ids.peer,1,5],[f.ids.lead,2,3],[f.ids.member,3,2]]);
  assert.equal(points.members.find(m=>m.id===f.ids.member)?.weeklyPoints, 2);
  assert.equal(points.members.some((m: {id:string})=>m.id===f.ids.outsider),false);
  assert.equal((await tv('?departmentId=forged')).status,400);
  assert.equal((await fetch(f.origin+'/api/v1/team-points')).status,401);
  assert.equal((await tv('?date=2026-02-30')).status,400);
  await f.request('member','/api/team-api-tokens/'+token.id,'DELETE');
  assert.equal((await tv()).status,401);
});

test('posting rejects stale, empty, foreign and non-today drafts without changing published work', async t => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({}, 'local')); t.after(() => f.close());
  const payload={date:today,body:'First draft',planVersion:1,goalStatuses:[]};
  await f.request('member',path+'/plans','POST',{version:0,goals:[{text:'Write the guide',links:[]}]});
  const save=async(body:string)=>(await (await f.request('member',path+'/drafts','POST',{...payload,body})).json()).drafts[0];
  const old=await save('First draft'),latest=await save('Newer draft');
  assert.equal((await f.request('member',path+'/publish','POST',{draftId:old.id})).status,404);
  assert.equal((await f.request('peer',path+'/publish','POST',{draftId:latest.id})).status,404);
  for(const extra of [{points:999},{rank:1},{userId:f.ids.peer},{departmentId:'forged'}])
    assert.equal((await f.request('member',path+'/publish','POST',{draftId:latest.id,...extra})).status,400);
  const empty=await save('   ');
  assert.equal((await f.request('member',path+'/publish','POST',{draftId:empty.id})).status,400);
  const valid=await save('Ready');
  await f.request('member',path+'/plans','POST',{version:1,goals:[{text:'Changed plan',links:[]}]});
  assert.equal((await f.request('member',path+'/publish','POST',{draftId:valid.id})).status,409);
  assert.deepEqual((await (await f.request('member',path)).json()).updates,[]);
  const tomorrow=new Date(today+'T12:00:00Z');tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
  assert.equal((await f.request('member',path+'/drafts','POST',{...payload,date:tomorrow.toISOString().slice(0,10)})).status,400);
  assert.equal((await f.request('member',path+'/updates','POST',payload)).status,409);
  await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[f.ids.member]);
  assert.equal((await f.request('member',path+'/publish','POST',{draftId:valid.id})).status,403);
  assert.equal((await f.request('member',path+'/drafts','POST',payload)).status,403);
  assert.equal((await f.request('missing',path+'/publish','POST',{draftId:valid.id})).status,401);
});

test('simultaneous posts have distinct stable places; fourth place earns one point and ended memberships do not reassign places',async t=>{
  const f=await coachingFixture(undefined,resolveFeatureConfig({},'local'));t.after(()=>f.close());
  // Add a fourth synthetic department member, preserving the separate outsider.
  const {randomUUID}=await import('node:crypto');const {hash}=await import('./access.js');const fourth=randomUUID();
  await f.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1::uuid,$1::text,'fourth@example.test','Fourth')",[fourth]);
  await f.admin.query("INSERT INTO approved_emails VALUES('fourth@example.test')");
  await f.admin.query("INSERT INTO memberships SELECT $1,department_id,'member',NULL FROM memberships WHERE user_id=$2",[fourth,f.ids.member]);
  await f.admin.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[hash('fourth'),fourth]);
  const drafts:Record<string,string>={};
  for(const actor of ['member','peer','lead','fourth']){
    await f.request(actor,path+'/plans','POST',{version:0,goals:[{text:actor+' work',links:[]}]});
    const record=await(await f.request(actor,path+'/drafts','POST',{date:today,body:actor+' post',planVersion:1,goalStatuses:[]})).json();
    drafts[actor]=record.drafts[0].id;
  }
  const publish=(actor:string)=>f.request(actor,path+'/publish','POST',{draftId:drafts[actor]});
  const first=await Promise.all(['member','peer','lead'].map(publish));
  assert.deepEqual(first.map(r=>r.status),[201,201,201]);
  const awards=await Promise.all(first.map(async r=>(await r.json()).updates[0]));
  assert.deepEqual(awards.map(a=>a.rank).sort(),[1,2,3]);
  assert.deepEqual(awards.map(a=>a.points).sort(),[2,3,5]);
  await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[f.ids.peer]);
  const last=await(await publish('fourth')).json();assert.equal(last.updates[0].rank,4);assert.equal(last.updates[0].points,1);
  const counts=await(await f.request('fourth','/api/team-points')).json();
  assert.equal(counts.members.some((m:{id:string})=>m.id===f.ids.peer),false);
  assert.equal(counts.members.find((m:{id:string})=>m.id===fourth).weeklyPoints,1);
});

test('disabled publishing preserves legacy autosave and hides draft, publish and points routes',async t=>{
  const f=await coachingFixture(undefined,undefined,{defaultFeatures:false});t.after(()=>f.close());
  await f.request('member',path+'/plans','POST',{version:0,goals:[{text:'Legacy work',links:[]}]});
  const payload={date:today,body:'Public autosave',planVersion:1,goalStatuses:[]};
  assert.equal((await f.request('member',path+'/drafts','POST',payload)).status,404);
  assert.equal((await f.request('member',path+'/publish','POST',{draftId:'missing'})).status,404);
  assert.equal((await f.request('member','/api/team-points')).status,404);
  assert.equal((await f.request('member',path+'/updates','POST',payload)).status,201);
  const team=await(await f.request('peer','/api/team-updates?date='+today)).json();
  assert.equal(team.members.find((m:{id:string})=>m.id===f.ids.member).update.body,'Public autosave');
});

test('historical point counts sum only the selected Monday–Sunday week and retain earned history',async t=>{
  const f=await coachingFixture(undefined,resolveFeatureConfig({},'local'));t.after(()=>f.close());
  // Historical fixture awards are immutable inputs; assertions use the public API.
  await f.admin.query(`INSERT INTO daily_update_points(user_id,department_id,update_date,rank,points)
    SELECT user_id,department_id,day,place,award FROM memberships CROSS JOIN
    (VALUES ('2026-11-18'::date,1,5),('2026-11-19'::date,2,3),('2026-11-23'::date,1,5)) fixture(day,place,award)
    WHERE user_id=$1`,[f.ids.member]);
  const result=await(await f.request('peer','/api/team-points?date=2026-11-19')).json();
  assert.equal(result.week,'2026-11-16');
  const person=result.members.find((m:{id:string})=>m.id===f.ids.member);
  assert.equal(person.dailyPoints,3);assert.equal(person.weeklyPoints,8);assert.equal(person.rank,2);
  assert.deepEqual(result.podium.map((m:{rank:number})=>m.rank),[2]);
  await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[f.ids.member]);
  assert.equal((await(await f.request('peer','/api/team-points?date=2026-11-19')).json()).members.some((m:{id:string})=>m.id===f.ids.member),false);
  await f.admin.query('UPDATE memberships SET deleted_at=NULL WHERE user_id=$1',[f.ids.member]);
  assert.equal((await(await f.request('peer','/api/team-points?date=2026-11-19')).json()).members.find((m:{id:string})=>m.id===f.ids.member).weeklyPoints,8);
});

test('a failed publication rolls back its award and keeps the private draft available for retry',async t=>{
  const f=await coachingFixture(undefined,resolveFeatureConfig({},'local'));t.after(()=>f.close());
  await f.request('member',path+'/plans','POST',{version:0,goals:[{text:'Publish reliably',links:[]}]});
  const record=await(await f.request('member',path+'/drafts','POST',{date:today,body:'Ready to post',planVersion:1,goalStatuses:[]})).json();
  const draftId=record.drafts[0].id;
  await f.migration.query(`CREATE FUNCTION reject_test_post() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic publication failure'; END $$;
    CREATE TRIGGER reject_test_post BEFORE INSERT ON daily_updates FOR EACH ROW EXECUTE FUNCTION reject_test_post()`);
  assert.equal((await f.request('member',path+'/publish','POST',{draftId})).status,503);
  assert.deepEqual((await(await f.request('member','/api/team-points')).json()).podium,[]);
  const retained=await(await f.request('member',path)).json();assert.deepEqual(retained.updates,[]);assert.equal(retained.drafts[0].id,draftId);
  await f.migration.query('DROP TRIGGER reject_test_post ON daily_updates; DROP FUNCTION reject_test_post()');
  const posted=await(await f.request('member',path+'/publish','POST',{draftId})).json();assert.equal(posted.updates[0].points,5);assert.equal(posted.updates[0].rank,1);
});

test('the server rolls today over at Auckland midnight and rejects yesterday’s unpublished draft',async t=>{
  let now=new Date('2026-11-29T10:59:59Z');
  const f=await coachingFixture(undefined,resolveFeatureConfig({},'local'),{now:()=>now});t.after(()=>f.close());
  const oldPath='/api/weeks/2026-11-23';
  await f.request('member',oldPath+'/plans','POST',{version:0,goals:[{text:'Sunday work',links:[]}]});
  const saved=await(await f.request('member',oldPath+'/drafts','POST',{date:'2026-11-29',body:'Sunday draft',planVersion:1,goalStatuses:[]})).json();
  assert.equal((await(await f.request('peer','/api/team-points')).json()).date,'2026-11-29');
  now=new Date('2026-11-29T11:00:00Z');
  const monday=await(await f.request('peer','/api/team-points')).json();
  assert.equal(monday.date,'2026-11-30');assert.equal(monday.week,'2026-11-30');
  assert.equal((await f.request('member',oldPath+'/publish','POST',{draftId:saved.drafts[0].id})).status,400);
  assert.equal((await(await f.request('member',oldPath)).json()).drafts[0].body,'Sunday draft');
});

test('a draft older than the latest published update cannot replace it after a flag rollback',async t=>{
  const config=resolveFeatureConfig({},'local'),states=new Map(config.states);
  const f=await coachingFixture(undefined,{...config,states});t.after(()=>f.close());
  await f.request('member',path+'/plans','POST',{version:0,goals:[{text:'Keep the latest publication',links:[]}]});
  const payload={date:today,body:'Old private draft',planVersion:1,goalStatuses:[]};
  const saved=await(await f.request('member',path+'/drafts','POST',payload)).json();
  states.set('weekly-publishing','off');
  await f.request('member',path+'/updates','POST',{...payload,body:'Newer published copy'});
  states.set('weekly-publishing','on');
  assert.equal((await f.request('member',path+'/publish','POST',{draftId:saved.drafts[0].id})).status,409);
  const team=await(await f.request('peer','/api/team-updates?date='+today)).json();
  assert.equal(team.members.find((m:{id:string})=>m.id===f.ids.member).update.body,'Newer published copy');
  assert.deepEqual((await(await f.request('peer','/api/team-points')).json()).podium,[]);
});

test('publication uses database timestamp precision when a new draft follows a post within one millisecond',async t=>{
  const config=resolveFeatureConfig({},'local'),states=new Map(config.states);states.set('weekly-publishing','off');
  const f=await coachingFixture(undefined,{...config,states});t.after(()=>f.close());
  await f.request('member',path+'/plans','POST',{version:0,goals:[{text:'Keep precise save order',links:[]}]});
  const payload={date:today,body:'Published first',planVersion:1,goalStatuses:[]};
  await f.request('member',path+'/updates','POST',payload);
  states.set('weekly-publishing','on');
  const saved=await(await f.request('member',path+'/drafts','POST',{...payload,body:'Newer private draft'})).json();
  await f.admin.query("UPDATE daily_updates SET created_at='2026-11-30T00:00:00.000100Z'");
  await f.admin.query("UPDATE daily_update_drafts SET created_at='2026-11-30T00:00:00.000200Z'");
  assert.equal((await f.request('member',path+'/publish','POST',{draftId:saved.drafts[0].id})).status,201);
});
