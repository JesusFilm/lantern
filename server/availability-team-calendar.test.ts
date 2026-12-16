import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';

test('payroll calendar connector plans verified leave, preserving retries, cancellations and failure isolation', () => {
  const result = spawnSync('/usr/bin/python3', ['-B', '-m', 'unittest', 'discover', '-s', 'tools/availability', '-p', 'test_team_calendar.py'], {encoding: 'utf8', timeout: 30_000});
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /OK/);
});
