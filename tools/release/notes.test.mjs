import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
    [1, { run: 9, attempt: 1, sha: b, at }], [2, { run: 9, attempt: 1, sha: b, at }],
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
    change(3, 'Refs #12\nFlag: `new-tool`\nAdded an objective picker.'), { ...change(4), labels: [{ name: 'skip-release' }] }];
  const notes = [{ prs: [1, 2], text: 'Phone menus fit the screen.' }, { prs: [3], text: 'Added an objective picker.' }];
  const result = await draftNotes(changes, { ...context, ask: async (system, json) => {
    assert.deepEqual(JSON.parse(json).map(x => x.number), [1, 2, 3]);
    assert.match(json, /Phone overflow/);
    assert.match(json, /New tool/);
    assert.match(json, /Picker.tsx/);
    assert.doesNotMatch(json, /private-test-note|new-tool/);
    assert.match(system, /include.*disabled/i);
    return { notes };
  }});
  assert.deepEqual(result.notes, notes.map(note => ({ ...note, deployment: changes[0].deployment })));
  assert.deepEqual(result.skipped, [4]);
});

test('rejects ungrounded, incomplete, cross-release or unsafe model output without exposing it', async () => {
  const changes = [change(1), { ...change(2), deployment: { run: 10, sha: c, at } }];
  const first = { prs: [1], text: 'Menus fit on phones.' };
  const second = { prs: [2], text: 'Goal dates are editable.' };
  for (const result of [
    { notes: [first] }, { notes: [first, first, second] }, { notes: [first, { ...second, prs: [37] }] },
    { notes: [{ prs: [1, 2], text: 'Combined.' }] },
    ...['', 'X'.repeat(101), 'Hello\n## markdown', '<img src=x>', 'Contact @user', 'Click https://example.org',
      '[Follow](url)', 'Visit 192.168.1.5', '::warning::oops'].map(text => ({ notes: [{ ...first, text }, second] })),
  ]) {
    await assert.rejects(draftNotes(changes, { ...context, ask: async () => result }), /Invalid release notes/);
  }
});

test('the model cannot opt out of an implemented API, even if hidden', async () => {
  const hidden = { ...change(325, 'The owner tools are off by default.'), labels: [{ name: 'feature-flag' }] };
  await assert.rejects(draftNotes([hidden], {
    ...context, files: () => ['server/owner-mcp-http.ts'], ask: async () => ({ notes: [], skipped: [325] }),
  }), /Invalid release notes/);
});

test('retries malformed drafts once and never sends internal changes to Qwen', async () => {
  let attempt = 0;
  const result = await draftNotes([change(1), { ...change(2), mergeCommit: { oid: b } }], {
    ...context, files: sha => sha === a ? ['.github/workflows/test.yml', 'docs/testing.md'] : ['client/Editor.tsx'],
    ask: async (_, input) => {
      assert.deepEqual(JSON.parse(input).map(pr => pr.number), [2]);
      if (!attempt++) return {};
      return { notes: [{ prs: [2], text: 'Editing is easier on phones.' }] };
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
      ...context, ask: async () => ({ notes: [expected] }),
    });
    assert.deepEqual(result.notes, [{ ...expected, deployment: pr.deployment }]);
  }
});

const source = { ...history, issues: [], pulls: [pull(1, a), pull(2, b), pull(3, c)] };
const options = { ...context, files: sha => sha === b ? ['docs/testing.md'] : ['client/main.tsx'], ask: async () => ({
  notes: [{ prs: [1], text: 'Menus fit the phone screen.' }],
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
    return { notes: [{ prs, text: 'Choose an objective.' }] };
  }});
  assert.deepEqual(notes.map(n => n.prs), [[1], [2]]);
});

test('the implementing PR is noted at deployment and a later flag switch produces no second note', async () => {
  const { feed } = await preview(source, null, options);
  const pr = { ...pull(3, c), body: 'Flag: `new-tool`\nOff in production.', labels: [{ name: 'feature-flag' }] };
  const next = { ...source, pulls: [pull(1, a), pull(2, b), pr], deliveries: [delivery(11, c, '2026-12-14T04:04:00Z')] };
  const plan = await preview(next, feed, { ...context, ask: async () => ({
    notes: [{ prs: [3], text: 'Added an objective picker.' }],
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
  git('tag', 'lightweight', state.head);
  git('-c', 'user.name=test', '-c', 'user.email=test@example.org', 'tag', '-a', 'annotated', '-m', 'Recovery', state.head);
  git('push', '--quiet', 'origin', '--tags');
  assert.equal(store.tag('lightweight'), state.head);
  assert.equal(store.tag('annotated'), state.head);
  assert.equal(store.tag('missing'), '');
  assert.equal(git('ls-remote', 'origin', 'refs/heads/main'), '');
});

test('before initialization only an explicit full backfill can be published', async () => {
  const input = { ...source, deliveries: [delivery(8, a, '2026-12-14T03:57:00Z'), delivery(9, b)] };
  const current = { head: null, feed: null };
  const latest = await prepare(input, current, 'preview', { ...context, ask: async (_, data) => {
    assert.deepEqual(JSON.parse(data).map(p => p.number), [2]);
    return { notes: [{ prs: [2], text: 'Mobile menus fit.' }] };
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
    ...context, files: () => ['renovate.json', 'Dockerfile', 'package-lock.json', 'server/test.test.ts'], ask: assert.fail,
  });
  assert.deepEqual(result.skipped, [1]);
});

test('release headings use the New Zealand calendar date while feed dates remain UTC', async () => {
  const previous = (await preview(source, null, options)).feed;
  const timestamp = '2026-12-14T22:00:00Z';
  const next = delivery(11, c, timestamp);
  next.run.updated_at = timestamp;
  const plan = await preview({ ...source, deliveries: [next] }, previous, {
    ...context, ask: async () => ({ notes: [{ prs: [3], text: 'Choose a new title.' }] }),
  });
  assert.equal(plan.releases[0].name, 'Lantern · 2026-12-15');
  assert.equal(plan.feed.items[0].date_published, timestamp);
});

test('a failed automatic publication can recover its own successful preview without accepting other attempts', () => {
  const run = { ...delivery(9, b).run, path: '.github/workflows/release-notes.yml', run_attempt: 2,
    head_repository: { full_name: repo }, event: 'workflow_run', conclusion: 'failure' };
  const job = { run_id: 9, run_attempt: 2, name: 'preview', conclusion: 'success' };
  assert.equal(approvedArtifact(run, '9-2', [job]), 'lantern-notes-9-2');
  for (const changed of [{ run_id: 8 }, { run_attempt: 1 }, { name: 'publish' }, { conclusion: 'failure' }]) {
    assert.throws(() => approvedArtifact(run, '9-2', [{ ...job, ...changed }]), /trusted preview/);
  }
});

test('an interrupted archive or release must be reconciled before advancing any feed checkpoint', async () => {
  const archive = await prepare(source, { head: null, feed: null }, 'backfill', options);
  const store = {
    read: () => ({ head: null, feed: null }), latest: () => 'manual-130',
    list: () => [{ ...archive.releases[0], tag_name: 'prod-history-' + a, target_commitish: a }],
    tag: () => null, save: assert.fail, create: assert.fail,
  };
  await assert.rejects(publish(archive, store), /unfinished/);
  const current = { head: a, feed: archive.feed };
  const next = { ...source, deliveries: [delivery(11, c, '2026-12-14T04:04:00Z')] };
  const skipped = await prepare(next, current, 'preview', { ...options, files: () => ['docs/testing.md'] });
  store.read = () => current;
  store.list = () => [...archive.releases, { tag_name: 'prod-' + c }];
  await assert.rejects(publish(skipped, store), /unfinished/);
  store.list = () => archive.releases;
  let saved;
  await publish(skipped, { ...store, save: feed => { saved = feed; } });
  assert.equal(saved._lantern.cursor.run, 11);
});

test('the writer validates the exact release projection and protects earlier feed items before writing', async () => {
  const archive = await prepare(source, { head: null, feed: null }, 'backfill', options);
  const current = { head: a, feed: archive.feed };
  const next = { ...source, deliveries: [delivery(11, c, '2026-12-14T04:04:00Z')] };
  const plan = await prepare(next, current, 'preview', { ...context, ask: async () => ({
    notes: [{ prs: [3], text: 'Added an objective picker.' }],
  }) });
  const store = { read: () => current, list: assert.fail, tag: assert.fail, save: assert.fail, create: assert.fail };
  for (const mutate of [
    p => p.releases[0].target_commitish = b,
    p => p.feed.items.pop(),
    p => p.feed.items[1].content_text = 'Edited an older entry.',
    p => p.releases[0].body = 'Other text',
    p => p.feed.items[0].url = 'https://example.com',
    p => p.feed.items[0]._lantern.prs = [1],
    p => p.feed._lantern.cursor.run = 0,
    p => p.feed._lantern.cursor.sha = 'bad',
    p => p.feed._lantern.cursor.sha = a,
    p => { p.feed.items.shift(); p.releases = []; },
    p => { p.feed.items.shift(); p.releases = []; p.skipped = [3]; },
  ]) {
    const altered = structuredClone(plan);
    mutate(altered);
    await assert.rejects(publish(altered, store), /Invalid publication/);
  }
});

test('a fix-forward after rollback requires review, preserves history and credits only new PRs', async () => {
  const { feed } = await preview(source, null, options);
  const next = { ...source, deliveries: [delivery(11, a, '2026-12-14T04:03:00Z'), delivery(12, c, '2026-12-14T04:04:00Z')] };
  const plan = await prepare(next, { head: a, feed }, 'preview', { ...context, ask: async (_, input) => {
    assert.deepEqual(JSON.parse(input).map(p => p.number), [3]);
    return { notes: [{ prs: [3], text: 'Added an objective picker.' }] };
  }});
  assert.deepEqual(plan.rollbacks, [11]);
  assert.deepEqual(plan.feed.items.slice(1), feed.items);
  assert.equal(plan.feed._lantern.cursor.run, 12);
  assert.match(reviewSummary(plan, '15-1'), /rollback.*11/i);
  assert.equal(plan.publishable, true);
  assert.equal(plan.automatic, false);
});

test('reruns of the credited deployment can roll back and recover later changes', async () => {
  const original = delivery(9, a);
  const advanced = delivery(10, b, '2026-12-14T04:01:00Z');
  advanced.run.updated_at = '2026-12-14T04:01:30Z';
  const rollback = delivery(9, a, '2026-12-14T04:02:00Z');
  const recovery = delivery(10, b, '2026-12-14T04:03:00Z');
  for (const next of [rollback, recovery]) {
    next.run.run_attempt = 2;
    next.run.run_started_at = next.artifact.created_at;
    next.artifact.name += '-attempt-2';
  }
  const failed = { ...rollback.run, run_attempt: 3, conclusion: 'failure', run_started_at: '2026-12-14T04:04:00Z' };
  const first = { ...source, deliveries: [original] };
  const { feed } = await preview(first, null, options);
  const cursor = feed._lantern.cursor;
  const read = async (latest, artifacts) => {
    const api = async path => {
      if (path.startsWith('actions/workflows/')) return [{ workflow_runs: latest }];
      if (path.startsWith('actions/artifacts')) return [{ artifacts: artifacts.map(x => x.artifact) }];
      if (path.endsWith('/9/attempts/1')) return [{ ...original.run, run_attempt: 1 }];
      if (path.endsWith('/9/attempts/2')) return [rollback.run];
      if (path.endsWith('/10/attempts/1')) return [{ ...advanced.run, run_attempt: 1 }];
      return [[]];
    };
    const data = await readHistory({ api, main: source.main, cursor,
      download: async artifact => artifacts.find(x => x.artifact === artifact).evidence });
    return { ...data, pulls: source.pulls };
  };
  const active = await read([rollback.run, advanced.run], [advanced, rollback]);
  assert.throws(() => changesSince(active, cursor), /rollback/);
  const recovered = await read([failed, recovery.run], [advanced, rollback, recovery]);
  const plan = await prepare(recovered, { head: a, feed }, 'preview', options);
  assert.deepEqual(plan.rollbacks, [9]);
  assert.equal(plan.automatic, false);
  assert.equal(plan.feed._lantern.cursor.attempt, 2);
  assert.deepEqual(plan.skipped, [2]);
  await assert.rejects(read([failed, recovery.run], [advanced, recovery]), /evidence/);
});

test('a rerun of the checkpoint itself can restore production after a rollback', async () => {
  const { feed } = await preview(source, null, options);
  const older = delivery(11, a, '2026-12-14T04:03:00Z');
  const restored = delivery(10, b, '2026-12-14T04:04:00Z');
  restored.run.run_attempt = 2;
  restored.run.run_started_at = restored.artifact.created_at;
  const api = async path => {
    if (path.startsWith('actions/workflows/')) return [{ workflow_runs: [older.run, restored.run] }];
    if (path.startsWith('actions/artifacts')) return [{ artifacts: [older.artifact, restored.artifact] }];
    if (path.endsWith('/10/attempts/1')) return [{ ...history.deliveries[1].run, run_attempt: 1 }];
    return [[]];
  };
  const data = await readHistory({ api, main: source.main, cursor: feed._lantern.cursor,
    download: async artifact => artifact === older.artifact ? older.evidence : restored.evidence });
  const plan = await prepare(data, { head: a, feed }, 'preview', options);
  assert.deepEqual(plan.rollbacks, [11]);
  assert.equal(plan.automatic, false);
  assert.deepEqual(plan.releases, []);
});

test('test fixtures alone have no product note', async () => {
  const result = await draftNotes([change(1)], {
    ...context, files: () => ['server/fixture-dates.ts', 'server/fixtures/issue-93-calendar.py'], ask: assert.fail,
  });
  assert.deepEqual(result.skipped, [1]);
});

test('a documentation PR with only a changed source comment is skipped, but a code change is included', async t => {
  const { changedFiles } = await import('./notes/github.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'lantern-diff-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.org', ...args],
    { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  mkdirSync(join(dir, 'server'));
  const commit = (description, value) => {
    writeFileSync(join(dir, 'guide.md'), description);
    writeFileSync(join(dir, 'server/job.ts'), '// ' + description + '\nexport const days = ' + value + ';\n');
    git('add', '.');
    git('commit', '-qm', description);
    return git('rev-parse', 'HEAD');
  };
  commit('Daily job', 30);
  const comment = commit('Scheduled job', 30);
  const code = commit('Retention change', 60);
  const result = await draftNotes([{ ...change(1), mergeCommit: { oid: comment } }, { ...change(2), mergeCommit: { oid: code } }], {
    ...context, files: sha => changedFiles(sha, dir), ask: async () => ({ notes: [{ prs: [2], text: 'Extended history.' }] }),
  });
  assert.deepEqual(result.skipped, [1]);
  assert.equal(result.notes.length, 1);
});

test('one interrupted artifact download is retried, and a second interruption stops the batch', async () => {
  const { run, artifact, evidence } = delivery(9, b);
  const api = async path => {
    if (path.startsWith('actions/workflows/')) return [{ workflow_runs: [run] }];
    if (path.startsWith('actions/artifacts')) return [{ artifacts: [artifact] }];
    return [[]];
  };
  for (const failures of [1, 2]) {
    let attempts = 0;
    const read = readHistory({ main: source.main, api, download: async () => {
      if (++attempts <= failures) throw Object.assign(Error('private details'), { code: 1 });
      return evidence;
    } });
    if (failures === 1) assert.equal((await read).deliveries[0].evidence, evidence);
    else await assert.rejects(read, /download production evidence for run 9/);
    assert.equal(attempts, 2);
  }
});
