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
