import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

test('calendar collection excludes worker-published payroll events to preserve partial-day authority and avoid feedback', () => {
  const result = spawnSync(process.execPath, ['tools/availability/normalize.ts'], {encoding: 'utf8', input: JSON.stringify({
    source: 'google-calendar', complete: true, observedAt: '2026-12-16T00:00:00Z', coverageStart: '2026-12-01', coverageEnd: '2026-12-31',
    subjects: [{externalPersonId: 'calendar-sam', aliases: ['Sam Example']}],
    events: [
      {id: 'worker', status: 'confirmed', summary: 'Sam Example Out (2 hours, part-day)', description: 'Approved iPayroll leave. Managed by Lantern.\nLantern payroll key: ' + 'a'.repeat(64) + '\nPayroll observed: 2026-12-16T00:00:00Z', start_date: '2026-12-18', end_date: '2026-12-19'},
      {id: 'manual', description: '', status: 'confirmed', summary: 'Sam Example Out', start_date: '2026-12-20', end_date: '2026-12-21'},
    ],
  })});
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).records, [{sourceId: 'manual', externalPersonId: 'calendar-sam', kind: 'out-of-office', startDate: '2026-12-20', endDate: '2026-12-20'}]);
});

test('calendar collection preserves all-day dates, converts exclusive ends and keeps birthdays separate', () => {
  const result = spawnSync(process.execPath, ['tools/availability/normalize.ts'], { encoding: 'utf8', input: JSON.stringify({
    source: 'google-calendar', complete: true, observedAt: '2026-12-14T00:00:00.000Z', coverageStart: '2026-12-01', coverageEnd: '2027-01-31',
    subjects: [{ externalPersonId: 'calendar-sam', aliases: ['Sam', 'SJ'] }],
    events: [
      { id: 'leave-sam', description: '', summary: 'Sam Out', status: 'confirmed', event_type: 'default', transparency: 'transparent', start_date: '2026-12-11', end_date: '2026-12-15' },
      { id: 'birthday-sam-20261214', description: '', summary: 'Birthday - Sam', status: 'confirmed', event_type: 'default', start_date: '2026-12-14', end_date: '2026-12-15' },
      { id: 'course', description: '', summary: 'SJ out (First aid course)', status: 'confirmed', start_date: '2026-12-07', end_date: '2026-12-08' },
      { id: 'office-day', description: '', summary: 'DS In Office Day', status: 'confirmed', start_date: '2026-12-14', end_date: '2026-12-15' },
      { id: 'cancelled', description: '', summary: 'Sam Out', status: 'cancelled', start_date: '2026-12-20', end_date: '2026-12-21' },
    ],
  }) });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.complete, true);
  assert.deepEqual(output.records, [
    { sourceId: 'leave-sam', externalPersonId: 'calendar-sam', kind: 'out-of-office', startDate: '2026-12-11', endDate: '2026-12-14' },
    { sourceId: 'birthday-sam-20261214', externalPersonId: 'calendar-sam', kind: 'birthday', startDate: '2026-12-14', endDate: '2026-12-14' },
    { sourceId: 'course', externalPersonId: 'calendar-sam', kind: 'out-of-office', startDate: '2026-12-07', endDate: '2026-12-07' },
  ]);
  assert.ok(!result.stdout.includes('First aid'));
  assert.ok(!result.stdout.includes('Sam'), 'person names and original titles are not imported');
});

test('incomplete calendar pages and ambiguous Slack notices cannot produce a clearing snapshot', () => {
  for (const input of [
    { source: 'google-calendar', complete: true, next_page_token: 'more-pages', events: [] },
    { source: 'slack', complete: true, channelId: 'C02KWLU5DRT', observedAt: '2026-12-14T00:00:00.000Z', coverageStart: '2026-12-14', coverageEnd: '2026-12-14', subjects: [{ externalPersonId: 'U_SYNTHETIC' }], messages: [{ ts: '1797192000.000000', user: 'U_SYNTHETIC', text: 'I will be offline for a short while today.' }] },
  ]) {
    const result = spawnSync(process.execPath, ['tools/availability/normalize.ts'], { encoding: 'utf8', input: JSON.stringify(input) });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
  }
});

test('Slack collection anchors today to the message date and extracts only explicit availability', () => {
  const result = spawnSync(process.execPath, ['tools/availability/normalize.ts'], { encoding: 'utf8', input: JSON.stringify({
    source: 'slack', complete: true, observedAt: '2026-12-14T00:00:00.000Z', coverageStart: '2026-12-14', coverageEnd: '2026-12-14',
    channelId: 'C02KWLU5DRT', subjects: [{ externalPersonId: 'U_SYNTHETIC' }], messages: [
      { ts: '1797192000.000000', user: 'U_SYNTHETIC', text: 'I’m working from home today. I’ll be offline from 10:30 am to 1 pm. I’ll make up the time afterwards.' },
      { ts: '1797105600.000000', user: 'U_SYNTHETIC', text: 'Offline for a short while today.' },
    ],
  }) });
  assert.equal(result.status, 0, result.stderr);
  const records = JSON.parse(result.stdout).records;
  assert.equal(records.length, 2);
  assert.deepEqual(records.map((record: {kind: string}) => record.kind), ['remote', 'offline']);
  assert.equal(records[0].startDate, '2026-12-14');
  assert.equal(records[1].startTime, '10:30');
  assert.equal(records[1].endTime, '13:00');
  assert.ok(!result.stdout.includes('make up'));
});

test('payroll collection retains partial quantities, excludes unapproved requests and holidays, and withholds unknown schedules', () => {
  const input = {
    source:'ipayroll',complete:true,observedAt:'2026-12-15T00:00:00.000Z',coverageStart:'2026-12-01',coverageEnd:'2026-12-31',
    entries:[
      {id:'processed-full',employeeId:'staff-1',status:'processed',startDate:'2026-12-11',endDate:'2026-12-11',amount:8,unit:'hours',workingHours:8,workingDays:1,reason:'Private explanation'},
      {id:'processed-half',employeeId:'staff-2',status:'processed',startDate:'2026-12-14',endDate:'2026-12-14',amount:0.5,unit:'days',workingHours:8,workingDays:1},
      {id:'approved',employeeId:'staff-1',status:'approved',startDate:'2026-12-16',endDate:'2026-12-16',amount:2,unit:'hours',workingHours:6,workingDays:1},
      {id:'pending',employeeId:'staff-1',status:'pending',startDate:'2026-12-17',endDate:'2026-12-17',amount:8,unit:'hours'},
      {id:'holiday',employeeId:'staff-1',status:'processed',publicHoliday:true,startDate:'2026-12-25',endDate:'2026-12-25',amount:1,unit:'days'},
    ],
  };
  const run=(value:unknown)=>spawnSync(process.execPath,['tools/availability/normalize.ts'],{encoding:'utf8',input:JSON.stringify(value)});
  const result=run(input);assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).records,[
    {sourceId:'processed-full',externalPersonId:'staff-1',kind:'leave',startDate:'2026-12-11',endDate:'2026-12-11'},
    {sourceId:'processed-half',externalPersonId:'staff-2',kind:'leave',startDate:'2026-12-14',endDate:'2026-12-14',partialDuration:{amount:0.5,unit:'days'}},
    {sourceId:'approved',externalPersonId:'staff-1',kind:'leave',startDate:'2026-12-16',endDate:'2026-12-16',partialDuration:{amount:2,unit:'hours'}},
  ]);
  assert.ok(!result.stdout.includes('Private explanation'));
  for (const change of [{workingHours:null},{amount:10},{status:'unknown'}]) {
    const rejected=run({...input,entries:[{...input.entries[0],...change}]});
    assert.equal(rejected.status,1);assert.equal(rejected.stdout,'');
  }
});

test('payroll normalizes dated work schedules independently of leave, retaining zero and short days',()=>{
 const input={source:'ipayroll',complete:true,observedAt:'2026-12-16T00:00:00.000Z',coverageStart:'2026-12-14',coverageEnd:'2026-12-16',entries:[],schedules:[{externalPersonId:'private-staff',startDate:'2026-12-14',endDate:'2026-12-16',days:[{workingHours:5,workingDays:1},{workingHours:5,workingDays:1},{workingHours:0,workingDays:0}]}]};
 const run=(value:unknown)=>spawnSync(process.execPath,['tools/availability/normalize.ts'],{encoding:'utf8',input:JSON.stringify(value)});
 const result=run(input);assert.equal(result.status,0,result.stderr);
 assert.deepEqual(JSON.parse(result.stdout).records,[{sourceId:'work-schedule:private-staff',externalPersonId:'private-staff',kind:'work-schedule',startDate:'2026-12-14',endDate:'2026-12-16',days:input.schedules[0]!.days}]);
 for(const days of [input.schedules[0]!.days.slice(0,2),[{workingHours:null,workingDays:0}],[{workingHours:0,workingDays:1}]]){
  const failed=run({...input,schedules:[{...input.schedules[0],days}]});assert.equal(failed.status,1);assert.equal(failed.stdout,'');
 }
});
