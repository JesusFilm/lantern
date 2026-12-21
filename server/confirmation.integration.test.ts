import { fixtureEnd, fixtureYear } from "./fixture-dates.js";
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {test} from 'node:test';
import {privilegeFixture} from './privilege-test-support.js';
import {migrate} from './schema.js';
import {createApp} from './app.js';
import type { ApplicationLogging } from './logging.js';
import {hash} from './access.js';
import {resolveFeatureConfig} from './features.js';
import type {PositionFocus,MemberFocusList,MemberFocusDetail} from '../shared/focus.js';
import type {CoachRecord} from '../shared/coach.js';

const draft = {title:'Agreed annual focus',start:'2026-01-01',end:fixtureEnd,sections:[
  {kind:'normal',objective:'Support onboarding',goals:['Publish a guide by June']},
]};
async function fixture(feature = 'on', progressLog?: (event: unknown) => void, logging?: ApplicationLogging) {
  const f = await privilegeFixture();
  const server = createServer();
  try {
    await migrate(f.migration,f.roles);
    const lead=randomUUID(), member=randomUUID(), peer=randomUUID(), outsider=randomUUID();
    const team=randomUUID(), otherTeam=randomUUID();
    for(const id of [team,otherTeam]) await f.admin.query("INSERT INTO departments(id,name) VALUES($1,$2)", [id, id === team ? "Team" : "Other team"]);
    for(const [id,name,role,department] of [[lead,'Lead','career-lead',team],[member,'Member','member',team],[peer,'Peer','member',team],[outsider,'Other lead','career-lead',otherTeam]]) {
      await f.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1::uuid,$1::text,$2,$3)",[id,`${id}@example.test`,name]);
      await f.admin.query('INSERT INTO approved_emails VALUES($1)',[`${id}@example.test`]);
      await f.admin.query('INSERT INTO memberships VALUES($1,$2,$3,NULL)',[id,department,role]);
      await f.admin.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 day')",[hash(id!),id]);
    }
    await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
    const address=server.address(); assert.ok(address && typeof address!=='string');
    const origin=`http://127.0.0.1:${address.port}`;
    server.on('request',createApp(f.runtime,{origin,logging,progressLog,features:resolveFeatureConfig({LANTERN_FEATURES:`focus-progress=${feature}`,LANTERN_PREVIEW_EMAILS:feature==='preview'?`${member}@example.test`:undefined},'production')}));
    const request=(actor:string,path:string,method='GET',body?:unknown)=>fetch(origin+path,{method,headers:{Cookie:`lantern-session=${actor}`,Origin:origin,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    const create=async(actor=member,content=draft)=>{
      const response=await request(actor,'/api/focuses','POST',content); assert.equal(response.status,201);
      return await response.json() as PositionFocus;
    };
    const requestReview=async(focus:PositionFocus,owner=member)=>{
      const response=await request(owner,`/api/coach/focuses/${focus.id}/request`,'POST',{version:focus.version});
      assert.equal(response.status,200);
      return (await response.json() as {focus:PositionFocus}).focus;
    };
    const confirm=(id:string,version:number,actor:string=lead,owner:string=member)=>request(actor,`/api/department/members/${owner}/focuses/${id}/confirm`,'POST',{version});
    return {...f,server,origin,request,create,requestReview,confirm,lead,member,peer,outsider,team,otherTeam,async close(){server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await f.close();}};
  } catch(error) {server.closeAllConnections();server.close();await f.close();throw error;}
}

test('hidden focus progress denies all progress routes while the confirmed focus remains readable',async()=>{
  const f=await fixture('off');
  try {
    const focus=await f.requestReview(await f.create());assert.equal((await f.confirm(focus.id,focus.version)).status,200);
    assert.equal((await f.request(f.member,`/api/focuses/${focus.id}`)).status,200);
    assert.equal((await f.request(f.member,`/api/focuses/${focus.id}/progress`)).status,404);
    assert.equal((await f.request(f.lead,`/api/department/members/${f.member}/focuses/${focus.id}/progress`)).status,404);
    assert.equal((await f.request(f.member,`/api/focuses/${focus.id}/progress-entry`,'PUT',{section:0,goal:null,status:'achieved',body:'hello',revision:null,noteRevision:null})).status,404);
    assert.equal((await f.request(f.member,'/api/progress-diagnostics','POST',{operationId:randomUUID(),phase:'response-received'})).status,404);
  } finally {await f.close();}
});

test('progress preview is limited to the server-resolved allowed account',async()=>{
  const f=await fixture('preview');
  try {
    const focus=await f.requestReview(await f.create());assert.equal((await f.confirm(focus.id,focus.version)).status,200);
    assert.equal((await f.request(f.member,`/api/focuses/${focus.id}/progress`)).status,200);
    assert.equal((await f.request(f.lead,`/api/department/members/${f.member}/focuses/${focus.id}/progress`)).status,404);
    assert.equal((await f.request(f.peer,`/api/focuses/${focus.id}/progress`)).status,404);
  } finally {await f.close();}
});

test('lead confirms an agreed focus; both views persist the baseline and owner updates are locked',async()=>{
  const f=await fixture();
  try {
    const focus=await f.requestReview(await f.create());
    assert.equal(focus.status,'draft');
    assert.equal(focus.confirmedAt,null);
    assert.equal(focus.confirmedBy,null);
    const response=await f.confirm(focus.id,focus.version);
    assert.equal(response.status,200);
    const confirmed=await response.json() as PositionFocus;
    assert.equal(confirmed.status,'confirmed');
    assert.equal(confirmed.version,2);
    assert.deepEqual(confirmed.confirmedBy,{id:f.lead,name:'Lead'});
    assert.ok(Number.isFinite(Date.parse(confirmed.confirmedAt!)));
    assert.deepEqual(confirmed.sections,draft.sections);
    assert.deepEqual(await (await f.request(f.member,`/api/focuses/${focus.id}`)).json(),confirmed);
    const leadView=await (await f.request(f.lead,`/api/department/members/${f.member}/focuses/${focus.id}`)).json() as {focus:PositionFocus};
    assert.deepEqual(leadView.focus,confirmed);
    const edit=await f.request(f.member,`/api/focuses/${focus.id}`,'PUT',{...draft,title:'Changed after agreement',version:confirmed.version});
    assert.equal(edit.status,409);
    assert.match((await edit.json() as {error:string}).error,/confirmed.*read.only/i);
    assert.deepEqual(await (await f.request(f.member,`/api/focuses/${focus.id}`)).json(),confirmed);
  } finally {await f.close();}
});

test('partial drafts stay editable and confirmation validates the saved focus and exact request',async()=>{
  const f=await fixture();
  try {
    for(const sections of [[],[{kind:'normal',objective:'Partial objective',goals:[]}],[{kind:'leadership',objective:'Optional objective',goals:['A goal']} ]]) {
      const focus=await f.create(f.member,{...draft,sections});
      assert.equal((await f.confirm(focus.id,focus.version)).status,409);
      assert.deepEqual(await (await f.request(f.member,`/api/focuses/${focus.id}`)).json(),focus);
      assert.equal((await f.request(f.member,`/api/focuses/${focus.id}`,'PUT',{...draft,version:focus.version})).status,200);
    }
    const focus=await f.requestReview(await f.create());
    for(const body of [null,{},[],{version:0},{version:'1'},{version:1.5},{version:1,role:'career-lead'},{version:1,confirmedBy:f.outsider},{version:1,status:'confirmed'}]) {
      const response=await f.request(f.lead,`/api/department/members/${f.member}/focuses/${focus.id}/confirm`,'POST',body);
      assert.equal(response.status,400,JSON.stringify(body));
    }
    assert.deepEqual(await (await f.request(f.member,`/api/focuses/${focus.id}`)).json(),focus);
  } finally {await f.close();}
});

test('duplicate confirmation preserves original metadata and concurrent save/confirm has one winner',async()=>{
  const f=await fixture();
  try {
    const focus=await f.requestReview(await f.create());
    const confirmed=await (await f.confirm(focus.id,1)).json() as PositionFocus;
    const duplicate=await f.confirm(focus.id,confirmed.version);
    assert.equal(duplicate.status,200);
    assert.deepEqual(await duplicate.json(),confirmed);
    assert.equal((await f.confirm(focus.id,1)).status,409);
    for(let run=0;run<4;run++) {
      const racing=await f.requestReview(await f.create());
      const [save,confirm]=await Promise.all([
        f.request(f.member,`/api/focuses/${racing.id}`,'PUT',{...draft,title:'Newer draft',version:1}),
        f.confirm(racing.id,1),
      ]);
      assert.deepEqual([save.status,confirm.status].sort(),[200,409]);
      const current=await (await f.request(f.member,`/api/focuses/${racing.id}`)).json() as PositionFocus;
      assert.equal(current.version,2);
      assert.equal(current.title,save.status===200?'Newer draft':draft.title);
      assert.equal(current.status,confirm.status===200?'confirmed':'draft');
      if(save.status===200) {
        assert.equal((await f.confirm(racing.id,2)).status,409);
        await f.requestReview(current);
        assert.equal((await f.confirm(racing.id,2)).status,200);
      }
      const baseline=await (await f.request(f.member,`/api/focuses/${racing.id}`)).json() as PositionFocus;
      for(const patch of [{title:'Changed'}, {start:'2026-02-01'}, {end: `${fixtureYear}-11-01`}, {sections:[]}, {sections:[{kind:'normal',objective:'Changed objective',goals:['Changed goal']}]}]) {
        const rejected=await f.request(f.member,`/api/focuses/${racing.id}`,'PUT',{...draft,...patch,version:baseline.version});
        assert.equal(rejected.status,409);
      }
      assert.deepEqual(await (await f.request(f.member,`/api/focuses/${racing.id}`)).json(),baseline);
    }
  } finally {await f.close();}
});

test('confirmation requires the active lead and same-team current member; denial and storage failure preserve drafts',async()=>{
  const f=await fixture();
  try {
    const focus=await f.requestReview(await f.create());
    for(const [actor,status] of [['',401],[f.member,403],[f.peer,403],[f.outsider,404]] as const)
      assert.equal((await f.confirm(focus.id,1,actor)).status,status);
    for(const owner of [f.peer,'unknown']) assert.equal((await f.confirm(focus.id,1,f.lead,owner)).status,404);
    assert.equal((await f.confirm('unknown',1)).status,404);
    await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[f.member]);
    assert.equal((await f.confirm(focus.id,1)).status,404);
    await f.admin.query('UPDATE memberships SET deleted_at=NULL WHERE user_id=$1',[f.member]);
    await f.admin.query("UPDATE memberships SET role='member' WHERE user_id=$1",[f.lead]);
    assert.equal((await f.confirm(focus.id,1)).status,403);
    await f.admin.query("UPDATE memberships SET role='career-lead' WHERE user_id=$1",[f.lead]);
    await f.admin.query('DELETE FROM approved_emails WHERE email=$1',[`${f.lead}@example.test`]);
    assert.equal((await f.confirm(focus.id,1)).status,401);
    await f.admin.query('INSERT INTO approved_emails VALUES($1)',[`${f.lead}@example.test`]);
    // Force the write (after validation and row locking) to fail, not just the read.
    await f.migration.query(`ALTER TABLE position_focuses ADD CONSTRAINT synthetic_write_failure CHECK (status <> 'confirmed')`);
    const failed=await f.confirm(focus.id,1);
    assert.equal(failed.status,503);
    assert.deepEqual(await failed.json(),{error:'The service is temporarily unavailable. Please try again.'});
    await f.migration.query('ALTER TABLE position_focuses DROP CONSTRAINT synthetic_write_failure');
    assert.deepEqual(await (await f.request(f.member,`/api/focuses/${focus.id}`)).json(),focus);
    assert.equal((await f.confirm(focus.id,1)).status,200);
    const own=await f.requestReview(await f.create(f.lead),f.lead);
    assert.equal((await f.confirm(own.id,1,f.lead,f.lead)).status,200);
    const locked=await (await f.request(f.lead,`/api/focuses/${own.id}`)).json() as PositionFocus;
    assert.equal((await f.request(f.lead,`/api/focuses/${own.id}`,'PUT',{...draft,version:locked.version})).status,409);
  } finally {await f.close();}
});

test('migration upgrades existing drafts without data loss and confirmed state survives a fresh app instance',async()=>{
  const f=await fixture();
  try {
    const existing=await f.create();
    // Reconstruct the deployed schema-3 shape around real synthetic document data.
    await f.migration.query('ALTER TABLE position_focuses DROP COLUMN status, DROP COLUMN confirmed_at, DROP COLUMN confirmed_by');
    await f.migration.query('DELETE FROM schema_migrations WHERE version=4');
    const healthServer=createServer(createApp(f.runtime,{origin:f.origin},{revision:'test'}));
    await new Promise<void>(r=>healthServer.listen(0,'127.0.0.1',r));
    const address=healthServer.address();assert.ok(address && typeof address!=='string');
    const health=`http://127.0.0.1:${address.port}/health`;
    try {
      assert.equal((await fetch(health)).status,503);
      await migrate(f.migration,f.roles);
      const ready=await fetch(health);assert.equal(ready.status,200);assert.equal(ready.headers.get('x-lantern-schema'),'36');
    } finally {healthServer.closeAllConnections();await new Promise<void>(r=>healthServer.close(()=>r()));}
    assert.deepEqual(await (await f.request(f.member,`/api/focuses/${existing.id}`)).json(),existing);
    await f.requestReview(existing);
    const confirmed=await (await f.confirm(existing.id,1)).json();
    await migrate(f.migration,f.roles);
    f.server.removeAllListeners('request');
    f.server.on('request',createApp(f.runtime,{origin:f.origin,features:resolveFeatureConfig({},'local')}));
    assert.deepEqual(await (await f.request(f.member,`/api/focuses/${existing.id}`)).json(),confirmed);
    assert.equal((await f.request(f.member,`/api/focuses/${existing.id}`,'PUT',{...draft,version:2})).status,409);
  } finally {await f.close();}
});

test('a member records progress for a confirmed goal and can read it after reload', async () => {
  const f=await fixture();
  try {
    const focus=await f.requestReview(await f.create());
    assert.equal((await f.confirm(focus.id,focus.version)).status,200);
    const path=`/api/focuses/${focus.id}/progress`;
    const entryPath=`/api/focuses/${focus.id}/progress-entry`;
    assert.equal((await f.request(f.member,entryPath,'PUT',{section:0,goal:0,status:null,body:'Published the guide.',revision:null,noteRevision:null})).status,200);
    const response=await f.request(f.member,path);
    assert.equal(response.status,200);
    const data=await response.json() as {notes:{section:number;goal:number|null;body:string}[]};
    assert.deepEqual(data.notes.map(({section,goal,body})=>({section,goal,body})),[{section:0,goal:0,body:'Published the guide.'}]);
  } finally {await f.close();}
});

test('progress statuses and notes stay scoped to the confirmed focus and its participants', async () => {
  const f=await fixture();
  try {
    const focus=await f.requestReview(await f.create()), path=`/api/focuses/${focus.id}/progress`;
    const leadPath=`/api/department/members/${f.member}/focuses/${focus.id}/progress`;
    const entryPath=`/api/focuses/${focus.id}/progress-entry`;
    // Progress is unavailable on drafts: the owner's read reaches the draft check and answers
    // 409 before any progress data is touched, and the entry point refuses to write.
    // (Non-owner draft reads answer 404: the ownership predicate fails before the draft check.)
    assert.equal((await f.request(f.member,path)).status,409);
    assert.equal((await f.request(f.member,entryPath,'PUT',{section:0,goal:null,status:'achieved',body:'',revision:null,noteRevision:null})).status,409);
    assert.equal((await f.confirm(focus.id,focus.version)).status,200);
    assert.deepEqual(await (await f.request(f.member,path)).json(),{statuses:[],notes:[]});
    assert.equal((await f.request(f.member,entryPath,'PUT',{section:0,goal:null,status:'achieved',body:'',revision:null,noteRevision:null})).status,200);
    const goalStatus=await (await f.request(f.member,entryPath,'PUT',{section:0,goal:0,status:'in-progress',body:'',revision:null,noteRevision:null})).json() as {status:{revision:string}};
    const goalRevision=goalStatus.status.revision;
    const objStatus=await (await f.request(f.member,path)).json() as {statuses:{section:number;goal:number|null;status:string|null;revision?:string}[]};
    const obj=objStatus.statuses.find(s=>s.section===0&&s.goal===null)!;
    assert.equal((await f.request(f.member,entryPath,'PUT',{section:0,goal:null,status:obj.status,body:'Objective finding',revision:obj.revision??null,noteRevision:null})).status,200);
    assert.equal((await f.request(f.member,entryPath,'PUT',{section:0,goal:0,status:'in-progress',body:'Goal finding',revision:goalRevision,noteRevision:null})).status,200);
    const own=await (await f.request(f.member,path)).json() as {statuses:{section:number;goal:number|null;status:string}[];notes:{body:string}[]};
    assert.deepEqual(own.statuses.map(({section,goal,status})=>({section,goal,status})),[{section:0,goal:null,status:'achieved'},{section:0,goal:0,status:'in-progress'}]);
    assert.deepEqual(own.notes.map(n=>n.body),['Objective finding','Goal finding']);
    assert.deepEqual(await (await f.request(f.lead,leadPath)).json(),own);
    for(const actor of [f.peer,f.outsider]) assert.notEqual((await f.request(actor,leadPath)).status,200);
    assert.notEqual((await f.request(f.peer,path)).status,200);
    for(const payload of [{section:2,goal:null,status:'achieved',body:'',revision:null,noteRevision:null},{section:0,goal:1,status:'achieved',body:'',revision:null,noteRevision:null},{section:0,goal:0,status:'invalid',body:'',revision:null,noteRevision:null},{section:0,goal:0,status:'achieved',body:'',revision:null,noteRevision:null,userId:f.peer}]) assert.equal((await f.request(f.member,entryPath,'PUT',payload)).status,400);
    for(const payload of [{section:2,goal:null,body:'bad',status:null,revision:null,noteRevision:null},{section:0,goal:0,body:'x'.repeat(4001),status:null,revision:null,noteRevision:null}]) assert.equal((await f.request(f.member,entryPath,'PUT',payload)).status,400);
    for(const actor of [f.lead,f.outsider]) for(const payload of [{section:0,goal:null,status:'in-progress',body:'Lead finding',revision:obj.revision??null,noteRevision:null},{section:0,goal:0,status:'in-progress',body:'Lead finding',revision:goalRevision,noteRevision:null}]) assert.equal((await f.request(actor,entryPath,'PUT',payload)).status,404);
    for(const payload of [{section:0,goal:0,status:null,body:'x',revision:null,noteRevision:null,userId:f.peer}]) assert.equal((await f.request(f.member,entryPath,'PUT',payload)).status,400);
    assert.deepEqual(await (await f.request(f.member,path)).json(),own);
    const beforeFail=await (await f.request(f.member,path)).json() as {statuses:{section:number;goal:number|null;status:string|null;revision?:string}[];notes:{section:number;goal:number|null;revision:string}[]};
    const failStatus=beforeFail.statuses.find(s=>s.section===0&&s.goal===0)!;
    const failNote=beforeFail.notes.find(n=>n.section===0&&n.goal===0);
    await f.migration.query("ALTER TABLE focus_progress_notes ADD CONSTRAINT synthetic_failure CHECK (body <> 'fail storage')");
    assert.equal((await f.request(f.member,entryPath,'PUT',{section:0,goal:0,status:failStatus.status,body:'fail storage',revision:failStatus.revision??null,noteRevision:failNote?.revision??null})).status,503);
    await f.migration.query('ALTER TABLE focus_progress_notes DROP CONSTRAINT synthetic_failure');
    assert.deepEqual(await (await f.request(f.member,path)).json(),own);
    await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[f.member]);
    assert.notEqual((await f.request(f.member,path)).status,200);
    assert.notEqual((await f.request(f.lead,leadPath)).status,200);
    await f.admin.query('UPDATE memberships SET deleted_at=NULL WHERE user_id=$1',[f.member]);
    assert.deepEqual(await (await f.request(f.member,path)).json(),own);
  } finally {await f.close();}
});

test('stale progress status changes do not overwrite a newer update', async () => {
 const f=await fixture();
 try {
  const focus=await f.requestReview(await f.create());assert.equal((await f.confirm(focus.id,focus.version)).status,200);
  const path=`/api/focuses/${focus.id}/progress-entry`;
  const base={section:0,goal:0,status:'achieved',body:'Stale status note',revision:null,noteRevision:null};
  const first=await f.request(f.member,path,'PUT',base);assert.equal(first.status,200);
  const saved=await first.json() as {status:{revision:string};note:{revision:string}};assert.ok(saved.status.revision);assert.ok(saved.note.revision);
  assert.equal((await f.request(f.member,path,'PUT',{...base,status:'needs-attention'})).status,409);
  const second=await f.request(f.member,path,'PUT',{...base,status:'in-progress',revision:saved.status.revision,noteRevision:saved.note.revision});assert.equal(second.status,200);
  assert.equal((await f.request(f.member,path,'PUT',{...base,status:null,revision:saved.status.revision,noteRevision:saved.note.revision})).status,409);
  const newer=await second.json() as {status:{revision:string};note:{revision:string}};
  assert.equal((await f.request(f.member,path,'PUT',{...base,status:null,revision:newer.status.revision,noteRevision:newer.note.revision})).status,200);
  assert.equal((await f.request(f.member,path,'PUT',{...base,status:'achieved'})).status,409);
 } finally {await f.close();}
});

test('one progress edit saves status and current note together, detects stale edits, and clears both', async () => {
 const f=await fixture();
 try {
  const focus=await f.requestReview(await f.create());assert.equal((await f.confirm(focus.id,focus.version)).status,200);
  const path=`/api/focuses/${focus.id}/progress-entry`;
  const initial={section:0,goal:0,status:'in-progress',body:'Draft is ready',revision:null,noteRevision:null};
  const saved=await f.request(f.member,path,'PUT',initial);assert.equal(saved.status,200);
  const entry=await saved.json() as {status:{revision:string};note:{revision:string}};
  assert.ok(entry.status.revision);assert.ok(entry.note.revision);
  assert.equal((await f.request(f.member,path,'PUT',initial)).status,409);
  const edit={...initial,status:'achieved',body:'Published',revision:entry.status.revision,noteRevision:entry.note.revision};
  const updated=await f.request(f.member,path,'PUT',edit);assert.equal(updated.status,200);
  const current=await updated.json() as {status:{revision:string};note:{revision:string}};
  const record=await (await f.request(f.member,`/api/focuses/${focus.id}/progress`)).json() as {notes:{body:string}[]};
  assert.deepEqual(record.notes.map(n=>n.body),['Published']);
  await f.migration.query("ALTER TABLE focus_progress_notes ADD CONSTRAINT combined_failure CHECK (body <> 'force failure')");
  assert.equal((await f.request(f.member,path,'PUT',{...edit,status:'needs-attention',body:'force failure',revision:current.status.revision,noteRevision:current.note.revision})).status,503);
  const afterFailure=await (await f.request(f.member,`/api/focuses/${focus.id}/progress`)).json() as {statuses:{status:string}[];notes:{body:string}[]};
  assert.equal(afterFailure.statuses[0]!.status,'achieved');assert.equal(afterFailure.notes[0]!.body,'Published');
  await f.migration.query('ALTER TABLE focus_progress_notes DROP CONSTRAINT combined_failure');
  const cleared=await f.request(f.member,path,'PUT',{...edit,status:null,body:'',revision:current.status.revision,noteRevision:current.note.revision});assert.equal(cleared.status,200);
  const afterClear=await (await f.request(f.member,`/api/focuses/${focus.id}/progress`)).json() as {statuses:{status:null}[];notes:{body:string}[]};
  assert.equal(afterClear.statuses[0]!.status,null);assert.equal(afterClear.notes[0]!.body,'');
  assert.notEqual((await f.request(f.peer,path,'PUT',initial)).status,200);
 } finally {await f.close();}
});

test('changing only the progress status preserves the current note and its date', async () => {
 const f=await fixture();
 try {
  const focus=await f.requestReview(await f.create());assert.equal((await f.confirm(focus.id,focus.version)).status,200);
  const path=`/api/focuses/${focus.id}/progress-entry`;
  const first=await (await f.request(f.member,path,'PUT',{section:0,goal:0,status:null,body:'A useful finding',revision:null,noteRevision:null})).json() as {status:{revision:string};note:{revision:string;createdAt:string}};
  const changed=await f.request(f.member,path,'PUT',{section:0,goal:0,status:'in-progress',body:'A useful finding',revision:first.status.revision,noteRevision:first.note.revision});assert.equal(changed.status,200);
  const result=await changed.json() as {note:{revision:string;createdAt:string}};assert.equal(result.note.revision,first.note.revision);assert.equal(result.note.createdAt,first.note.createdAt);
 } finally {await f.close();}
});

test('every confirmation route requires a review request even for the lead own focus', async () => {
  const f=await fixture();
  try {
    for (const owner of [f.member,f.lead]) {
      const focus=await f.create(owner);
      const paths=[`/api/department/members/${owner}/focuses/${focus.id}/confirm`,`/api/coach/focuses/${focus.id}/confirm`];
      for (const path of paths) {
        const response=await f.request(f.lead,path,'POST',{version:focus.version});
        assert.equal(response.status,409);
        assert.match((await response.json() as {error:string}).error,/send.*latest saved.*review/i);
      }
      assert.deepEqual(await (await f.request(owner,`/api/focuses/${focus.id}`)).json(),focus);
      const requested=await f.request(owner,`/api/coach/focuses/${focus.id}/request`,'POST',{version:focus.version});
      assert.equal(requested.status,200);
      const review=await requested.json() as {focus:PositionFocus;notes:unknown[]};
      assert.equal(review.focus.status,'draft');
      assert.deepEqual(review.notes,[]);
      assert.equal((await f.request(f.lead,paths[owner===f.member?0:1]!,'POST',{version:focus.version})).status,200);
    }
  } finally {await f.close();}
});

test('owner and lead reads identify the requested version and a later save needs a new request', async () => {
  const f=await fixture();
  try {
    const focus=await f.create();
    const ownerPath=`/api/focuses/${focus.id}`, reviewPath=`/api/coach/focuses/${focus.id}`;
    const leadPath=`/api/department/members/${f.member}/focuses`;
    async function checkReads(requestedVersion:number|null,version:number) {
      const own=await (await f.request(f.member,ownerPath)).json() as PositionFocus;
      const list=await (await f.request(f.member,'/api/focuses')).json() as PositionFocus[];
      const lead=await (await f.request(f.lead,`${leadPath}/${focus.id}`)).json() as MemberFocusDetail;
      const leadList=await (await f.request(f.lead,leadPath)).json() as MemberFocusList;
      for(const current of [own,list[0]!,lead.focus,leadList.focuses[0]!]) {
        assert.equal(current.latestRequestedVersion,requestedVersion);
        assert.equal(current.version,version);
      }
    }
    await checkReads(null,1);
    assert.equal((await f.request(f.member,reviewPath+'/request','POST',{version:1})).status,200);
    await checkReads(1,1);
    const saved=await f.request(f.member,ownerPath,'PUT',{...draft,title:'Changed after request',version:1});
    assert.equal(saved.status,200);
    assert.equal((await saved.json() as PositionFocus).latestRequestedVersion,1);
    await checkReads(1,2);
    for(const path of [`${leadPath}/${focus.id}/confirm`,reviewPath+'/confirm'])
      assert.equal((await f.request(f.lead,path,'POST',{version:2})).status,409);
    assert.equal((await f.request(f.member,reviewPath+'/request','POST',{version:1})).status,409);
    assert.equal((await f.request(f.peer,reviewPath+'/request','POST',{version:2})).status,404);
    assert.equal((await f.request(f.lead,reviewPath+'/request','POST',{version:2})).status,404);
    assert.equal((await f.request(f.member,reviewPath+'/request','POST',{version:2})).status,200);
    await checkReads(2,2);
    const requested=await (await f.request(f.member,reviewPath)).json() as CoachRecord;
    assert.equal(requested.requests[0]!.document.title,draft.title);
    assert.equal(requested.requests[1]!.document.title,'Changed after request');
    assert.equal((await f.confirm(focus.id,2)).status,200);
    await checkReads(2,3);
    assert.equal((await f.confirm(focus.id,3)).status,200);
  } finally {await f.close();}
});

test('confirmation still validates Contribution content in a previously requested saved draft', async () => {
  const f=await fixture();
  try {
    for(const sections of [[],[{kind:'normal',objective:'Partial contribution',goals:[]}],[{kind:'leadership',objective:'Optional objective',goals:['A goal']}]]) {
      const focus=await f.create();
      assert.equal((await f.request(f.member,`/api/coach/focuses/${focus.id}/request`,'POST',{version:1})).status,200);
      // Represent invalid persisted content from an older writer; observe rejection through HTTP.
      await f.admin.query('UPDATE position_focuses SET sections=$2 WHERE id=$1',[focus.id,JSON.stringify(sections)]);
      const before=await (await f.request(f.member,`/api/focuses/${focus.id}`)).json();
      const response=await f.confirm(focus.id,1);
      assert.equal(response.status,400);
      assert.deepEqual(await response.json(),{error:'Add a Contribution objective with at least one SMART goal before confirming.'});
      assert.deepEqual(await (await f.request(f.member,`/api/focuses/${focus.id}`)).json(),before);
    }
  } finally {await f.close();}
});

test('readiness reports the current schema and requires the review migration, guard and unique indexes', async () => {
  const f=await fixture();
  try {
    f.server.removeAllListeners('request');
    f.server.on('request',createApp(f.runtime,{origin:f.origin},{revision:'test'}));
    const ready=await fetch(f.origin+'/health');
    assert.equal(ready.status,200);
    assert.equal(ready.headers.get('x-lantern-schema'),'36');
    for (const index of ['review_note_retry_key', 'active_review_discussion_grant']) {
      await f.migration.query(`ALTER INDEX ${index} RENAME TO unavailable`);
      assert.equal((await fetch(f.origin+'/health')).status,503, index);
      await f.migration.query(`ALTER INDEX unavailable RENAME TO ${index}`);
      assert.equal((await fetch(f.origin+'/health')).status,200);
    }
    await f.migration.query('DELETE FROM schema_migrations WHERE version=12');
    assert.equal((await fetch(f.origin+'/health')).status,503);
    await migrate(f.migration,f.roles);
    assert.equal((await fetch(f.origin+'/health')).status,200);
    await f.migration.query('ALTER TABLE position_focuses DISABLE TRIGGER guard_focus_review');
    assert.equal((await fetch(f.origin+'/health')).status,503);
    await f.migration.query('ALTER TABLE position_focuses ENABLE TRIGGER guard_focus_review');
    assert.equal((await fetch(f.origin+'/health')).status,200);
  } finally {await f.close();}
});

test('a legacy confirmed focus without request history remains readable, locked and idempotently confirmed', async () => {
  const f=await fixture();
  try {
    // Seed a pre-rule baseline directly, as already-confirmed records need no backfill.
    const id=randomUUID();
    await f.admin.query(`INSERT INTO position_focuses(id,user_id,department_id,title,period_start,period_end,sections,status,version,confirmed_at,confirmed_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,'confirmed',2,now(),$8)`,[id,f.member,f.team,draft.title,draft.start,draft.end,JSON.stringify(draft.sections),f.lead]);
    const own=await (await f.request(f.member,`/api/focuses/${id}`)).json() as PositionFocus;
    assert.equal(own.status,'confirmed');
    assert.equal(own.latestRequestedVersion,null);
    const lead=await (await f.request(f.lead,`/api/department/members/${f.member}/focuses/${id}`)).json() as MemberFocusDetail;
    assert.deepEqual(lead.focus,own);
    const confirmation=await f.confirm(id,own.version);
    assert.equal(confirmation.status,200);
    assert.deepEqual(await confirmation.json(),own);
    const review=await f.request(f.lead,`/api/coach/focuses/${id}/confirm`,'POST',{version:own.version});
    assert.equal(review.status,200);
    assert.deepEqual((await review.json() as CoachRecord).focus,own);
    assert.equal((await f.request(f.member,`/api/focuses/${id}`,'PUT',{...draft,title:'Cannot change baseline',version:own.version})).status,409);
    assert.deepEqual(await (await f.request(f.member,`/api/focuses/${id}`)).json(),own);
  } finally {await f.close();}
});


test('progress diagnostics correlate server and client without recording note content',async()=>{
  const events:unknown[]=[];const f=await fixture('on',event=>events.push(event));
  try {
    const focus=await f.requestReview(await f.create());assert.equal((await f.confirm(focus.id,focus.version)).status,200);
    const id=randomUUID();
    const save=await fetch(`${f.origin}/api/focuses/${focus.id}/progress-entry`,{method:'PUT',headers:{Cookie:`lantern-session=${f.member}`,Origin:f.origin,'Content-Type':'application/json','X-Lantern-Progress-Operation':id},body:JSON.stringify({section:0,goal:null,status:'in-progress',body:'private diagnostic test note',revision:null,noteRevision:null})});
    assert.equal(save.status,200);
    assert.equal((await f.request(f.member,'/api/progress-diagnostics','POST',{operationId:id,phase:'response-received'})).status,204);
    const correlation=createHash('sha256').update(id).digest('hex');
    assert.deepEqual(events,[{event:'progress-save',operationId:correlation,phase:'committed'},{event:'progress-save',operationId:correlation,phase:'response-received'}]);
    const stale=await fetch(`${f.origin}/api/focuses/${focus.id}/progress-entry`,{method:'PUT',headers:{Cookie:`lantern-session=${f.member}`,Origin:f.origin,'Content-Type':'application/json','X-Lantern-Progress-Operation':id},body:JSON.stringify({section:0,goal:null,status:'in-progress',body:'private diagnostic test note',revision:null,noteRevision:null})});
    assert.equal(stale.status,409);
    assert.deepEqual(events[2],{event:'progress-save',operationId:correlation,phase:'rejected',httpStatus:409});
    assert.equal(JSON.stringify(events).includes('private diagnostic test note'),false);
    assert.equal((await f.request(f.member,'/api/progress-diagnostics','POST',{operationId:id,phase:'response-received',note:'private'})).status,400);
    assert.equal((await f.request(f.member,'/api/progress-diagnostics','POST',{operationId:'invalid',phase:'response-received'})).status,400);
    assert.equal((await f.request('', '/api/progress-diagnostics','POST',{operationId:id,phase:'response-received'})).status,401);
    assert.equal((await f.request(f.member,'/api/progress-diagnostics','POST',{operationId:id,phase:'response-received',httpStatus:408})).status,400);
    await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[f.member]);
    assert.equal((await f.request(f.member,'/api/progress-diagnostics','POST',{operationId:id,phase:'response-received'})).status,403);
    assert.equal(events.length,3);
  } finally {await f.close();}
});

test('a diagnostic logging failure cannot turn a committed progress save into a failed save',async()=>{
  const f=await fixture('on',()=>{throw new Error('log sink unavailable')});
  try {
    const focus=await f.requestReview(await f.create());assert.equal((await f.confirm(focus.id,focus.version)).status,200);
    const id=randomUUID();
    const save=await fetch(`${f.origin}/api/focuses/${focus.id}/progress-entry`,{method:'PUT',headers:{Cookie:`lantern-session=${f.member}`,Origin:f.origin,'Content-Type':'application/json','X-Lantern-Progress-Operation':id},body:JSON.stringify({section:0,goal:null,status:'in-progress',body:'Persist even without logs',revision:null,noteRevision:null})});
    assert.equal(save.status,200);
    const saved=await (await f.request(f.member,`/api/focuses/${focus.id}/progress`)).json() as {notes:{body:string}[]};
    assert.equal(saved.notes[0]!.body,'Persist even without logs');
  } finally {await f.close();}
});

test('diagnostic logs do not record client-supplied identifiers verbatim',async()=>{
  const events:unknown[]=[];const f=await fixture('on',event=>events.push(event));
  try {
    const focus=await f.requestReview(await f.create());assert.equal((await f.confirm(focus.id,focus.version)).status,200);
    const save=await fetch(`${f.origin}/api/focuses/${focus.id}/progress-entry`,{method:'PUT',headers:{Cookie:`lantern-session=${f.member}`,Origin:f.origin,'Content-Type':'application/json','X-Lantern-Progress-Operation':focus.id},body:JSON.stringify({section:0,goal:null,status:'in-progress',body:'private',revision:null,noteRevision:null})});
    assert.equal(save.status,200);
    assert.equal((await f.request(f.member,'/api/progress-diagnostics','POST',{operationId:focus.id,phase:'response-received'})).status,204);
    const values=events as Array<{operationId:string}>;
    assert.equal(values.length,2);
    assert.equal(values[0]?.operationId,values[1]?.operationId);
    assert.equal(JSON.stringify(events).includes(focus.id),false);
    assert.equal(JSON.stringify(events).includes('private'),false);
  } finally {await f.close();}
});

test('cancelling an uncertain progress write fences its revision without changing saved content',async()=>{
  const f=await fixture();
  try {
    const focus=await f.requestReview(await f.create());assert.equal((await f.confirm(focus.id,focus.version)).status,200);
    const write=`/api/focuses/${focus.id}/progress-entry`,fence=`/api/focuses/${focus.id}/progress-fence`;
    const target={section:0,goal:null,revision:null,noteRevision:null};
    assert.equal((await f.request(f.peer,fence,'POST',target)).status,404);
    assert.equal((await f.request(f.lead,fence,'POST',target)).status,404);
    assert.equal((await f.request(f.member,fence,'POST',{...target,body:'not accepted'})).status,400);
    const response=await f.request(f.member,fence,'POST',target);assert.equal(response.status,200);
    const fenced=await response.json() as {revision:string};assert.match(fenced.revision,/^[0-9a-f-]{36}$/);
    assert.equal((await f.request(f.member,write,'PUT',{...target,status:'in-progress',body:'Late write'})).status,409);
    assert.equal((await f.request(f.member,fence,'POST',target)).status,409);
    const read=await (await f.request(f.member,`/api/focuses/${focus.id}/progress`)).json() as {statuses:{status:string|null;revision:string}[];notes:unknown[]};
    assert.equal(read.statuses[0]!.status,null);assert.equal(read.statuses[0]!.revision,fenced.revision);assert.deepEqual(read.notes,[]);
  } finally {await f.close();}
});

test('cancelling an uncertain edit preserves the previously saved progress and note',async()=>{
  const f=await fixture();
  try {
    const focus=await f.requestReview(await f.create());assert.equal((await f.confirm(focus.id,focus.version)).status,200);
    const write=`/api/focuses/${focus.id}/progress-entry`,fence=`/api/focuses/${focus.id}/progress-fence`;
    const first=await f.request(f.member,write,'PUT',{section:0,goal:null,status:'achieved',body:'Existing saved note',revision:null,noteRevision:null});assert.equal(first.status,200);
    const entry=await first.json() as {status:{revision:string};note:{revision:string}};
    const prior={section:0,goal:null,revision:entry.status.revision,noteRevision:entry.note.revision};
    assert.equal((await f.request(f.member,fence,'POST',prior)).status,200);
    assert.equal((await f.request(f.member,write,'PUT',{...prior,status:'in-progress',body:'Cancelled edit'})).status,409);
    const saved=await (await f.request(f.member,`/api/focuses/${focus.id}/progress`)).json() as {statuses:{status:string|null}[];notes:{body:string}[]};
    assert.equal(saved.statuses[0]!.status,'achieved');assert.equal(saved.notes[0]!.body,'Existing saved note');
  } finally {await f.close();}
});

test('an uncertain progress save and its cancellation serialize without a partial result',async()=>{
  const f=await fixture();
  try {
    const focus=await f.requestReview(await f.create());assert.equal((await f.confirm(focus.id,focus.version)).status,200);
    const target={section:0,goal:null,revision:null,noteRevision:null};
    const [write,fence]=await Promise.all([
      f.request(f.member,`/api/focuses/${focus.id}/progress-entry`,'PUT',{...target,status:'in-progress',body:'Racing note'}),
      f.request(f.member,`/api/focuses/${focus.id}/progress-fence`,'POST',target),
    ]);
    assert.deepEqual([write.status,fence.status].sort(),[200,409]);
    const saved=await (await f.request(f.member,`/api/focuses/${focus.id}/progress`)).json() as {statuses:{status:string|null}[];notes:{body:string}[]};
    if(write.status===200){assert.equal(saved.statuses[0]!.status,'in-progress');assert.equal(saved.notes[0]!.body,'Racing note')}
    else {assert.equal(saved.statuses[0]!.status,null);assert.deepEqual(saved.notes,[])}
  } finally {await f.close();}
});

test('application logs only committed review milestones and correlates separate failures safely', async t => {
  const events: Parameters<ApplicationLogging['emit']>[] = [];
  const f = await fixture('on', undefined, {async emit(...args) { events.push(args); }});
  t.after(() => f.close());
  const focus = await f.requestReview(await f.create());
  await f.requestReview(focus);
  await f.migration.query('ALTER TABLE sessions RENAME TO offline_sessions');
  assert.equal((await f.request(f.member,'/api/session')).status,503);
  await f.migration.query('ALTER TABLE offline_sessions RENAME TO sessions');
  assert.equal(events.at(-1)?.[0],'server.exception');
  assert.equal(events.pop()?.[2]?.session_ref, events[0]?.[2]?.session_ref);
  assert.deepEqual(events.map(e => e[0]), ['focus.review_requested']);
  await f.migration.query("ALTER TABLE position_focuses ADD CONSTRAINT synthetic_failure CHECK (status <> 'confirmed')");
  for (let i = 0; i < 2; i++) {
    const response = await f.confirm(focus.id, 1);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('X-Lantern-Request-Ref'), events.at(-1)?.[2]?.request_ref);
  }
  await f.migration.query('ALTER TABLE position_focuses DROP CONSTRAINT synthetic_failure');
  const confirmed = await (await f.confirm(focus.id, 1)).json() as PositionFocus;
  assert.equal((await f.confirm(focus.id, confirmed.version)).status, 200);
  assert.equal((await f.confirm(focus.id, 1)).status, 409);
  assert.deepEqual(events.map(e => e[0]), ['focus.review_requested','server.exception','server.exception','focus.confirmed']);
  const refs = events.map(e => e[2]!);
  assert.ok(refs.every(r=>r.session_ref && r.request_ref));
  assert.equal(new Set(refs.map(r => r.request_ref)).size, 4);
  assert.equal(refs[1]!.session_ref, refs[3]!.session_ref);
  assert.equal(refs[1]!.error_kind, 'database');
  assert.notEqual(refs[0]!.session_ref, refs[3]!.session_ref);
  const second = await f.requestReview(await f.create());
  const coachConfirm = (version: number) => f.request(f.lead, '/api/coach/focuses/' + second.id + '/confirm', 'POST', {version});
  const result = await coachConfirm(second.version);
  assert.equal(result.status,200);
  assert.equal((await coachConfirm(((await result.json()) as CoachRecord).focus.version)).status,200);
  assert.deepEqual(events.slice(4).map(e=>e[0]),['focus.review_requested','focus.confirmed']);
  for (const secret of [f.member,f.lead,focus.id,focus.title,'synthetic_failure']) {
    assert.ok(!JSON.stringify(events).includes(secret));
  }
});

test('browser diagnostics accept authenticated same-origin bodyless reports within a finite budget', async t => {
  const events: string[] = [];
  const f = await fixture('on', undefined, {async emit(name) { events.push(name); }});
  t.after(() => f.close());
  const path = '/api/diagnostics/browser-error';
  assert.equal((await f.request('signed-out',path,'POST')).status,401);
  assert.deepEqual(await (await f.request('signed-out',path,'POST',{example:true})).json(),{error:'Send an empty report.'});
  assert.equal((await f.request(f.member,path,'POST',{message:'private'})).status,400);
  assert.equal((await fetch(f.origin + path,{method:'POST'})).status,403);
  for (let i=0; i<10; i++) assert.equal((await f.request(f.member,path,'POST')).status,204);
  assert.equal((await f.request(f.member,path,'POST')).status,429);
  assert.equal((await f.request(f.peer,path,'POST')).status,204);
  assert.deepEqual(events,Array(11).fill('browser.exception'));
});
