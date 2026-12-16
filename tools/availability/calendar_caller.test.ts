import type {Snapshot, CalendarEvent, ConnectorArgs, ConnectorResult, RelayReply, RelayRequest, CallerResult} from './contracts.ts';
import type {TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawn, spawnSync} from 'node:child_process';
import {mkdtemp, mkdir, writeFile, readFile, stat, rm, readdir, copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {CALENDAR_ID} from './team_calendar.ts';
const KEY = 'cc82e9f8b40f288d958866bbcd8e36505fd48679ca11696fee75432e38f78273';
const ROOT = new URL('.', import.meta.url).pathname;
interface Fixture {home: string; config: string; cache: string; release?: string; snapshot: Snapshot; events: CalendarEvent[]; calls: {method: string; args: ConnectorArgs}[]}
interface FlowResult {code: number | null; final: CallerResult | undefined; error: string}
type Responder = (method: string, args: ConnectorArgs) => ConnectorResult | Promise<ConnectorResult>;
function event(key = KEY, id = 'old-request', start_date = '2026-12-01', end_date = '2026-12-02'): CalendarEvent {
  return {id, status: 'confirmed', etag: 'version-1', summary: 'Example Out', start_date, end_date, start: start_date, end: end_date, transparency: 'transparent', description: `Approved iPayroll leave. Managed by Lantern.\nLantern payroll key: ${key}\nPayroll observed: ${new Date(Date.now() - 3600000).toISOString()}`};
}
async function setup(t: TestContext, leave = true): Promise<Fixture> {
  const home = await mkdtemp(join(tmpdir(), 'lantern-caller-'));
  t.after(() => rm(home, {recursive: true, force: true}));
  const config = join(home, '.config/lantern-availability'), cache = join(home, '.cache/lantern-availability');
  await mkdir(config, {recursive: true}); await mkdir(cache, {recursive: true});
  const snapshot: Snapshot = {source: 'ipayroll', complete: true, observedAt: new Date().toISOString(), coverageStart: '2026-12-09', coverageEnd: '2027-02-14', records: [{kind: 'work-schedule', externalPersonId: 'staff-1'}]};
  if (leave) snapshot.records.push({kind: 'leave', externalPersonId: 'staff-1', sourceId: 'approved-1', startDate: '2026-12-18', endDate: '2026-12-18'});
  await writeFile(join(config, 'verified-mappings.json'), JSON.stringify([{source: 'ipayroll', externalPersonId: 'staff-1', memberId: 'member-1'}]));
  await writeFile(join(config, 'production-setup.json'), JSON.stringify({members: [{id: 'member-1', name: 'Example'}]}));
  await writeFile(join(cache, 'verified-payroll.json'), JSON.stringify(snapshot));
  return {home, config, cache, snapshot, events: [event()], calls: []};
}
function respond(f: Fixture, method: string, args: ConnectorArgs): ConnectorResult {
  f.calls.push({method, args: structuredClone(args)});
  if (method === 'payroll_observation') return {source: 'ipayroll', observedAt: f.snapshot.observedAt, stale: false};
  if (method === 'search') {
    const {time_min, time_max} = args;
    assert.ok(args.query || time_min && time_max);
    const records = args.query ? [{id: 'noise', summary: 'unrelated'}, ...f.events.filter(e => e.description?.includes(KEY))] : f.events.filter(e => e.start_date && e.end_date && e.start_date < time_max!.slice(0, 10) && e.end_date > time_min!.slice(0, 10));
    const offset = Number(args.next_page_token ?? 0);
    return {events: structuredClone(records.slice(offset, offset + 1)), next_page_token: offset + 1 < records.length ? String(offset + 1) : null};
  }
  if (method === 'fetch') {
    if (args.event_id === 'noise') return {id: 'noise', summary: 'unrelated', description: ''};
    const found = f.events.find(e => e.id === args.event_id); assert.ok(found); return structuredClone(found);
  }
  if (method === 'delete_event') { f.events = f.events.filter(e => e.id !== args.event_id); return {result: null}; }
  if (method === 'create_event' || method === 'update_event') {
    const e: CalendarEvent | undefined = method === 'create_event' ? {id: 'generated', status: 'confirmed'} : f.events.find(e => e.id === args.event_id); assert.ok(e);
    if (method === 'create_event') f.events.push(e);
    for (const key of ['title', 'description', 'start_date', 'end_date', 'transparency'] as const) e[key === 'title' ? 'summary' : key] = args[key];
    Object.assign(e, {start: e.start_date, end: e.end_date, etag: 'version-2'});
    return {id: e.id, transparency: e.transparency};
  }
  throw new Error('Unexpected request');
}
const writes = (f: Fixture) => f.calls.filter(call => call.method.endsWith('_event'));
function lockAvailable(f: Fixture) {
  return spawnSync('flock', ['-n', join(f.cache, 'run-payroll.lock'), process.execPath, '-e', ''], {timeout: 2000}).status === 0;
}
async function runFlow(f: Fixture, handler: Responder = (m, a) => respond(f, m, a), {terminal = false, envelope}: {terminal?: boolean; envelope?: (reply: RelayReply) => unknown} = {}): Promise<FlowResult> {
  const args = [join(f.release ?? ROOT, 'calendar_caller.ts'), '--link-id', 'SYNTHETIC_LINK', '--calendar-id', CALENDAR_ID];
  // script(1) allocates a real PTY; it is an existing OS utility, not a dependency.
  const child = terminal ? spawn('script', ['-qefc', [process.execPath, ...args].map(a => "'" + a.replaceAll("'", "'\\''") + "'").join(' '), '/dev/null'], {env: {...process.env, HOME: f.home}}) : spawn(process.execPath, args, {env: {...process.env, HOME: f.home}});
  const ended = new Promise<number | null>((resolve, reject) => { child.once('error', reject); child.once('close', code => resolve(code)); });
  let error = ''; child.stderr.on('data', chunk => {error += chunk;});
  let final: CallerResult | undefined;
  const lines = createInterface({input: child.stdout});
  const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
  try {
    for await (const line of lines) {
      if (!line.startsWith('{')) { error += line + '\n'; continue; }
      const request: RelayRequest | CallerResult = JSON.parse(line);
      if (!('method' in request)) {
        assert.deepEqual(Object.keys(request).sort(), request.unverifiedFields ? ['status', 'unverifiedFields', 'writes'] : ['status', 'writes'], 'PTY must not echo connector replies');
        final = request; continue;
      }
      assert.equal(lockAvailable(f), false, 'Worker lock must survive every connector call');
      let reply: RelayReply;
      try { reply = {id: request.id, ok: true, result: await handler(request.method, request.args)}; }
      catch { reply = {id: request.id, ok: false}; }
      child.stdin.write(JSON.stringify(envelope ? envelope(reply) : reply) + '\n');
    }
    const code = await ended;
    assert.equal(lockAvailable(f), true, 'Lock released after completion or error');
    return {code, final, error};
  } finally { clearTimeout(timer); if (child.exitCode === null) child.kill('SIGKILL'); lines.close(); }
}
async function failed(f: Fixture, result: FlowResult) {
  assert.equal(result.code, 1, result.error); assert.equal(result.final, undefined);
  await assert.rejects(stat(join(f.cache, 'last-payroll-calendar-run.json')), {code: 'ENOENT'});
}
test('moved identity is found on a later all-date page and updated before verified readback', async t => {
  const f = await setup(t); const result = await runFlow(f);
  assert.equal(result.code, 0, result.error); assert.deepEqual(result.final, {status: 'passed', writes: 1});
  assert.deepEqual(writes(f).map(c => c.method), ['update_event']);
  assert.equal(writes(f)[0]!.args.event_id, 'old-request');
  const lookups = f.calls.filter(c => c.method === 'search' && c.args.query);
  assert.equal(lookups.length, 2); assert.equal(lookups[1]!.args.next_page_token, '1');
  assert.ok(lookups.every(c => !('time_min' in c.args) && !('time_max' in c.args)));
  const receipt = join(f.cache, 'last-payroll-calendar-run.json');
  assert.equal(JSON.parse(await readFile(receipt, 'utf8')).status, 'passed');
  assert.equal((await stat(receipt)).mode & 0o777, 0o600);
});
test('search previews without descriptions still update moved identities and reconcile covered cancellations', async t => {
  const f = await setup(t);
  f.events.push(event('d'.repeat(64), 'withdrawn', '2026-12-20', '2026-12-21'), event('b'.repeat(64), 'crossing', '2026-12-01', '2026-12-19'));
  const result = await runFlow(f, (m, a) => {
    const reply = respond(f, m, a);
    if (m === 'search') reply.events = reply.events!.map(e => ({...e, description: ''}));
    return reply;
  });
  assert.equal(result.code, 0, result.error);
  assert.deepEqual(result.final, {status: 'passed', writes: 2});
  assert.deepEqual(writes(f).map(c => [c.method, c.args.event_id]), [['update_event', 'old-request'], ['delete_event', 'withdrawn']]);
  assert.deepEqual(f.events.map(e => e.id), ['old-request', 'crossing']);
});
test('unobservable free-busy is explicitly written and reported without claiming read-back verified it', async t => {
  const f = await setup(t);
  const connector = (m: string, a: ConnectorArgs) => {
    const reply = respond(f, m, a);
    if (m === 'search') reply.events = reply.events!.map(e => ({...e, description: ''}));
    if (m === 'fetch') delete reply.transparency;
    return reply;
  };
  const result = await runFlow(f, connector);
  assert.equal(result.code, 0, result.error);
  assert.deepEqual(result.final, {status: 'passed', writes: 1, unverifiedFields: ['transparency']});
  assert.deepEqual(writes(f).map(c => [c.method, c.args.event_id, c.args.transparency]), [['update_event', 'old-request', 'transparent']]);
  assert.deepEqual(JSON.parse(await readFile(join(f.cache, 'last-payroll-calendar-run.json'), 'utf8')).unverifiedFields, ['transparency']);
  assert.equal((await runFlow(f, connector)).code, 0, 'A retry refreshes the unknown setting without duplicating the event');
  assert.equal(f.events.length, 1);
  assert.ok(writes(f).every(c => c.method === 'update_event'));
});
test('isolated TypeScript release runs outside the repo without a loader or build', async t => {
  const f = await setup(t); f.release = join(f.home, 'release'); await mkdir(f.release);
  for (const name of await readdir(ROOT)) {
    if (name === 'package.json' || name.endsWith('.ts') && !name.endsWith('.test.ts')) await copyFile(join(ROOT, name), join(f.release, name));
  }
  const result = await runFlow(f);
  assert.equal(result.code, 0, result.error);
  assert.deepEqual(result.final, {status: 'passed', writes: 1});
});
test('bounded pagination cancels only fully covered managed events and preserves manual/history', async t => {
  const f = await setup(t);
  f.events.push({...event('a'.repeat(64), 'manual', '2026-12-18', '2026-12-19'), description: ''}, event('b'.repeat(64), 'crossing', '2026-12-01', '2026-12-19'), event('c'.repeat(64), 'history', '2026-11-01', '2026-11-02'), event('d'.repeat(64), 'withdrawn', '2026-12-20', '2026-12-21'));
  assert.equal((await runFlow(f)).code, 0);
  assert.deepEqual(writes(f).map(c => [c.method, c.args.event_id]), [['update_event', 'old-request'], ['delete_event', 'withdrawn']]);
  assert.deepEqual(new Set(f.events.map(e => e.id)), new Set(['old-request', 'manual', 'crossing', 'history']));
});
test('stale observations at plan write and receipt stop the caller', async t => {
  for (const at of [1, 2, 3]) {
    const f = await setup(t); let seen = 0;
    await failed(f, await runFlow(f, (m, a) => { const result = respond(f, m, a); if (m === 'payroll_observation' && ++seen === at) result.stale = true; return result; }));
    assert.equal(writes(f).length, at === 3 ? 1 : 0);
  }
});
test('cache replacement after source check blocks the imminent write', async t => {
  const f = await setup(t); let seen = 0;
  await failed(f, await runFlow(f, async (m, a) => {
    const result = respond(f, m, a);
    if (m === 'payroll_observation' && ++seen === 2) await writeFile(join(f.cache, 'verified-payroll.json'), JSON.stringify({...f.snapshot, records: [f.snapshot.records[0]!]}));
    return result;
  }));
  assert.equal(writes(f).length, 0);
});
test('fresh recurrence lock and unknown bounds without etag block cancellation and release lock', async t => {
  for (const change of [{recurrence: ['RRULE:FREQ=DAILY']}, {recurring_event_id: 'series'}, {locked: true}, {end_time_unspecified: true}]) {
    const f = await setup(t, false); f.events = [event('d'.repeat(64), 'withdrawn', '2026-12-20', '2026-12-21')]; delete f.events[0]!.etag;
    let fetched = 0;
    await failed(f, await runFlow(f, (m, a) => {const result = respond(f, m, a); if (m === 'fetch' && ++fetched > 1) Object.assign(result, change); return result;}));
    assert.equal(writes(f).length, 0); assert.equal(f.events.length, 1);
  }
});
test('fresh unknown end also blocks updates', async t => {
  const f = await setup(t); delete f.events[0]!.etag; let fetched = 0;
  await failed(f, await runFlow(f, (m, a) => {const result = respond(f, m, a); if (m === 'fetch' && a.event_id === 'old-request' && ++fetched > 1) result.end_time_unspecified = true; return result;}));
  assert.equal(writes(f).length, 0);
});
test('failed identity pagination never creates a duplicate', async t => {
  const f = await setup(t);
  await failed(f, await runFlow(f, (m, a) => {if (m === 'search' && a.query && a.next_page_token) throw Error(); return respond(f, m, a);}));
  assert.equal(writes(f).length, 0);
});
test('missing incomplete repeated and malformed pages fail closed', async t => {
  for (const page of [{}, {events: [], complete: false}, {events: [], complete: null}, {events: [], isError: true}, {events: [], next_page_token: 'same'}, {events: [], next_page_token: 3}]) {
    const f = await setup(t);
    await failed(f, await runFlow(f, (m, a) => m === 'search' ? page : respond(f, m, a)));
    assert.equal(writes(f).length, 0);
  }
});
test('uncertain update stops before cancellation and retry converges', async t => {
  const f = await setup(t); f.events.push(event('d'.repeat(64), 'withdrawn', '2026-12-20', '2026-12-21'));
  await failed(f, await runFlow(f, (m, a) => {const result = respond(f, m, a); if (m === 'update_event') throw Error(); return result;}));
  assert.ok(f.events.some(e => e.id === 'withdrawn'));
  assert.deepEqual((await runFlow(f)).final, {status: 'passed', writes: 1});
  assert.ok(writes(f).every(c => c.method !== 'create_event'));
});
test('reapproved cancelled identity and lost create response never duplicate on retry', async t => {
  const f = await setup(t); f.events[0]!.status = 'cancelled';
  await failed(f, await runFlow(f, (m, a) => {const result = respond(f, m, a); if (m === 'create_event') throw Error(); return result;}));
  assert.deepEqual((await runFlow(f)).final, {status: 'passed', writes: 0});
  assert.equal(writes(f).filter(c => c.method === 'create_event').length, 1);
});
test('changed versions failed readback and ineffective writes withhold success', async t => {
  for (const failure of ['fetch', 'readback', 'missing-write']) {
    const f = await setup(t); let wrote = false, fetched = 0;
    await failed(f, await runFlow(f, (m, a) => {
      if (failure === 'readback' && wrote && m === 'search') throw Error();
      if (failure === 'missing-write' && m === 'update_event') return {id: a.event_id};
      const result = respond(f, m, a);
      if (failure === 'fetch' && m === 'fetch' && a.event_id === 'old-request' && ++fetched > 1) result.etag = 'changed';
      if (m === 'update_event') wrote = true;
      return result;
    }));
  }
});
test('failed mismatched or incomplete detail reads stop before any write and release the lock', async t => {
  for (const failure of ['error', 'wrong-id', 'missing-description']) {
    const f = await setup(t);
    await failed(f, await runFlow(f, (m, a) => {
      if (m === 'fetch' && failure === 'error') throw Error('Synthetic failure');
      const result = respond(f, m, a);
      if (m === 'fetch' && failure === 'wrong-id') result.id = 'wrong-id';
      if (m === 'fetch' && failure === 'missing-description') delete result.description;
      return result;
    }));
    assert.equal(writes(f).length, 0);
  }
});
test('missing or opaque write acknowledgments and opaque read-back never record success', async t => {
  for (const failure of ['missing-ack', 'opaque-ack', 'opaque-readback']) {
    const f = await setup(t); let wrote = false;
    await failed(f, await runFlow(f, (m, a) => {
      const result = respond(f, m, a);
      if (m === 'update_event') {
        wrote = true;
        if (failure === 'missing-ack') delete result.transparency;
        if (failure === 'opaque-ack') result.transparency = 'opaque';
      }
      if (failure === 'opaque-readback' && wrote && m === 'fetch') result.transparency = 'opaque';
      return result;
    }));
    assert.equal(writes(f).length, 1);
  }
});
test('real PTY carries large replies without echo', async t => {
  const f = await setup(t);
  const result = await runFlow(f, (m, a) => ({...respond(f, m, a), padding: 'PRIVATE_SYNTHETIC_'.repeat(800)}), {terminal: true});
  assert.equal(result.code, 0, result.error); assert.deepEqual(result.final, {status: 'passed', writes: 1});
  assert.doesNotMatch(result.error, /PRIVATE_SYNTHETIC/);
});
test('malformed relay envelopes stop without accepting data', async t => {
  const envelopes: ((reply: RelayReply) => unknown)[] = [r => ({...r, id: 99}), r => ({...r, id: true}), r => ({...r, ok: false}), r => ({...r, result: null}), r => ({...r, result: {isError: true}})];
  for (const envelope of envelopes) {
    const f = await setup(t); await failed(f, await runFlow(f, undefined, {envelope})); assert.equal(writes(f).length, 0);
  }
});
test('EOF termination and kill release the compatible OS lock without success', async t => {
  for (const signal of [null, 'SIGTERM', 'SIGKILL', 'SIGALRM'] as const) {
    const f = await setup(t);
    const child = spawn(process.execPath, [join(ROOT, 'calendar_caller.ts'), '--link-id', 'SYNTHETIC_LINK', '--calendar-id', CALENDAR_ID], {env: {...process.env, HOME: f.home}});
    const ended = once(child, 'close'); child.stderr.resume();
    await once(child.stdout, 'data'); assert.equal(lockAvailable(f), false);
    if (signal) child.kill(signal); else child.stdin.end();
    await ended;
    // SIGKILL releases the child's pipe asynchronously when the parent disappears.
    for (let n = 0; n < 20 && !lockAvailable(f); n++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(lockAvailable(f), true);
    await assert.rejects(stat(join(f.cache, 'last-payroll-calendar-run.json')));
  }
});
test('helper standalone commands cannot authorize and session abort releases the lock', async t => {
  const f = await setup(t);
  for (const command of ['plan', 'verify']) {
    const result = spawnSync(process.execPath, [join(ROOT, 'team_calendar.ts'), command], {env: {...process.env, HOME: f.home}, encoding: 'utf8'});
    assert.equal(result.status, 1); assert.equal(result.stdout, '');
  }
  const child = spawn(process.execPath, [join(ROOT, 'team_calendar.ts'), 'session'], {env: {...process.env, HOME: f.home}});
  const ended = once(child, 'close'); child.stderr.resume();
  const [line] = await once(child.stdout, 'data'); assert.ok(JSON.parse(line.toString()).sessionId);
  assert.equal(lockAvailable(f), false);
  child.stdin.write('{"command":"abort"}\n');
  assert.equal((await ended)[0], 0); assert.equal(lockAvailable(f), true);
});
test('held session removes success receipts on lock loss during save and forced release after verification', async t => {
  for (const phase of ['save', 'release']) {
    const f = await setup(t);
    const code = `import {heldSession} from './tools/availability/team_calendar.ts';
import {readFile} from 'node:fs/promises';
await heldSession(async (session, signal) => {
 const ids=(await readFile('/proc/self/task/'+process.pid+'/children','utf8')).trim().split(/\\s+/);const holder=Number(ids[0]);
 const authority={sessionId:session.prepared.sessionId,checkedObservedAt:session.snapshot.observedAt};
 const collection={complete:true,coverageStart:session.snapshot.coverageStart,coverageEnd:session.snapshot.coverageEnd,events:[],identityLookups:Object.fromEntries(session.prepared.identityKeys.map(k=>[k,{complete:true,events:[]}]))};
 const {actions}=await session.request({command:'plan',...authority,collection});
 for(const action of actions){await session.request({command:'authorize',...authority,action});collection.events.push({id:'synthetic',status:'confirmed',summary:action.args.title,...action.args});}
 if(process.argv[1]==='save'){const save=session.save;session.save=async (...args)=>{process.kill(holder,'SIGKILL');await new Promise(r=>signal.addEventListener('abort',r,{once:true}));await save(...args);};}
 await session.request({command:'verify',...authority,collection});
 if(process.argv[1]==='release')process.kill(holder,'SIGSTOP');
});`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code, phase], {env: {...process.env, HOME: f.home}});
    const ended = once(child, 'close'); child.stdout.resume(); child.stderr.resume();
    assert.equal((await ended)[0], 1);
    await assert.rejects(stat(join(f.cache, 'last-payroll-calendar-run.json')), {code: 'ENOENT'});
    assert.equal(lockAvailable(f), true);
  }
});
