import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';

test('scheduled payroll verifies dated schedules separately from leave and never skips a leave-only refresh',()=>{
 const result=spawnSync(process.execPath,['--input-type=module','-e',`
import assert from 'node:assert/strict';
import {current,verify} from './tools/availability/scheduled_payroll.ts';
const observed='2026-12-16T00:00:00.000Z',people={staff:'member'};
const source={source:'ipayroll',observedAt:observed,stale:false};
const work={memberId:'member',source:'ipayroll',observedAt:observed,stale:false,status:'non-working',scheduledHours:0};
const view={sources:[source],workdays:[work],notices:[]};
assert.ok(current(view,people,'2026-12-16'));
for(const change of [{workdays:[]},{workdays:[{...work,status:'unknown'}]},{workdays:[{...work,stale:true}]},{workdays:[{...work,observedAt:'old'}]}]) assert.ok(!current({...view,...change},people,'2026-12-16'));
assert.ok(!current(view,people,'2026-12-17'));
const schedule={kind:'work-schedule',externalPersonId:'staff',startDate:'2026-12-16',endDate:'2026-12-17',days:[{workingHours:0,workingDays:0},{workingHours:5,workingDays:1}]};
const leave={kind:'leave',externalPersonId:'staff',startDate:'2026-12-17',endDate:'2026-12-17',partialDuration:{amount:2,unit:'hours'}};
const snapshot={source:'ipayroll',complete:true,observedAt:observed,records:[schedule,leave]};
const tomorrow={...view,workdays:[{...work,status:'working',scheduledHours:5}],notices:[{memberId:'member',evidence:[{source:'ipayroll',startDate:'2026-12-17',endDate:'2026-12-17',partialDuration:leave.partialDuration}]}]};
const views={'2026-12-16':view,'2026-12-17':tomorrow},calls=[];
const read=async day=>{calls.push(day);return views[day];};
assert.deepEqual(await verify(snapshot,people,read,'2026-12-16'),{schedules:1,verifiedDates:2});assert.equal(calls.length,2);
for(const change of [{status:'working'},{scheduledHours:5},{source:'manual'},{stale:true},{observedAt:'old'}]){views['2026-12-16']={...view,workdays:[{...work,...change}]};await assert.rejects(verify(snapshot,people,read,'2026-12-16'));}
views['2026-12-16']=view;views['2026-12-17']={...tomorrow,notices:[]};await assert.rejects(verify(snapshot,people,read,'2026-12-16'));
await assert.rejects(verify({...snapshot,records:[leave]},people,read,'2026-12-16'));
console.log('verified');
`],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 assert.equal(result.stdout.trim(),'verified');
});
