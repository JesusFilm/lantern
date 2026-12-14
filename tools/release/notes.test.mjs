import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { draftNotes } from './notes/draft.mjs';
import { preview } from './notes/feed.mjs';
import { readHistory } from './notes/github.mjs';
import { changesSince } from './notes/history.mjs';
import { publish } from './notes/publish.mjs';
import { feedStore } from './notes/store.mjs';
import { approvedArtifact, prepare, reviewSummary } from './notes/workflow.mjs';

const root = '0'.repeat(40), a = 'a'.repeat(40), b = 'b'.repeat(40), c = 'c'.repeat(40);
const repo = 'JesusFilm/lantern';
const at = '2026-12-14T04:00:00Z';
function delivery(id, sha, time = at) {
  return {
    run: { id, path: '.github/workflows/promote.yml', head_branch: 'main', head_sha: c,
      repository: { full_name: repo }, status: 'completed', conclusion: 'success', event: 'workflow_dispatch',
      run_started_at: '2026-12-14T03:55:00Z', updated_at: '2026-12-14T04:05:00Z' },
    artifact: { name: 'production-evidence-' + sha, created_at: time, expired: false, workflow_run: { id } },
    evidence: { runId: String(id), target: 'production', sha, readiness: 'passed', deployment: 'live-' + id },
  };
}
function pull(number, oid) {
  return { number, title: 'Title ' + number, body: '', labels: [], state: 'MERGED',
    mergedAt: '2026-12-13T00:00:00Z', mergeCommit: { oid }, baseRefName: 'main' };
}
const history = {
  main: [root, a, b, c],
  deliveries: [delivery(9, b), delivery(10, b, '2026-12-14T04:02:00Z')],
  pulls: [pull(3, c), pull(2, b), pull(1, a), { ...pull(4, a), state: 'CLOSED' }],
};
test('backfill credits both merged PRs at first verified deployment, ignoring controller SHA and redeploys', () => {
  const { changes, cursor } = changesSince(history);
  assert.deepEqual(changes.map(({ number, deployment }) => [number, deployment]), [
    [1, { run: 9, sha: b, at }], [2, { run: 9, sha: b, at }],
  ]);
  assert.equal(cursor.run, 10);
  assert.deepEqual(changesSince(history, cursor).changes, []);
});

test('untrusted, missing or contradictory deployment evidence stops the batch', () => {
  for (const [field, overrides] of [
    ['run', { conclusion: 'skipped' }], ['run', { repository: { full_name: 'fork/lantern' } }],
    ['run', { path: '.github/workflows/manual.yml' }], ['run', { head_branch: 'other' }],
    ['run', { run_started_at: '2026-12-14T04:01:00Z' }],
    ['artifact', { expired: true }], ['artifact', { workflow_run: { id: 2 } }],
    ['artifact', { name: 'production-evidence-' + c }],
    ['evidence', { runId: 8 }], ['evidence', { target: 'stage' }],
    ['evidence', { readiness: 'failed' }], ['evidence', { deployment: '' }],
  ]) {
    const item = delivery(9, b);
    Object.assign(item[field], overrides);
    assert.throws(() => changesSince({ ...history, deliveries: [item] }), /evidence/);
  }
  assert.throws(() => changesSince({ ...history, main: [root, a] }), /history/);
  assert.throws(() => changesSince({ ...history, deliveries: [delivery(9, b), delivery(10, a, '2026-12-14T04:01:00Z')] }), /rollback/);
  assert.throws(() => changesSince({ ...history, pulls: [pull(1, a)] }, { sha: root, at: '2026-12-12T00:00:00Z', run: 6 }), /unmatched/);
});

test('GitHub adapter downloads only new successful production evidence, refuses missing or duplicate artifacts', async () => {
  const { run, artifact, evidence } = delivery(9, b);
  const previous = delivery(8, a, '2026-12-14T03:56:00Z');
  const cursor = { run: 8, sha: a, at: previous.artifact.created_at };
  let artifacts = [previous.artifact, artifact];
  const api = async path => {
    if (path.startsWith('actions/workflows/promote.yml/runs')) return [{ workflow_runs: [run, { ...run, id: 11, conclusion: 'failure' }, previous.run] }];
    if (path.startsWith('actions/artifacts')) return [{ artifacts }];
    if (path.startsWith('pulls?')) return [[{ number: 2, merged_at: at, merge_commit_sha: b, base: { ref: 'main' },
      title: 'Phone fix', body: 'Refs #5', labels: [] }]];
    if (path.startsWith('issues?')) return [[{ number: 5, title: 'Phone overflow', labels: [] }]];
    throw Error(path);
  };
  const download = async item => { assert.equal(item, artifact); return evidence; };
  const read = () => readHistory({ api, download, main: [root, a, b], cursor });
  const source = await read();
  assert.equal(changesSince(source, cursor).changes[0].title, 'Phone fix');
  assert.equal(source.issues[0].number, 5);
  for (artifacts of [[], [artifact, artifact]]) await assert.rejects(read(), /evidence/);
});

const context = {
  issues: [{ number: 11, title: 'Phone overflow', labels: [] }, { number: 12, title: 'New tool', labels: [{ name: 'feature-flag' }] }],
  files: () => ['client/Picker.tsx', 'server/coach.ts', 'server/coach.test.ts'],
};
const change = (number, body = '') => ({ ...pull(number, a), body, deployment: { run: 9, sha: b, at } });
test('Qwen sees product PRs even with a linked feature-flag issue and an off flag', async () => {
  const changes = [change(1, 'Refs #11\nFix phone overflow\n## QA checks\nprivate-test-note'), change(2),
    change(3, 'Refs #12\nFlag: `new-tool`\nAdded an objective picker.'), change(4)];
  const notes = [{ prs: [1, 2], text: 'Phone menus fit the screen.' }, { prs: [3], text: 'Added an objective picker.' }];
  const result = await draftNotes(changes, { ...context, ask: async (system, json) => {
    assert.deepEqual(JSON.parse(json).map(x => x.number), [1, 2, 3, 4]);
    assert.match(json, /Phone overflow/);
    assert.match(json, /New tool/);
    assert.match(json, /Picker.tsx/);
    assert.doesNotMatch(json, /private-test-note|new-tool/);
    assert.match(system, /include.*disabled/i);
    return { notes, skipped: [4] };
  }});
  assert.deepEqual(result.notes, notes.map(note => ({ ...note, deployment: changes[0].deployment })));
  assert.deepEqual(result.skipped, [4]);
});

test('rejects ungrounded, incomplete, cross-release or unsafe model output without exposing it', async () => {
  const changes = [change(1), { ...change(2), deployment: { run: 10, sha: c, at } }];
  const valid = { notes: [{ prs: [1], text: 'Menus fit on phones.' }], skipped: [2] };
  for (const bad of [
    { skipped: [] }, { skipped: [2, 1] }, { skipped: [37] }, { skipped: [], notes: [{ prs: [1, 2], text: 'Combined.' }] },
    ...['', 'X'.repeat(101), 'Hello\n## markdown', '<img src=x>', 'Contact @user', 'Click https://example.org',
      '[Follow](url)', 'Visit 192.168.1.5', '::warning::oops'].map(text => ({ notes: [{ prs: [1], text }] })),
  ]) {
    await assert.rejects(draftNotes(changes, { ...context, ask: async () => ({ ...valid, ...bad }) }), /Invalid release notes/);
  }
});

test('retries malformed drafts once and never sends internal changes to Qwen', async () => {
  let attempt = 0;
  const result = await draftNotes([change(1), { ...change(2), mergeCommit: { oid: b } }], {
    ...context, files: sha => sha === a ? ['.github/workflows/test.yml', 'docs/testing.md'] : ['client/Editor.tsx'],
    ask: async (_, input) => {
      assert.deepEqual(JSON.parse(input).map(pr => pr.number), [2]);
      if (!attempt++) return {};
      return { notes: [{ prs: [2], text: 'Editing is easier on phones.' }], skipped: [] };
    },
  });
  assert.deepEqual(result.skipped, [1]);
  assert.equal(result.notes[0].text, 'Editing is easier on phones.');
});

test('QA setup and changes to rollout labels leave note eligibility unchanged', async () => {
  const pr = change(5, 'New date picker.\n## QA checks\nEnable `smart-goal-target-date` first.');
  const expected = { prs: [5], text: 'Added a goal date picker.' };
  for (const labels of [[], [{ name: 'feature-flag' }], [{ name: 'flag: released' }]]) {
    const result = await draftNotes([{ ...pr, labels }], {
      ...context, ask: async () => ({ notes: [expected], skipped: [] }),
    });
    assert.deepEqual(result.notes, [{ ...expected, deployment: pr.deployment }]);
  }
});

const source = { ...history, issues: [], pulls: [pull(1, a), pull(2, b), pull(3, c)] };
const options = { ...context, ask: async () => ({
  notes: [{ prs: [1], text: 'Menus fit the phone screen.' }], skipped: [2],
}) };
test('bootstrap creates a single archive and a dated JSON feed and an unchanged replay has no releases', async () => {
  const plan = await preview(source, null, options);
  assert.equal(plan.releases.length, 1);
  const [release] = plan.releases;
  assert.equal(release.tag_name, 'prod-history-' + b);
  assert.equal(release.target_commitish, b);
  assert.equal(release.make_latest, 'false');
  assert.equal(release.body, '- Menus fit the phone screen. [#1](https://github.com/JesusFilm/lantern/pull/1)');
  assert.equal(plan.feed.version, 'https://jsonfeed.org/version/1.1');
  assert.equal(plan.feed.items[0].date_published, at);
  assert.equal(plan.feed.items[0].id, 'https://github.com/JesusFilm/lantern/pull/1');
  assert.equal('pending' in plan.feed._lantern, false);
  const replay = await preview(source, plan.feed, { ...options, ask: assert.fail });
  assert.deepEqual(replay.releases, []);
  assert.deepEqual(replay.feed, plan.feed);
});

test('isolates an invalid multi-deployment draft without accepting combined results across releases', async () => {
  const changes = [change(1), { ...change(2), deployment: { run: 10, sha: c, at } }];
  const { notes } = await draftNotes(changes, { ...context, ask: async (_, input) => {
    const prs = JSON.parse(input).map(p => p.number);
    return { notes: [{ prs, text: 'Choose an objective.' }], skipped: [] };
  }});
  assert.deepEqual(notes.map(n => n.prs), [[1], [2]]);
});

test('the implementing PR is noted at deployment and a later flag switch produces no second note', async () => {
  const { feed } = await preview(source, null, options);
  const pr = { ...pull(3, c), body: 'Flag: `new-tool`\nOff in production.', labels: [{ name: 'feature-flag' }] };
  const next = { ...source, pulls: [pull(1, a), pull(2, b), pr], deliveries: [delivery(11, c, '2026-12-14T04:04:00Z')] };
  const plan = await preview(next, feed, { ...context, ask: async () => ({
    notes: [{ prs: [3], text: 'Added an objective picker.' }], skipped: [],
  }) });
  assert.deepEqual(plan.releases.map(r => r.tag_name), ['prod-' + c]);
  assert.equal(plan.feed.items[0].date_published, '2026-12-14T04:04:00Z');
  assert.equal(plan.feed.items[0]._lantern.sha, c);
  pr.labels.push({ name: 'flag: released' });
  const replay = await preview(next, plan.feed, { ...context, ask: assert.fail });
  assert.deepEqual(replay.feed, plan.feed);
  assert.deepEqual(replay.releases, []);
});

test('publication preserves the manual and can finish an interrupted feed write without duplicate releases', async () => {
  const plan = { ...await preview(source, null, options), base: null, publishable: true };
  let state = { head: null, feed: null };
  const posted = [];
  const store = {
    read: () => state, latest: () => 'manual-130', list: () => posted, tag: () => posted[0]?.target_commitish,
    create: release => posted.push(release), save: () => { throw Error('interrupted'); },
  };
  await assert.rejects(publish(plan, store), /interrupted/);
  store.save = feed => { state = { head: c, feed }; };
  await publish(plan, store);
  await publish(plan, store);
  assert.deepEqual(posted, plan.releases);
  assert.equal(state.feed.items.length, 1);
  assert.equal(posted[0].make_latest, 'false');
  await assert.rejects(publish({ ...plan, feed: { ...plan.feed, items: [] } }, store), /stale/);
});

test('publication refuses tag collisions or release edits before changing the feed', async () => {
  const plan = { ...await preview(source, null, options), base: null, publishable: true };
  const store = { read: () => ({ head: null, feed: null }), list: () => [], tag: () => a, save: assert.fail, create: assert.fail };
  await assert.rejects(publish(plan, store), /tag/);
  await assert.rejects(publish(plan, { ...store, tag: () => b, list: () => [{ ...plan.releases[0], body: 'Edited' }] }), /conflict/);
});


test('the feed lives on its own branch, rejects stale pushes, and never changes main', t => {
  const dir = mkdtempSync(join(tmpdir(), 'lantern-feed-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('init', '--bare', '-q', 'remote.git');
  git('remote', 'add', 'origin', join(dir, 'remote.git'));
  const store = feedStore(dir);
  assert.deepEqual(store.read(), { head: null, feed: null });
  const feed = { items: [], _lantern: { cursor: { run: 8 } } };
  store.save(feed, null);
  const state = store.read();
  assert.deepEqual(state.feed, feed);
  store.save({ ...feed, title: 'Next' }, state.head);
  assert.throws(() => store.save({ ...feed, title: 'Stale' }, state.head));
  assert.equal(store.read().feed.title, 'Next');
  assert.equal(git('branch', '--show-current'), 'main');
  assert.equal(git('ls-tree', '--name-only', state.head), 'feed.json');
  assert.equal(git('ls-remote', 'origin', 'refs/heads/main'), '');
});

test('before initialization only an explicit full backfill can be published', async () => {
  const input = { ...source, deliveries: [delivery(8, a, '2026-12-14T03:57:00Z'), delivery(9, b)] };
  const current = { head: null, feed: null };
  const latest = await prepare(input, current, 'preview', { ...context, ask: async (_, data) => {
    assert.deepEqual(JSON.parse(data).map(p => p.number), [2]);
    return { notes: [{ prs: [2], text: 'Mobile menus fit.' }], skipped: [] };
  }});
  assert.equal(latest.publishable, false);
  await assert.rejects(publish(latest, { read: assert.fail }), /preview only/);
  const all = await prepare(input, current, 'backfill', options);
  assert.equal(all.publishable, true);
  await assert.rejects(prepare(input, { head: a, feed: all.feed }, 'backfill', options), /initialized/);
});

test('manual publication requires the exact successful trusted preview attempt', () => {
  const run = { ...delivery(9, b).run, path: '.github/workflows/release-notes.yml', run_attempt: 2,
    head_repository: { full_name: repo } };
  assert.equal(approvedArtifact(run, '9-2'), 'lantern-notes-9-2');
  for (const changed of [{ head_branch: 'other' }, { path: 'other' }, { event: 'pull_request' }, { conclusion: 'failure' },
    { run_attempt: 3 }, { head_repository: { full_name: 'fork/lantern' } }]) {
    assert.throws(() => approvedArtifact({ ...run, ...changed }, '9-2'), /trusted preview/);
  }
});

test('publication checks that the QA manual still owns Latest before advancing the feed', async () => {
  const plan = { ...await preview(source, null, options), base: null, publishable: true };
  let latest = 'manual-130';
  const store = { read: () => ({ head: null, feed: null }), list: () => [], tag: () => null,
    latest: () => latest, create: () => { latest = plan.releases[0].tag_name; }, save: () => {} };
  await assert.rejects(publish(plan, store), /QA manual/);
});

test('local preview lists omissions without any release waiting on a flag', async () => {
  const plan = await prepare(source, { head: null, feed: null }, 'backfill', options);
  const summary = reviewSummary(plan);
  assert.match(summary, /Skipped.*#2/);
  assert.doesNotMatch(summary, /Check availability|undefined|reference for publication/);
  assert.match(reviewSummary(plan, '99-1'), /99-1/);
});

test('an approved one-line correction also works on a flagged PR', async () => {
  const reviewed = body => ({ ...change(2, body), labels: [{ name: 'release-note-approved' }, { name: 'feature-flag' }] });
  const changes = [reviewed('Refs #12\nRelease note: Added a goal date picker.')];
  const result = await draftNotes(changes, { ...context, ask: assert.fail });
  assert.equal(result.notes[0].text, 'Added a goal date picker.');
  await assert.rejects(draftNotes([reviewed('Release note: [link](url)')], { ...context, ask: assert.fail }), /Invalid correction/);
});

test('configuration-only changes and dependency updates are excluded even when they mention a changelog', async () => {
  const result = await draftNotes([change(1, 'Read the dependency changelog.')], {
    ...context, files: () => ['renovate.json', 'package-lock.json'], ask: assert.fail,
  });
  assert.deepEqual(result.skipped, [1]);
});

test('release headings use the New Zealand calendar date while feed dates remain UTC', async () => {
  const previous = (await preview(source, null, options)).feed;
  const timestamp = '2026-12-14T22:00:00Z';
  const next = delivery(11, c, timestamp);
  next.run.updated_at = timestamp;
  const plan = await preview({ ...source, deliveries: [next] }, previous, {
    ...context, ask: async () => ({ notes: [{ prs: [3], text: 'Choose a new title.' }], skipped: [] }),
  });
  assert.equal(plan.releases[0].name, 'Lantern · 2026-12-15');
  assert.equal(plan.feed.items[0].date_published, timestamp);
});
