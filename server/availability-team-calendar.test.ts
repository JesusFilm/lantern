import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';

test('payroll calendar caller and helper preserve authority, pagination, retries, cancellation coverage and failure isolation', () => {
  const result = spawnSync(process.execPath, ['--test', '--test-shard=1/1', '--test-reporter=tap', 'tools/availability/team_calendar.test.ts', 'tools/availability/calendar_caller.test.ts', 'tools/availability/worker.test.ts', 'tools/availability/publish.test.ts', 'tools/availability/stdio.test.ts', 'tools/availability/ipayroll.test.ts'], {encoding: 'utf8', timeout: 30_000, env: {...process.env, NODE_TEST_CONTEXT: undefined}});
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /# fail 0/);
});
