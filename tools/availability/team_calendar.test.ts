import type {Snapshot, CalendarCollection, CalendarEvent, Action, IdentityLookup} from './contracts.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {plan, CalendarSession, preparation, checkReader} from './team_calendar.ts';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export const KEY = 'cc82e9f8b40f288d958866bbcd8e36505fd48679ca11696fee75432e38f78273';
interface Fixture {snapshot: Snapshot; subjects: Record<string, string>; collection: CalendarCollection & {identityLookups: Record<string, IdentityLookup | undefined>}}
export function fixture(now = Date.now()): Fixture {
  const subjects = {'staff-1': 'Sam Example'};
  const snapshot: Snapshot = {source: 'ipayroll', complete: true, observedAt: new Date(now).toISOString(), coverageStart: '2026-12-09', coverageEnd: '2027-02-14', records: [
    {kind: 'work-schedule', externalPersonId: 'staff-1'},
    {kind: 'leave', externalPersonId: 'staff-1', sourceId: 'approved-1', startDate: '2026-12-18', endDate: '2026-12-20'},
  ]};
  const collection: Fixture['collection'] = {complete: true, coverageStart: snapshot.coverageStart, coverageEnd: snapshot.coverageEnd, events: [], identityLookups: {[KEY]: {complete: true, events: []}}};
  return {snapshot, subjects, collection};
}
export function applied(action: Action): CalendarEvent {
  const {title, description, start_date, end_date, transparency} = action.args;
  return {id: 'synthetic-event', status: 'confirmed', etag: 'version-1', summary: title, description, start_date, end_date, transparency};
}
test('approved leave creates once with exclusive end and no payroll details', () => {
  const {snapshot, subjects, collection} = fixture();
  snapshot.records[1]!.reason = 'PRIVATE_REASON';
  const actions = plan(snapshot, subjects, collection);
  assert.equal(actions.length, 1);
  assert.equal(actions[0]!.args.end_date, '2026-12-21');
  assert.equal(actions[0]!.args.notify, false);
  assert.equal(actions[0]!.args.add_google_meet, false);
  assert.equal(actions[0]!.args.transparency, 'transparent');
  assert.doesNotMatch(JSON.stringify(actions), /PRIVATE_REASON|staff-1/);
  collection.events = [applied(actions[0]!)];
  assert.deepEqual(plan(snapshot, subjects, collection), []);
});
test('corrections and bounded cancellations preserve manual events and uncovered history', () => {
  const {snapshot, subjects, collection} = fixture();
  const event = applied(plan(snapshot, subjects, collection)[0]!);
  collection.events = [event];
  snapshot.records[1]!.endDate = '2026-12-21';
  assert.equal(plan(snapshot, subjects, collection)[0]!.action, 'update');
  snapshot.records.pop();
  collection.events.push({id: 'manual', summary: 'Birthday'}, {...event, id: 'history', description: event.description!.replace(KEY, 'a'.repeat(64)), start_date: '2026-11-01', end_date: '2026-11-02'}, {...event, id: 'crossing', description: event.description!.replace(KEY, 'b'.repeat(64)), start_date: '2026-12-01'});
  assert.deepEqual(plan(snapshot, subjects, collection).map(action => action.args.event_id), ['synthetic-event']);
});
test('partial leave is labelled without invented times; invalid quantities fail', () => {
  const {snapshot, subjects, collection} = fixture();
  snapshot.records[1]!.partialDuration = {amount: 2, unit: 'hours'};
  assert.equal(plan(snapshot, subjects, collection)[0]!.args.title, 'Sam Example Out (2 hours, part-day)');
  for (const amount of [true, 0, -1, NaN, Infinity]) {
    Object.assign(snapshot.records[1]!.partialDuration!, {amount});
    assert.throws(() => plan(snapshot, subjects, collection));
  }
});
test('older moved identity updates original, complete all-date lookup is mandatory and cannot expand cancellations', () => {
  const {snapshot, subjects, collection} = fixture();
  const old = {...applied(plan(snapshot, subjects, collection)[0]!), start_date: '2026-11-01', end_date: '2026-11-02'};
  for (const lookup of [undefined, {}, {complete: false, events: []}, {complete: true, events: [], next_page_token: 'more'}]) {
    collection.identityLookups[KEY] = lookup;
    assert.throws(() => plan(snapshot, subjects, collection));
  }
  collection.identityLookups[KEY] = {complete: true, events: [old]};
  assert.equal(plan(snapshot, subjects, collection)[0]!.args.event_id, old.id);
  for (const events of [[old, {...old, id: 'duplicate'}], [{...old, recurring_event_id: 'series'}], [{...old, description: old.description!.replace(snapshot.observedAt, new Date(Date.now() + 3600000).toISOString())}]]) {
    collection.identityLookups[KEY]!.events = events;
    assert.throws(() => plan(snapshot, subjects, collection));
  }
  snapshot.records.pop(); collection.events = [old];
  assert.deepEqual(plan(snapshot, subjects, collection), []);
});
test('incomplete stale unmapped and ambiguous inputs withhold actions', () => {
  const mutations: ((fixture: Fixture) => void)[] = [f => {f.collection.complete = false;}, f => {f.collection.next_page_token = 'more';}, f => {f.snapshot.complete = false;}, f => {f.snapshot.observedAt = '2020-01-01T00:00:00Z';}, f => {f.snapshot.records.shift();}, f => {f.snapshot.records.push(f.snapshot.records[1]!);}, f => {f.subjects['staff-1'] = '';}, f => {f.snapshot.records[1]!.kind = 'unknown';}];
  for (const mutate of mutations) {
    const f = fixture(); mutate(f); assert.throws(() => plan(f.snapshot, f.subjects, f.collection));
  }
});
test('reapproval ignores cancelled identities and finds confirmed retries by marker', () => {
  const {snapshot, subjects, collection} = fixture();
  const original = applied(plan(snapshot, subjects, collection)[0]!);
  collection.events = [{...original, status: 'cancelled'}];
  assert.equal(plan(snapshot, subjects, collection)[0]!.action, 'create');
  collection.events.push({...original, id: 'connector-generated'});
  assert.deepEqual(plan(snapshot, subjects, collection), []);
});
test('unevaluable managed bounds fail planning and verification for wanted and withdrawn leave', async () => {
  for (const withdrawn of [false, true]) for (const change of [{start_date: null}, {end_date: null}, {end_date: '2026-12-18'}, {start_date: '20261218'}, {start: '2026-12-18T09:00:00+13:00'}, {end_time_unspecified: true}, {recurrence: ['RRULE:FREQ=DAILY']}, {locked: true}]) {
    const f = fixture(), event = applied(plan(f.snapshot, f.subjects, f.collection)[0]!);
    if (withdrawn) f.snapshot.records.pop();
    f.collection.events = [{...event, ...change}];
    let saved = false;
    const session = new CalendarSession(f.snapshot, f.subjects, {load: async () => [f.snapshot, f.subjects], save: async () => {saved = true;}});
    const authority = {sessionId: session.prepared.sessionId, checkedObservedAt: f.snapshot.observedAt};
    assert.throws(() => plan(f.snapshot, f.subjects, f.collection));
    await assert.rejects(session.request({command: 'verify', ...authority, collection: f.collection}));
    assert.equal(saved, false);
  }
});
test('held authority prevents stale observations, replay, cache/name replacement and out-of-order reuse', async () => {
  for (const invalidation of ['observation', 'session', 'content', 'name', 'action', 'reuse']) {
    const f = fixture(); const event = applied(plan(f.snapshot, f.subjects, f.collection)[0]!);
    f.snapshot.records.pop(); f.collection.events = [event];
    const loaded: [Snapshot, Record<string, string>] = structuredClone([f.snapshot, f.subjects]);
    const session = new CalendarSession(f.snapshot, f.subjects, {load: async () => loaded, save: async () => {}});
    const authority = {sessionId: session.prepared.sessionId, checkedObservedAt: f.snapshot.observedAt};
    const {actions} = await session.request({command: 'plan', ...authority, collection: f.collection});
    if (invalidation === 'observation') authority.checkedObservedAt = '2020-01-01T00:00:00Z';
    if (invalidation === 'session') authority.sessionId = 'old-session';
    if (invalidation === 'content') loaded[0].coverageEnd = '2027-02-15';
    if (invalidation === 'name') loaded[1]['staff-1'] = 'Changed';
    if (invalidation === 'action') actions[0]!.args.event_id = 'forged';
    if (invalidation === 'reuse') await session.request({command: 'authorize', ...authority, action: actions[0]!, event});
    await assert.rejects(session.request({command: 'authorize', ...authority, action: actions[0]!, event}));
  }
});
test('fresh recurrence lock and unknown/timed bounds block authorization even without ETag', async () => {
  for (const change of [{recurrence: ['RRULE:FREQ=DAILY']}, {recurring_event_id: 'series'}, {locked: true}, {end_time_unspecified: true}, {end: '2026-12-21T09:00:00Z'}, {etag: 'changed'}, {summary: 'Manual edit'}]) {
    const f = fixture(), event = applied(plan(f.snapshot, f.subjects, f.collection)[0]!); delete event.etag;
    f.snapshot.records.pop(); f.collection.events = [event];
    const session = new CalendarSession(f.snapshot, f.subjects, {load: async () => [f.snapshot, f.subjects], save: async () => {}});
    const authority = {sessionId: session.prepared.sessionId, checkedObservedAt: f.snapshot.observedAt};
    const {actions} = await session.request({command: 'plan', ...authority, collection: f.collection});
    await assert.rejects(session.request({command: 'authorize', ...authority, action: actions[0]!, event: {...event, ...change}}));
  }
});
test('authorization alone never verifies, complete readback writes sanitized receipt and ends session', async () => {
  const f = fixture(); let receipt: unknown;
  const session = new CalendarSession(f.snapshot, f.subjects, {load: async () => [f.snapshot, f.subjects], save: async (_, value) => {receipt = value;}});
  const authority = {sessionId: session.prepared.sessionId, checkedObservedAt: f.snapshot.observedAt};
  const {actions} = await session.request({command: 'plan', ...authority, collection: f.collection});
  await session.request({command: 'authorize', ...authority, action: actions[0]!});
  await assert.rejects(session.request({command: 'verify', ...authority, collection: f.collection}));
  assert.equal(receipt, undefined);
  f.collection.events = [applied(actions[0]!)];
  assert.equal((await session.request({command: 'verify', ...authority, collection: f.collection})).status, 'passed');
  assert.doesNotMatch(JSON.stringify(receipt), /Sam|staff-1/);
  await assert.rejects(session.request({command: 'verify', ...authority, collection: f.collection}));
});
test('unobserved free-busy does not bypass the pending action authorization', async () => {
  const f = fixture();
  const event = applied(plan(f.snapshot, f.subjects, f.collection)[0]!); delete event.transparency;
  f.collection.events = [event];
  const session = new CalendarSession(f.snapshot, f.subjects, {load: async () => [f.snapshot, f.subjects], save: async () => {}});
  const authority = {sessionId: session.prepared.sessionId, checkedObservedAt: f.snapshot.observedAt};
  const {actions} = await session.request({command: 'plan', ...authority, collection: f.collection});
  assert.equal(actions.length, 1);
  await assert.rejects(session.request({command: 'verify', ...authority, collection: f.collection}));
});
test('Auckland query midnights respect daylight saving', () => {
  const f = fixture(); f.snapshot.coverageStart = '2026-09-26'; f.snapshot.coverageEnd = '2026-09-28';
  f.snapshot.records.pop();
  const p = preparation(f.snapshot, f.subjects);
  assert.equal(p.timeMin, '2026-09-26T00:00:00+12:00');
  assert.equal(p.timeMax, '2026-09-29T00:00:00+13:00');
});
test('rollback probe rejects reimporting and dropping readers and accepts marker-aware reader', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lantern-reader-'));
  try {
    const path = join(directory, 'reader.ts');
    for (const records of [[], [{sourceId: 'projection'}]]) {
      await writeFile(path, `console.log(JSON.stringify({records:${JSON.stringify(records)}}))`);
      await assert.rejects(checkReader(path));
    }
    await checkReader(new URL('./normalize.ts', import.meta.url));
  } finally { await rm(directory, {recursive: true}); }
});
test('Calendar import requires authoritative descriptions and preserves manual marker lookalikes', async () => {
  const {normalize, HEADER} = await import('./normalize.ts');
  const payload = {source: 'google-calendar', complete: true, observedAt: new Date().toISOString(), coverageStart: '2026-12-11', coverageEnd: '2026-12-11', subjects: [{externalPersonId: 'staff', aliases: ['Example']}], events: [{id: 'manual', status: 'confirmed', summary: 'Example Out', start_date: '2026-12-11', end_date: '2026-12-12'}]};
  assert.throws(() => normalize(payload), 'description-free collections cannot exclude payroll projections');
  assert.equal(normalize({...payload, events: [{...payload.events[0], description: HEADER}]}).records.length, 1);
});
test('Calendar imports distinguish exact midnight from subsecond overlap and reject prototype source names', async () => {
  const {normalize} = await import('./normalize.ts');
  const payload = {source: 'google-calendar', complete: true, observedAt: new Date().toISOString(), coverageStart: '2026-12-11', coverageEnd: '2026-12-11', subjects: [{externalPersonId: 'staff', aliases: ['Example']}], events: [{id: 'manual', status: 'confirmed', summary: 'Example Out', description: '', start: '2026-12-10T10:00:00Z', end: '2026-12-10T11:00:00.500Z'}]};
  assert.equal(normalize(payload).records.length, 1);
  assert.equal(normalize({...payload, events: [{...payload.events[0], end: '2026-12-10T11:00:00.000Z'}]}).records.length, 0);
  for (const source of ['toString', '__proto__', 'constructor']) assert.throws(() => normalize({...payload, source}));
});
test('session cannot verify before plan or restore consumed authorization by replanning', async () => {
  const f = fixture(); let saved = false;
  const session = new CalendarSession(f.snapshot, f.subjects, {load: async () => [f.snapshot, f.subjects], save: async () => {saved = true;}});
  const authority = {sessionId: session.prepared.sessionId, checkedObservedAt: f.snapshot.observedAt};
  const event = applied(plan(f.snapshot, f.subjects, f.collection)[0]!); delete event.transparency;
  await assert.rejects(session.request({command: 'verify', ...authority, collection: {...f.collection, events: [event]}}));
  assert.equal(saved, false);
  const {actions} = await session.request({command: 'plan', ...authority, collection: f.collection});
  await session.request({command: 'authorize', ...authority, action: actions[0]!});
  await assert.rejects(session.request({command: 'plan', ...authority, collection: f.collection}));
});
test('interruption during authority reload or receipt save cannot retain Calendar success', async () => {
  for (const phase of ['load', 'save']) {
    const f = fixture(), controller = new AbortController(); let interrupt = false, receipt: unknown;
    const session = new CalendarSession(f.snapshot, f.subjects, {
      signal: controller.signal,
      load: async () => {if (interrupt && phase === 'load') controller.abort(Error('interrupted')); return [f.snapshot, f.subjects];},
      save: async (_, value) => {receipt = value; if (phase === 'save') controller.abort(Error('interrupted'));},
      removeReceipt: async () => {receipt = undefined;},
    });
    const authority = {sessionId: session.prepared.sessionId, checkedObservedAt: f.snapshot.observedAt};
    f.collection.events = [applied(plan(f.snapshot, f.subjects, f.collection)[0]!)];
    await session.request({command: 'plan', ...authority, collection: f.collection});
    interrupt = true;
    await assert.rejects(session.request({command: 'verify', ...authority, collection: f.collection}));
    assert.equal(receipt, undefined);
  }
});
