import assert from 'node:assert/strict';
import test from 'node:test';
import { checkGroups } from './check.js';

test('evaluation requires the exact groups and types in any order', () => {
  const feature = { links: ['a', 'b'], changeType: 'Feature' };
  const fix = { links: ['c'], changeType: 'Fix' };
  const expected = [feature, fix];
  checkGroups({ entries: [fix, { ...feature, links: ['b', 'a'] }] }, expected);
  for (const entries of [
    [feature, { ...fix, links: ['c', 'a'] }],
    [feature, { ...fix, links: ['c', 'c'] }],
    [feature, { ...fix, links: ['c', 'unknown'] }],
    [{ ...feature, links: ['a'] }, fix],
    [feature, { ...fix, changeType: 'Improvement' }],
    [feature, fix, fix],
  ]) {
    assert.throws(() => checkGroups({ entries }, expected), assert.AssertionError);
  }
});

test('reassessment must reference the existing group', () => {
  const group = { links: ['c'], changeType: 'Feature', groupIndex: 0 };
  checkGroups({ entries: [group] }, [group]);
  assert.throws(() => checkGroups({ entries: [{ links: ['c'], changeType: 'Feature' }] }, [group]), assert.AssertionError);
});
