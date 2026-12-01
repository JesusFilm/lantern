import assert from 'node:assert/strict';

type ExpectedGroup = { links: string[]; changeType: string; groupIndex?: number };

export function checkGroups(result: unknown, expected: ExpectedGroup[]) {
  assert(result && typeof result === 'object' && 'entries' in result && Array.isArray(result.entries));
  const entries = result.entries;
  assert.equal(entries.length, expected.length, 'Unexpected number of groups');
  for (const group of expected) {
    const entry = entries.find(candidate => Array.isArray(candidate?.links) && candidate.links.includes(group.links[0]));
    assert(entry, `Missing group for ${group.links[0]}`);
    assert.deepEqual([...entry.links].sort(), [...group.links].sort());
    assert.equal(entry.changeType, group.changeType);
    assert.equal(entry.groupIndex, group.groupIndex);
  }
}
