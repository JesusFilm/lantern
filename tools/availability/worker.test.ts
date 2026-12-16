import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, stat, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runWorker} from './scheduled_payroll.ts';
import {withLock} from './runtime.ts';

test('worker exports only verified snapshots, skips matching export and preserves it on failures', async t => {
  const cache = await mkdtemp(join(tmpdir(), 'lantern-worker-'));
  t.after(() => rm(cache, {recursive: true, force: true}));
  const today = '2026-12-16', observedAt = '2026-12-16T00:00:00Z';
  const snapshot = {source: 'ipayroll', complete: true, observedAt, coverageStart: today, coverageEnd: today, records: [{kind: 'work-schedule', externalPersonId: 'staff', startDate: today, endDate: today, days: [{workingHours: 8, workingDays: 1}]}]};
  let collections = 0, published = 0, failure = '';
  const view = {sources: [{source: 'ipayroll', observedAt, stale: false}], notices: [], workdays: [{memberId: 'member', source: 'ipayroll', observedAt, stale: false, status: 'working', scheduledHours: 8}]};
  const deps = {cache, today, people: {staff: 'member'},
    read: async () => failure === 'readback' ? {...view, workdays: []} : failure ? {...view, sources: []} : view,
    collect: async () => { collections++; if (failure === 'collect') throw Error(); return structuredClone(snapshot); },
    send: async () => {published++; if (failure === 'publish') throw Error();},
  };
  assert.equal((await runWorker(deps)).status, 'passed', 'missing export must collect even when dashboard is current');
  const path = join(cache, 'verified-payroll.json'), saved = await readFile(path, 'utf8');
  assert.deepEqual(JSON.parse(saved), snapshot); assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await runWorker(deps)).status, 'already-current'); assert.equal(collections, 1); assert.equal(published, 1);
  for (failure of ['collect', 'publish', 'readback']) {
    await assert.rejects(runWorker(deps)); assert.equal(await readFile(path, 'utf8'), saved);
    assert.equal(JSON.parse(await readFile(join(cache, 'last-payroll-run.json'), 'utf8')).status, 'failed');
  }
});
test('worker and calendar sessions contend on the same kernel lock', async t => {
  const cache = await mkdtemp(join(tmpdir(), 'lantern-lock-')); t.after(() => rm(cache, {recursive: true, force: true}));
  await withLock('run-payroll.lock', async () => {
    await assert.rejects(runWorker({cache, people: {}, read: async () => {throw Error('Must not read');}, collect: async () => {throw Error('Must not collect');}, send: async () => {throw Error('Must not publish');}}));
  }, cache);
  assert.equal(await withLock('run-payroll.lock', async () => 'released', cache), 'released');
});
test('worker verifies overlapping leave inside coverage while preserving original evidence dates', async t => {
  const cache = await mkdtemp(join(tmpdir(), 'lantern-overlap-')); t.after(() => rm(cache, {recursive: true, force: true}));
  const today = '2026-12-16', observedAt = '2026-12-16T00:00:00Z';
  const snapshot = {source: 'ipayroll', complete: true, observedAt, coverageStart: '2026-12-09', coverageEnd: '2026-12-16', records: [
    {kind: 'work-schedule', externalPersonId: 'staff', startDate: today, endDate: today, days: [{workingHours: 8, workingDays: 1}]},
    {kind: 'leave', sourceId: 'older', externalPersonId: 'staff', startDate: '2026-12-01', endDate: '2026-12-20'},
  ]};
  const reads: string[] = [];
  const result = await runWorker({cache, today, people: {staff: 'member'}, collect: async () => snapshot, send: async () => {}, read: async date => {
    reads.push(date); return {sources: [{source: 'ipayroll', observedAt, stale: false}], workdays: [{memberId: 'member', source: 'ipayroll', observedAt, stale: false, status: 'working', scheduledHours: 8}], notices: date >= snapshot.coverageStart ? [{memberId: 'member', evidence: [{source: 'ipayroll', startDate: '2026-12-01', endDate: '2026-12-20'}]}] : []};
  }});
  assert.equal(result.status, 'passed'); assert.ok(reads.includes('2026-12-09')); assert.ok(!reads.includes('2026-12-01'));
});
test('failed private writes can retry without a stale temporary file', async t => {
  const {savePrivate} = await import('./runtime.ts');
  const cache = await mkdtemp(join(tmpdir(), 'lantern-save-')); t.after(() => rm(cache, {recursive: true, force: true}));
  await assert.rejects(savePrivate('status.json', undefined, cache));
  await savePrivate('status.json', {status: 'failed'}, cache);
  assert.equal(JSON.parse(await readFile(join(cache, 'status.json'), 'utf8')).status, 'failed');
});
test('lost lock rejects callback success and stopped holder cleanup is bounded and releases lock', {timeout: 5000}, async t => {
  const cache = await mkdtemp(join(tmpdir(), 'lantern-lock-loss-')); t.after(() => rm(cache, {recursive: true, force: true}));
  async function holder() {
    const ids = (await readFile(`/proc/self/task/${process.pid}/children`, 'utf8')).trim().split(/\s+/);
    for (const id of ids) if ((await readFile(`/proc/${id}/cmdline`, 'utf8').catch(() => '')).includes('locked\\n')) return Number(id);
    throw Error('lock holder not found');
  }
  await assert.rejects(withLock('loss.lock', async signal => {
    process.kill(await holder(), 'SIGKILL');
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), {once: true}));
    return 'must fail';
  }, cache));
  let stopped: number | undefined;
  try {
    await assert.rejects(withLock('stop.lock', async () => {stopped = await holder(); process.kill(stopped, 'SIGSTOP'); return 'must fail';}, cache));
    assert.equal(await withLock('stop.lock', async () => 'released', cache), 'released');
  } finally {if (stopped) {try {process.kill(stopped, 'SIGKILL');} catch {}}}
});
test('worker cancellation during an already-current read cannot report success', async t => {
  const {savePrivate} = await import('./runtime.ts');
  const cache = await mkdtemp(join(tmpdir(), 'lantern-interrupted-')); t.after(() => rm(cache, {recursive: true, force: true}));
  const controller = new AbortController(), observedAt = '2026-12-16T00:00:00Z';
  await savePrivate('verified-payroll.json', {observedAt}, cache);
  await assert.rejects(runWorker({cache, today: '2026-12-16', signal: controller.signal, people: {staff: 'member'},
    read: async () => {controller.abort(Error('interrupted')); return {sources: [{source: 'ipayroll', observedAt, stale: false}], notices: [], workdays: [{memberId: 'member', source: 'ipayroll', observedAt, stale: false, status: 'working'}]};},
    collect: async () => {throw Error('must not collect');}, send: async () => {throw Error('must not publish');},
  }));
  assert.equal(JSON.parse(await readFile(join(cache, 'last-payroll-run.json'), 'utf8')).status, 'failed');
});
