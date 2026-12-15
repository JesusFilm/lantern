import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CoachRecord } from '../shared/coach.js';
import type { PositionFocus } from '../shared/focus.js';
import { memberAccess, memberConsent } from './member-focus-mcp.js';
import { findLinkedAccount } from './delegated-account.js';
import { resolveFeatureConfig } from './features.js';
import { departmentId } from './mcp-test-support.js';
import { workspacePage, draftFixture, period, read } from './member-test-support.js';

const send = 'focuses.requestReview';
const review = 'lantern:review:request';
const scopes = read + ' ' + review;
type Fixture = Awaited<ReturnType<typeof draftFixture>>;
type Receipt = { id: string; version: number; requestId: string; created: boolean; noteId: string | null };

async function save(f: Fixture, cookie = f.cookie) {
  const response = await f.browser(
    '/api/focuses',
    {
      ...period,
      sections: [
        { kind: 'normal', objective: 'Grow readership', goals: ['Interview three readers'] },
        { kind: 'leadership', objective: 'Mentor', goals: ['Run a workshop'] },
      ],
      goalDateChanges: [
        { section: 0, goal: 0, targetDate: '2030-11-01' },
        { section: 1, goal: 0, targetDate: null },
      ],
    },
    'POST',
    cookie,
  );
  assert.equal(response.status, 201);
  return (await response.json()) as PositionFocus;
}

async function leadRecord(f: Fixture, id: string) {
  const response = await f.request('/api/coach/focuses/' + id, { headers: { Cookie: f.leadCookie } });
  assert.equal(response.status, 200);
  return (await response.json()) as CoachRecord;
}

test('Prepare my draft sends just the chosen saved version and question without write or AI access', async (t) => {
  const f = await draftFixture(t, ',member-draft-mcp=off');
  const saved = await save(f);
  const { id, version } = saved;
  assert.deepEqual((await leadRecord(f, id)).requests, []);
  await f.grant('grantReviewRequest');
  const member = await f.connection('member', scopes);
  const note = 'Is the scope feasible?';
  const receipt = await member.run<Receipt>(send, { id, version, note });
  const record = await leadRecord(f, id);
  assert.equal(record.requests.length, 1);
  assert.deepEqual(record.requests[0]!.document, saved);
  assert.equal(record.notes.length, 1);
  assert.equal(record.notes[0]!.body, note);
  assert.equal(record.notes[0]!.authorId, f.member.id);
  assert.equal(record.notes[0]!.requestVersion, version);
  assert.deepEqual(receipt, {
    id,
    version,
    requestId: record.requests[0]!.id,
    created: true,
    noteId: record.notes[0]!.id,
  });
  assert.equal((await member.run('focuses.get', { id })).latestRequestedVersion, version);
  assert.equal(record.focus.status, 'draft');
  assert.equal(f.coachCalls(), 0);
  const activity = await f.request('/api/review-activity', { headers: { Cookie: f.leadCookie } });
  assert.deepEqual(await activity.json(), {
    items: [{ focusId: id, requestId: receipt.requestId, unreadRequest: true, unreadNotes: 1 }],
  });
});

test('Concurrent sends and a browser retry retain one snapshot, one initial note and one content-free event', async (t) => {
  const events: unknown[] = [];
  const f = await draftFixture(t, '', {
    async emit(...args) {
      events.push(args);
    },
  });
  const { id, version } = await save(f);
  await f.grant('grantReviewRequest');
  const member = await f.connection('member', scopes);
  const submit = (note: string) => member.run<Receipt>(send, { id, version, note });
  const [a, b] = await Promise.all([submit('First question'), submit('First question')]);
  assert.equal(a.requestId, b.requestId);
  assert.notEqual(a.created, b.created);
  const replay = { id, version, requestId: a.requestId, created: false, noteId: null };
  assert.deepEqual(a.created ? b : a, replay);
  assert.deepEqual(await submit('Different question'), replay);
  assert.equal(
    (await f.browser('/api/coach/focuses/' + id + '/request', { version, note: 'From browser' })).status,
    200,
  );
  const record = await leadRecord(f, id);
  assert.equal(record.requests.length, 1);
  assert.deepEqual(
    record.notes.map((n) => n.body),
    ['First question'],
  );
  assert.equal(events.length, 1);
  assert.match(JSON.stringify(events), /focus.review_requested/);
  for (const value of [id, a.requestId, f.member.id, 'question', 'readers']) {
    assert.ok(!JSON.stringify(events).includes(value));
  }
});

test('Send requires an exact choice and a valid optional note, and cannot attach a reply to an existing request', async (t) => {
  const f = await draftFixture(t);
  const { id, version } = await save(f);
  await f.grant('grantReviewRequest');
  const member = await f.connection('member', scopes);
  for (const args of [
    { id },
    { version },
    { id, version: '1' },
    { id, version: 0 },
    { id, version: 1.5 },
    { id, version, userId: f.lead.id },
    { id, version, departmentId: f.member.id },
    { id, version, role: 'career-lead' },
    { id, version, sections: [] },
    ...[null, 5, ' ', 'x'.repeat(4001), 'bad\0note', '\ud800'].map((note) => ({ id, version, note })),
  ])
    await member.error(send, args, 'invalid_input');
  assert.deepEqual((await leadRecord(f, id)).requests, []);
  const receipt = await member.run<Receipt>(send, { id, version });
  assert.equal(receipt.created, true);
  assert.equal(receipt.noteId, null);
  const retry = await member.run<Receipt>(send, { id, version, note: 'Later message' });
  assert.deepEqual(retry, { ...receipt, created: false });
  assert.deepEqual((await leadRecord(f, id)).notes, []);
});

test('Browser requests also refuse malformed notes without storing a partial snapshot', async (t) => {
  const f = await draftFixture(t);
  const { id, version } = await save(f);
  for (const note of ['bad\0note', '\ud800']) {
    const response = await f.browser('/api/coach/focuses/' + id + '/request', { version, note });
    assert.equal(response.status, 400);
  }
  assert.deepEqual((await leadRecord(f, id)).requests, []);
});

test('A newer save keeps the submitted snapshot and its note, blocks confirmation and requires a fresh choice', async (t) => {
  const f = await draftFixture(t);
  await f.grant('grantFocusWrite');
  await f.grant('grantReviewRequest');
  const member = await f.connection('member', scopes);
  const original = await save(f);
  const { id, version } = original;
  const first = await member.run<Receipt>(send, { id, version, note: 'Enough readers?' });
  const draft = await f.client.run('focuses.updateDraft', {
    id,
    version,
    change: { action: 'editGoal', objectiveNumber: 1, goalNumber: 1, wording: 'Interview six readers' },
  });
  assert.equal(draft.latestRequestedVersion, version);
  assert.equal(draft.version, version + 1);
  const stale = (await (await member.call(send, { id, version, note: 'Retry' })).json()) as {
    result: { isError: boolean; structuredContent: { code: string; error: string } };
  };
  assert.equal(stale.result.isError, true);
  assert.equal(stale.result.structuredContent.code, 'stale_version');
  assert.match(stale.result.structuredContent.error, /focuses.get.*ask.*before sending/i);
  const confirm = () =>
    f.browser(
      '/api/department/members/' + f.member.id + '/focuses/' + id + '/confirm',
      { version: draft.version },
      'POST',
      f.leadCookie,
    );
  assert.equal((await confirm()).status, 409);
  const before = await leadRecord(f, id);
  assert.deepEqual(
    before.requests.map((r) => r.document),
    [original],
  );
  assert.equal(before.focus.sections[0]?.goals[0], 'Interview six readers');
  assert.equal(before.notes[0]!.id, first.noteId);
  const latest = await member.run('focuses.get', { id });
  const second = await member.run<Receipt>(send, { id, version: latest.version });
  const after = await leadRecord(f, id);
  assert.deepEqual(after.notes, before.notes);
  assert.deepEqual(
    after.requests.map((r) => r.id),
    [first.requestId, second.requestId],
  );
  assert.deepEqual(
    after.requests.map((r) => r.document),
    [original, before.focus],
  );
  assert.equal((await confirm()).status, 200);
  await member.error(send, { id, version: latest.version }, 'confirmed');
  assert.deepEqual((await leadRecord(f, id)).requests, after.requests);
});

test('Both grants and both scopes are current on discovery and execution, even for cached clients', async (t) => {
  const f = await draftFixture(t);
  const { id, version } = await save(f);
  const sender = await f.connection('member', scopes);
  const hidden = async (client: typeof sender) => {
    assert.ok(!(await client.tools()).some((tool) => tool.name === send));
    const response = (await (await client.call(send, { id, version })).json()) as { error: { code: number } };
    assert.equal(response.error.code, -32602);
  };
  await f.grant('grantFocusWrite');
  await hidden(sender);
  await f.grant('grantReviewRequest');
  await hidden(f.client);
  await hidden(f.admin);
  await hidden(await f.connection('member', read));
  assert.equal((await (await f.connection('member', review)).call(send, { id, version })).status, 403);
  assert.deepEqual(
    (await sender.tools()).map((tool) => tool.name),
    ['focuses.list', 'focuses.get', send],
  );
  const cached = await memberAccess(
    f.db.runtime,
    'member',
    await findLinkedAccount(f.db.runtime, 'member'),
    resolveFeatureConfig({}, 'stage'),
    memberConsent([read, review]),
  );
  assert.ok(cached);
  await f.grant('revokeReviewRequest');
  await hidden(sender);
  await assert.rejects(cached.run(send, null), { code: 'review_access_required', status: 403 });
  await f.grant('grantReviewRequest');
  await f.grant('revokeFocusRead');
  assert.equal((await sender.call(send, { id, version })).status, 403);
  await assert.rejects(cached.run(send, { id, version }), { code: 'review_access_required' });
  assert.deepEqual((await leadRecord(f, id)).requests, []);
});

test('Hiding Send preserves the recorded grant and the read and draft tools', async (t) => {
  const f = await draftFixture(t, ',member-send-mcp=off');
  const { id, version } = await save(f);
  await f.grant('grantFocusWrite');
  await f.db.runtime.query('INSERT INTO review_request_grants(account_id,granted_by) VALUES($1,$2)', [
    f.member.id,
    f.lead.id,
  ]);
  const account = await f.admin.run<{ agentAccess: { reviewRequest: boolean } }>('accounts.find', {
    email: 'member@example.test',
  });
  assert.equal(account.agentAccess.reviewRequest, true);
  const sender = await f.connection('member', scopes + ' lantern:focus:write');
  const names = (await sender.tools()).map((tool) => tool.name);
  assert.ok(names.includes('focuses.get') && names.includes('focuses.updateDraft') && !names.includes(send));
  assert.match(await (await sender.call(send, { id, version })).text(), /Unknown MCP tool/);
  assert.deepEqual((await leadRecord(f, id)).requests, []);
});

test('Send preview does not expose submission to excluded members with both grants', async (t) => {
  const f = await draftFixture(t, ',member-send-mcp=preview');
  await f.grant('grantReviewRequest');
  const { id, version } = await save(f);
  const sender = await f.connection('member', scopes);
  assert.deepEqual(
    (await sender.tools()).map((tool) => tool.name),
    ['focuses.list', 'focuses.get'],
  );
  assert.match(await (await sender.call(send, { id, version })).text(), /Unknown MCP tool/);
  assert.deepEqual((await leadRecord(f, id)).requests, []);
});

test('A lead can submit their own focus, never a teammate’s. Peers and former departments are isolated', async (t) => {
  const f = await draftFixture(t);
  const { id, version } = await save(f);
  const own = await save(f, f.leadCookie);
  await f.signIn('other');
  const peer = await f.admin.run<{ id: string }>('accounts.find', { email: 'other@example.test' });
  await f.db.admin.query("INSERT INTO memberships(user_id,department_id,role) VALUES($1,$2,'member')", [
    peer.id,
    departmentId,
  ]);
  for (const account of [f.lead, peer]) {
    await f.grant('grantFocusRead', account.id);
    await f.grant('grantReviewRequest', account.id);
  }
  await f.grant('grantReviewRequest');
  const lead = await f.connection('owner', scopes + ' lantern:admin');
  const member = await f.connection('member', scopes);
  await lead.error(send, { id, version }, 'focus_not_found');
  await (await f.connection('other', scopes)).error(send, { id, version }, 'focus_not_found');
  const selected = { id: own.id, version: own.version };
  await member.error(send, selected, 'focus_not_found');
  const sent = await lead.run<Receipt>(send, { ...selected, note: 'Self review' });
  const queue = await f.request('/api/coach/focuses?view=lead', { headers: { Cookie: f.leadCookie } });
  const records = (await queue.json()) as CoachRecord[];
  assert.deepEqual(
    records.map((r) => r.requests[0]!.id),
    [sent.requestId],
  );
  assert.deepEqual(records[0]!.requests[0]!.document, own);
  const activity = await f.request('/api/review-activity', { headers: { Cookie: f.leadCookie } });
  assert.deepEqual(await activity.json(), { items: [] });
  assert.deepEqual((await leadRecord(f, id)).requests, []);

  const denied = async () => assert.equal((await member.call(send, { id, version })).status, 403);
  await f.db.admin.query("DELETE FROM approved_emails WHERE email='member@example.test'");
  await denied();
  await f.db.admin.query("INSERT INTO approved_emails(email) VALUES('member@example.test')");
  await f.db.admin.query('UPDATE users SET suspended_at=now() WHERE id=$1', [f.member.id]);
  await denied();
  await f.db.admin.query('UPDATE users SET suspended_at=NULL WHERE id=$1', [f.member.id]);
  await f.db.admin.query('UPDATE departments SET deleted_at=now() WHERE id=$1', [departmentId]);
  await denied();
  await f.db.admin.query('UPDATE departments SET deleted_at=NULL WHERE id=$1', [departmentId]);
  await f.db.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [f.member.id]);
  await denied();
  const next = await f.db.admin.query(
    "INSERT INTO departments(id,name) VALUES(gen_random_uuid(),'New department') RETURNING id",
  );
  await f.db.admin.query('UPDATE memberships SET department_id=$1, deleted_at=NULL WHERE user_id=$2', [
    next.rows[0].id,
    f.member.id,
  ]);
  await member.error(send, { id, version }, 'focus_not_found');
});

test('Department purge removes the review, keeps account grants and leaves other availability intact', async (t) => {
  const f = await draftFixture(t);
  const { id, version } = await save(f);
  await f.grant('grantReviewRequest');
  const sender = await f.connection('member', scopes);
  const { requestId, noteId } = await sender.run<Receipt>(send, { id, version, note: 'Check the scope' });
  assert.ok(noteId);
  const other = await f.db.admin.query(
    "INSERT INTO departments(id,name) VALUES(gen_random_uuid(),'Other department') RETURNING id",
  );
  const { runtime } = f.db;
  const imported = await runtime.query(
    `INSERT INTO availability_imports(id,department_id,source,observed_at,coverage_start,coverage_end,records,content_hash,imported_by)
     VALUES(gen_random_uuid(),$1,'ipayroll',now(),current_date,current_date,'[]',repeat('a',64),$2) RETURNING id`,
    [other.rows[0].id, f.lead.id],
  );
  await f.admin.run('departments.archive', { id: departmentId, revision: 1 });
  await f.admin.run('departments.delete', { id: departmentId, revision: 2 });
  assert.equal((await sender.call(send, { id, version })).status, 403);
  assert.equal((await runtime.query('SELECT id FROM focus_review_requests WHERE id=$1', [requestId])).rowCount, 0);
  assert.equal((await runtime.query('SELECT id FROM focus_review_notes WHERE id=$1', [noteId])).rowCount, 0);
  assert.deepEqual((await runtime.query('SELECT id FROM availability_imports')).rows, imported.rows);
  const grants = await runtime.query('SELECT account_id FROM review_request_grants WHERE revoked_at IS NULL');
  assert.deepEqual(grants.rows, [{ account_id: f.member.id }]);
});

test('A goal must belong to a Contribution objective and note failure rolls back the whole send', async (t) => {
  const f = await draftFixture(t);
  await f.grant('grantReviewRequest');
  const sender = await f.connection('member', scopes);
  const partial = await f.browser('/api/focuses', {
    ...period,
    sections: [
      { kind: 'normal', objective: 'Read', goals: [] },
      { kind: 'personal-development', objective: 'Listen', goals: ['Join a workshop'] },
    ],
    goalDateChanges: [{ section: 1, goal: 0, targetDate: null }],
  });
  assert.equal(partial.status, 201);
  const { id, version } = (await partial.json()) as PositionFocus;
  await sender.error(send, { id, version }, 'invalid_input');
  assert.deepEqual((await leadRecord(f, id)).requests, []);
  const eligible = await save(f);
  const args = { id: eligible.id, version: eligible.version, note: 'Probe' };
  await f.db.migration.query(
    "ALTER TABLE focus_review_notes ADD CONSTRAINT synthetic_failure CHECK(body <> 'Probe')",
  );
  assert.equal((await sender.call(send, args)).status, 503);
  assert.deepEqual((await leadRecord(f, eligible.id)).requests, []);
  await f.db.migration.query('ALTER TABLE focus_review_notes DROP CONSTRAINT synthetic_failure');
  assert.equal((await sender.run<Receipt>(send, args)).created, true);
  assert.equal((await leadRecord(f, eligible.id)).notes.length, 1);
});

test('Chromium shows the lead the submitted goal and question alongside unsent changes', async (t) => {
  const f = await draftFixture(t);
  const { id, version } = await save(f);
  await f.grant('grantFocusWrite');
  await f.grant('grantReviewRequest');
  const sender = await f.connection('member', scopes);
  await sender.run(send, { id, version, note: 'Which audience should we prioritize?' });
  await f.client.run('focuses.updateDraft', {
    id,
    version,
    change: { action: 'editGoal', objectiveNumber: 1, goalNumber: 1, wording: 'Interview ten readers' },
  });
  const { page, expect } = await workspacePage(t, f, f.leadCookie, '?page=reviews');
  await page.getByRole('button', { name: 'Review focus', exact: true }).click();
  await expect(page.getByText('Draft ' + version, { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Interview three readers', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Which audience should we prioritize?', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm focus', exact: true })).toBeDisabled();
  await page.getByText('Newer saved changes have not been sent').click();
  await expect(page.getByText('Interview ten readers', { exact: true }).first()).toBeVisible();
});

test('A racing save can only leave the chosen version in review or force a fresh selection', async (t) => {
  const f = await draftFixture(t);
  const original = await save(f);
  const { id, version } = original;
  await f.grant('grantReviewRequest');
  await f.grant('grantFocusWrite');
  const sender = await f.connection('member', scopes);
  const [response, current] = await Promise.all([
    sender.call(send, { id, version, note: 'Chosen version only' }),
    f.client.run('focuses.updateDraft', { id, version, change: { action: 'metadata', title: 'Unsent' } }),
  ]);
  assert.equal(current.version, version + 1);
  const body = (await response.json()) as { result: { structuredContent: Receipt & { code?: string } } };
  const result = body.result.structuredContent;
  const record = await leadRecord(f, id);
  assert.equal(record.focus.title, 'Unsent');
  if (result.created) {
    assert.equal(result.version, version);
    assert.deepEqual(
      record.requests.map((r) => r.document),
      [original],
    );
    assert.deepEqual(
      record.notes.map((n) => n.requestVersion),
      [version],
    );
  } else {
    assert.equal(result.code, 'stale_version');
    assert.deepEqual(record.requests, []);
    assert.deepEqual(record.notes, []);
  }
});
