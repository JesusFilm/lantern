import { memberAccess, memberConsent } from './member-focus-mcp.js';
import { findLinkedAccount } from './delegated-account.js';
import { resolveFeatureConfig } from './features.js';
import { departmentId } from './mcp-test-support.js';
import { revokeEmail } from './admission.js';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { CoachNote, CoachRecord } from '../shared/coach.js';
import type { PositionFocus } from '../shared/focus.js';
import { draftFixture, period, read, workspacePage } from './member-test-support.js';

const discuss = 'lantern:review:discuss';
const leadRead = 'lantern:lead:read';
const get = 'discussion.get';

type Discussion = Pick<PositionFocus, 'id' | 'title' | 'start' | 'end' | 'sections' | 'version' | 'confirmedAt'> & {
  requestId: string;
  submittedVersions: number[];
  latestRequestedVersion: number;
  newerUnsentChanges: boolean;
  status: 'review_requested' | 'superseded' | 'confirmed';
  notes: CoachNote[];
};

async function setup(t: TestContext, features = '', logging?: import('./logging.js').ApplicationLogging) {
  const f = await draftFixture(t, features, logging);
  await f.grant('grantLeadRead', f.lead.id);
  await f.grant('grantReviewDiscussion', f.lead.id);
  await f.grant('grantReviewDiscussion');
  const leadClient = await f.connection('owner', leadRead + ' ' + discuss);
  const memberClient = await f.connection('member', read + ' ' + discuss);
  async function submit({ id, version }: PositionFocus, cookie = f.cookie) {
    const result = await f.browser(
      '/api/coach/focuses/' + id + '/request',
      { version, note: 'Any advice?' },
      'POST',
      cookie,
    );
    assert.equal(result.status, 200);
    return (await result.json()) as CoachRecord;
  }
  async function save(cookie = f.cookie) {
    const response = await f.browser(
      '/api/focuses',
      {
        ...period,
        sections: [{ kind: 'normal', objective: 'Listen to readers', goals: ['Survey three readers'] }],
        goalDateChanges: [{ section: 0, goal: 0, targetDate: '2030-10-12' }],
      },
      'POST',
      cookie,
    );
    assert.equal(response.status, 201);
    return (await response.json()) as PositionFocus;
  }
  return { ...f, leadClient, memberClient, save, submit };
}

test('Discussion shows both participants only the submitted version and attributed browser notes, without acknowledging them', async (t) => {
  const f = await setup(t);
  const draft = await f.save();
  const { id, version, sections } = draft;
  const selection = { id, version };
  const review = { ...selection, memberId: f.member.id };
  await f.leadClient.error(get, review, 'focus_not_found');
  const sent = await f.submit(draft);
  const activity = async () => (await f.request('/api/review-activity', { headers: { Cookie: f.leadCookie } })).json();
  const before = await activity();
  assert.match(JSON.stringify(before), /"unreadRequest":true,"unreadNotes":1/);
  await f.grant('grantFocusWrite');
  await f.client.run('focuses.updateDraft', {
    ...selection,
    change: {
      action: 'replace',
      title: 'Unsent title',
      start: '2030-03-01',
      end: '2030-11-29',
      sections: [
        {
          objectiveNumber: 1,
          objective: 'Unsent change',
          goals: [{ goalNumber: 1, wording: 'Unsent goal', targetDate: '2030-09-20' }],
        },
      ],
    },
  });
  const expected = {
    ...period,
    id,
    version,
    sections,
    requestId: sent.requests[0]!.id,
    submittedVersions: [version],
    latestRequestedVersion: version,
    newerUnsentChanges: true,
    status: 'review_requested',
    confirmedAt: null,
    notes: sent.notes,
  };
  assert.deepEqual(await f.memberClient.run<Discussion>(get, selection), expected);
  assert.deepEqual(await f.leadClient.run<Discussion>(get, review), expected);
  assert.deepEqual(await activity(), before);
  assert.doesNotMatch(await (await f.leadClient.call(get, review)).text(), /Unsent |2030-03-01|2030-11-29|2030-09-20/);
});

const post = 'discussion.postNote';
type Receipt = { id: string; version: number; requestId: string; noteId: string; created: boolean };
type Fixture = Awaited<ReturnType<typeof setup>>;
async function submitted(f: Fixture, cookie = f.cookie) {
  const draft = await f.save(cookie);
  const sent = await f.submit(draft, cookie);
  const selected = { id: draft.id, version: draft.version };
  const requestId = sent.requests[0]!.id;
  const review = { ...selected, memberId: sent.memberId };
  const note = { ...selected, requestId, idempotencyKey: randomUUID(), body: 'Could we survey five readers?' };
  return { draft, sent, selected, review, requestId, note };
}

test('Discuss the focus: the lead suggests a change, the member reads and replies, and the lead sees that reply in MCP and Chromium', async (t) => {
  const f = await setup(t, ',member-draft-mcp=off,member-send-mcp=off');
  const { selected, review, requestId, note, sent } = await submitted(f);
  const open = await f.leadClient.run<Discussion>(get, review);
  assert.equal(open.requestId, requestId);
  const receipt = await f.leadClient.run<Receipt>(post, { ...note, ...review });
  const member = await f.memberClient.run<Discussion>(get, selected);
  const suggestion = member.notes[1]!;
  assert.deepEqual(receipt, { ...selected, requestId, noteId: suggestion.id, created: true });
  assert.deepEqual(suggestion, {
    id: receipt.noteId,
    authorId: f.lead.id,
    authorName: 'owner',
    createdAt: suggestion.createdAt,
    deletedAt: null,
    body: note.body,
    requestVersion: selected.version,
  });
  const reply = { ...note, body: '  I will ask two more.  ', idempotencyKey: randomUUID() };
  const answer = await f.memberClient.run<Receipt>(post, reply);
  const latest = await f.leadClient.run<Discussion>(get, review);
  assert.deepEqual(latest.notes[2], {
    id: answer.noteId,
    authorId: f.member.id,
    authorName: 'member',
    createdAt: latest.notes[2]?.createdAt,
    deletedAt: null,
    body: reply.body.trim(),
    requestVersion: selected.version,
  });
  assert.deepEqual(latest, { ...open, notes: [...sent.notes, suggestion, latest.notes[2]] });
  const record = (await (
    await f.request('/api/coach/focuses/' + selected.id, { headers: { Cookie: f.cookie } })
  ).json()) as CoachRecord;
  assert.deepEqual(record, { ...sent, notes: latest.notes });
  const activity = async () => (await f.request('/api/review-activity', { headers: { Cookie: f.leadCookie } })).json();
  assert.deepEqual(await activity(), {
    items: [{ focusId: selected.id, requestId, unreadRequest: true, unreadNotes: 2 }],
  });
  const { page, expect } = await workspacePage(t, f, f.leadCookie, '?page=reviews');
  await page.getByRole('button', { name: 'Review focus', exact: true }).click();
  for (const text of [note.body, reply.body.trim()]) await expect(page.getByText(text, { exact: true })).toBeVisible();
  await expect.poll(activity).toEqual({ items: [] });
  // Finish in-flight acknowledgements before the HTTP fixture closes.
  await page.unrouteAll({ behavior: 'wait' });
  await page.close();
});

test('A stale note preserves the proposed wording and cannot move to a newer submission without a fresh selection', async (t) => {
  const f = await setup(t);
  const { selected, review, requestId, note } = await submitted(f);
  await f.grant('grantFocusWrite');
  const next = await f.client.run('focuses.updateDraft', {
    ...selected,
    change: { action: 'metadata', title: 'Second submission' },
  });
  const oldReply = await f.leadClient.run<Receipt>(post, { ...review, ...note });
  await f.submit(next);
  const stale = { ...review, ...note, body: '  Keep this wording exactly.  ', idempotencyKey: randomUUID() };
  const response = await f.leadClient.call(post, stale);
  const { result } = (await response.json()) as {
    result: { isError: boolean; structuredContent: { code: string; proposedBody: string; error: string } };
  };
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.code, 'stale_version');
  assert.equal(result.structuredContent.proposedBody, stale.body);
  assert.match(result.structuredContent.error, /discussion.get/);
  const old = await f.memberClient.run<Discussion>(get, selected);
  assert.equal(old.status, 'superseded');
  assert.equal(old.latestRequestedVersion, next.version);
  assert.deepEqual(old.submittedVersions, [next.version, selected.version]);
  assert.deepEqual(
    old.notes.map((n) => [n.requestVersion, n.body]),
    [
      [selected.version, 'Any advice?'],
      [selected.version, note.body],
    ],
  );
  assert.equal(old.notes[1]!.id, oldReply.noteId);
  const current = { ...review, version: next.version };
  const discussion = await f.leadClient.run<Discussion>(get, current);
  assert.notEqual(discussion.requestId, requestId);
  assert.equal(discussion.notes.length, 1);
  await f.leadClient.error(post, { ...stale, ...current }, 'stale_version');
  await f.leadClient.error(post, { ...stale, requestId: discussion.requestId }, 'stale_version');
  await f.leadClient.run(post, {
    ...current,
    requestId: discussion.requestId,
    body: result.structuredContent.proposedBody,
    idempotencyKey: randomUUID(),
  });
  assert.deepEqual(await f.memberClient.run(get, selected), old);
  assert.deepEqual(
    (await f.leadClient.run<Discussion>(get, current)).notes.map((n) => n.body),
    ['Any advice?', stale.body.trim()],
  );
});

test('Concurrent retries commit one note, with one unread effect and no Slack delivery, retaining a receipt across deletion and confirmation', async (t) => {
  const f = await setup(t);
  const { note, selected, requestId, draft, review } = await submitted(f);
  const run = () => f.memberClient.run<Receipt>(post, note);
  const results = await Promise.all([run(), run(), run()]);
  const first = results.find((r) => r.created)!;
  assert.equal(results.filter((r) => r.created).length, 1);
  const receipt = { ...first, created: false };
  for (const r of results) if (r !== first) assert.deepEqual(r, receipt);
  await f.memberClient.error(post, { ...note, body: 'Different note' }, 'idempotency_conflict');
  const retryLead = await f.leadClient.run<Receipt>(post, { ...note, ...review });
  assert.notEqual(retryLead.noteId, first.noteId);
  const activity = await f.request('/api/review-activity', { headers: { Cookie: f.leadCookie } });
  assert.deepEqual(await activity.json(), {
    items: [{ focusId: selected.id, requestId, unreadRequest: true, unreadNotes: 2 }],
  });
  const sql = f.db.admin;
  for (const table of ['focus_note_reads', 'focus_request_reads', 'slack_deliveries'])
    assert.equal((await sql.query('SELECT 1 FROM ' + table)).rowCount, 0);
  const path = '/api/coach/focuses/' + selected.id;
  assert.equal(
    (
      await f.request(path + '/notes/' + first.noteId, {
        method: 'DELETE',
        headers: { Cookie: f.cookie, Origin: f.appOrigin },
      })
    ).status,
    200,
  );
  assert.deepEqual(await run(), receipt);
  const old = await f.leadClient.run<Discussion>(get, review);
  assert.equal(old.notes[1]?.body, '');
  assert.ok(old.notes[1]?.deletedAt);
  await f.grant('grantFocusWrite');
  const next = await f.client.run('focuses.updateDraft', {
    ...selected,
    change: { action: 'metadata', title: 'Version two' },
  });
  const sent = await f.submit(next);
  const latest = { ...note, version: next.version, requestId: sent.requests.at(-1)!.id };
  assert.deepEqual(await run(), receipt);
  await f.memberClient.error(post, latest, 'idempotency_conflict');
  assert.equal((await f.browser(path + '/confirm', { version: next.version }, 'POST', f.leadCookie)).status, 200);
  assert.deepEqual(await run(), receipt);
  await f.memberClient.error(post, { ...latest, idempotencyKey: randomUUID() }, 'confirmed');
  await f.leadClient.error(post, { ...review, ...latest, idempotencyKey: randomUUID() }, 'confirmed');
  const locked = await f.memberClient.run<Discussion>(get, { id: draft.id, version: next.version });
  assert.equal(locked.status, 'confirmed');
  assert.equal(locked.notes.length, 1);
  assert.deepEqual((await f.memberClient.run<Discussion>(get, selected)).notes, old.notes);
});

test('Posting cannot distinguish an unsent focus from a nonexistent one or disclose unsent metadata', async (t) => {
  const f = await setup(t);
  const { review, note } = await submitted(f);
  const unsent = await f.save();
  for (const id of [unsent.id, randomUUID()]) {
    const args = { ...review, id };
    await f.leadClient.error(get, args, 'focus_not_found');
    await f.leadClient.error(post, { ...note, ...args }, 'focus_not_found');
  }
});

async function hidden(client: Fixture['memberClient']) {
  assert.ok(!(await client.tools()).some((tool) => tool.name.startsWith('discussion.')));
  for (const name of [get, post]) assert.match(await (await client.call(name, {})).text(), /Unknown MCP tool/);
}

test('Discussion needs separate delegated consent and both grants even after discovery, on retries and in preview', async (t) => {
  const f = await setup(t);
  const { selected, note, review } = await submitted(f);
  await hidden(f.admin);
  await hidden(await f.connection('owner', leadRead));
  await hidden(await f.connection('member', read));
  await f.grant('grantFocusWrite');
  await f.grant('grantReviewRequest');
  await hidden(await f.connection('member', read + ' lantern:focus:write lantern:review:request'));
  assert.equal((await (await f.connection('member', discuss)).call(post, note)).status, 403);
  const cached = await memberAccess(
    f.db.runtime,
    'member',
    await findLinkedAccount(f.db.runtime, 'member'),
    resolveFeatureConfig({}, 'stage'),
    memberConsent([read, discuss]),
  );
  assert.ok(cached);
  assert.deepEqual(
    (await f.memberClient.tools()).map((x) => [x.name, x.annotations.readOnlyHint]),
    [
      ['focuses.list', true],
      ['focuses.get', true],
      [get, true],
      [post, false],
    ],
  );
  const receipt = await f.memberClient.run<Receipt>(post, note);
  const denied = async () => {
    await assert.rejects(cached.run(get, selected), { code: 'discussion_access_required' });
    await assert.rejects(cached.run(post, note), { code: 'discussion_access_required' });
  };
  await f.grant('revokeReviewDiscussion');
  await hidden(f.memberClient);
  await denied();
  await f.grant('grantReviewDiscussion');
  assert.deepEqual(await f.memberClient.run(post, note), { ...receipt, created: false });
  await f.grant('revokeFocusRead');
  assert.equal((await f.memberClient.call(post, note)).status, 403);
  await denied();
  await f.grant('revokeLeadRead', f.lead.id);
  assert.equal((await f.leadClient.call(get, review)).status, 403);
  assert.equal((await f.leadClient.call(post, { ...review, ...note })).status, 403);
  for (const setting of ['off', 'preview']) {
    const restricted = await draftFixture(t, ',review-discussion-mcp=' + setting);
    await restricted.db.migration.query('INSERT INTO review_discussion_grants(account_id,granted_by) VALUES($1,$2)', [
      restricted.member.id,
      restricted.lead.id,
    ]);
    await hidden(await restricted.connection('member', read + ' ' + discuss));
  }
});

test('Lead and personal access stay separate for a self-review, and neither authorizes revising another member’s focus', async (t) => {
  const f = await setup(t);
  const own = await submitted(f, f.leadCookie);
  const other = await submitted(f);
  await f.leadClient.error(get, own.selected, 'discussion_access_required');
  await f.leadClient.error(post, own.note, 'discussion_access_required');
  await f.grant('grantFocusRead', f.lead.id);
  const personal = await f.connection('owner', read + ' ' + discuss);
  await personal.error(get, other.review, 'discussion_access_required');
  await personal.error(post, { ...other.note, ...other.review }, 'discussion_access_required');
  await personal.error(get, other.selected, 'focus_not_found');
  await personal.error(post, other.note, 'focus_not_found');
  await f.leadClient.run(post, { ...own.review, ...own.note });
  assert.deepEqual(await f.leadClient.run(get, own.review), await personal.run(get, own.selected));
  assert.deepEqual(await (await f.request('/api/review-activity', { headers: { Cookie: f.leadCookie } })).json(), {
    items: [{ focusId: other.selected.id, requestId: other.requestId, unreadRequest: true, unreadNotes: 1 }],
  });
  for (const grant of ['grantFocusWrite', 'grantReviewRequest']) await f.grant(grant, f.lead.id);
  const combined = await f.connection(
    'owner',
    [read, leadRead, discuss, 'lantern:focus:write', 'lantern:review:request'].join(' '),
  );
  await combined.run(post, { ...other.note, ...other.review });
  await combined.error(
    'focuses.updateDraft',
    { ...other.selected, change: { action: 'metadata', title: 'Changed' } },
    'focus_not_found',
  );
  await combined.error('focuses.requestReview', other.selected, 'focus_not_found');
  assert.deepEqual((await f.memberClient.run<Discussion>(get, other.selected)).sections, other.draft.sections);
  assert.match(await (await combined.call('focuses.confirm', other.selected)).text(), /Unknown MCP tool/);
});

test('A peer cannot take over a discussion. The current lead inherits attributed history and loses access on transfer', async (t) => {
  const f = await setup(t);
  const { review, note, selected } = await submitted(f);
  const sql = f.db.admin;
  await f.signIn('other');
  const other = await f.admin.run<{ id: string }>('accounts.find', { email: 'other@example.test' });
  await sql.query("INSERT INTO memberships(user_id,department_id,role) VALUES($1,$2,'member')", [
    other.id,
    departmentId,
  ]);
  for (const grant of ['grantLeadRead', 'grantReviewDiscussion', 'grantFocusRead']) await f.grant(grant, other.id);
  const replacement = await f.connection('other', [read, leadRead, discuss].join(' '));
  await replacement.error(get, review, 'discussion_access_required');
  await replacement.error(post, { ...review, ...note }, 'discussion_access_required');
  await replacement.error(post, note, 'focus_not_found');
  const leadArgs = { ...note, ...review };
  await f.leadClient.run(post, leadArgs);
  const cached = await memberAccess(
    f.db.runtime,
    'owner',
    await findLinkedAccount(f.db.runtime, 'owner'),
    resolveFeatureConfig({}, 'stage'),
    memberConsent([leadRead, discuss]),
  );
  assert.ok(cached);
  await sql.query("UPDATE memberships SET role='member' WHERE user_id=$1", [f.lead.id]);
  await sql.query("UPDATE memberships SET role='career-lead' WHERE user_id=$1", [other.id]);
  assert.equal((await f.leadClient.call(post, leadArgs)).status, 403);
  await assert.rejects(cached.run(post, leadArgs), { code: 'discussion_access_required' });
  await assert.rejects(cached.run(get, review), { code: 'discussion_access_required' });
  const result = await replacement.run<Discussion>(get, review);
  assert.equal(result.notes[1]?.authorId, f.lead.id);
  await replacement.run(post, leadArgs);
  assert.equal((await f.memberClient.run<Discussion>(get, selected)).notes[2]?.authorId, other.id);
  const blocked = async () => {
    await replacement.error(get, review, 'focus_not_found');
    await replacement.error(post, leadArgs, 'focus_not_found');
  };
  await sql.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [f.member.id]);
  await blocked();
  assert.equal((await f.memberClient.call(post, note)).status, 403);
  await sql.query('UPDATE memberships SET deleted_at=NULL WHERE user_id=$1', [f.member.id]);
  await sql.query('UPDATE users SET suspended_at=now() WHERE id=$1', [f.member.id]);
  await blocked();
  await sql.query('UPDATE users SET suspended_at=NULL WHERE id=$1', [f.member.id]);
  const foreign = randomUUID();
  await sql.query("INSERT INTO departments(id,name) VALUES($1,'Other department')", [foreign]);
  await sql.query('UPDATE memberships SET department_id=$1 WHERE user_id=$2', [foreign, other.id]);
  await blocked();
  await sql.query('UPDATE memberships SET department_id=$1 WHERE user_id=$2', [foreign, f.member.id]);
  await blocked();
  await f.memberClient.error(get, selected, 'focus_not_found');
  await f.memberClient.error(post, note, 'focus_not_found');
  await sql.query('UPDATE memberships SET department_id=$1 WHERE user_id IN ($2,$3)', [
    departmentId,
    f.member.id,
    other.id,
  ]);
  await revokeEmail(sql, 'member@example.test');
  await blocked();
  assert.equal((await f.memberClient.call(get, selected)).status, 403);
});

test('Bad input and a failed note insert leave no text in logs, new note, or consumed retry key', async (t) => {
  const events: unknown[] = [];
  const f = await setup(t, '', {
    async emit(...args) {
      events.push(args);
    },
  });
  const { note, selected, sent } = await submitted(f);
  for (const change of [
    { authorId: f.lead.id },
    { departmentId },
    { role: 'career-lead' },
    { id: 'no' },
    { version: 0 },
    { version: 2 ** 32 },
    { version: '1' },
    { requestId: undefined },
    { idempotencyKey: 'bad' },
    { body: null },
    { body: ' ' },
    { body: 'too long'.repeat(501) },
    { body: '\0' },
    { body: '\uD800' },
  ])
    await f.memberClient.error(post, { ...note, ...change }, 'invalid_input');
  await f.memberClient.error(get, { ...selected, role: 'member' }, 'invalid_input');
  await f.db.migration.query(
    "ALTER TABLE focus_review_notes ADD CONSTRAINT synthetic_failure CHECK(body NOT LIKE 'Could%')",
  );
  assert.equal((await f.memberClient.call(post, note)).status, 503);
  assert.deepEqual((await f.memberClient.run<Discussion>(get, selected)).notes, sent.notes);
  await f.db.migration.query('ALTER TABLE focus_review_notes DROP CONSTRAINT synthetic_failure');
  assert.equal((await f.memberClient.run<Receipt>(post, note)).created, true);
  await f.memberClient.error(post, { ...note, idempotencyKey: randomUUID(), requestId: randomUUID() }, 'stale_version');
  const logs = JSON.stringify(events);
  assert.equal(events.filter((event) => JSON.stringify(event).includes('focus.review_requested')).length, 1);
  for (const privateValue of [note.body, note.id, note.requestId, note.idempotencyKey, f.member.id, 'Any advice?'])
    assert.ok(!logs.includes(privateValue));
});

test('A concurrent browser resend either follows a single post on the old version or rejects it as stale', async (t) => {
  const f = await setup(t);
  const { note, review, selected } = await submitted(f);
  await f.grant('grantFocusWrite');
  const next = await f.client.run('focuses.updateDraft', {
    ...selected,
    change: { action: 'metadata', title: 'Ready again' },
  });
  const attempt = { ...review, ...note };
  const [response] = await Promise.all([f.leadClient.call(post, attempt), f.submit(next)]);
  const { result } = (await response.json()) as {
    result: { isError?: boolean; structuredContent: Receipt & { code: string; proposedBody: string } };
  };
  if (result.isError) {
    assert.equal(result.structuredContent.code, 'stale_version');
    assert.equal(result.structuredContent.proposedBody, note.body);
    await f.leadClient.error(post, attempt, 'stale_version');
  } else {
    assert.equal(result.structuredContent.created, true);
    assert.deepEqual(await f.leadClient.run(post, attempt), { ...result.structuredContent, created: false });
  }
  const old = await f.memberClient.run<Discussion>(get, selected);
  assert.deepEqual(
    old.notes.map((n) => n.body),
    result.isError ? ['Any advice?'] : ['Any advice?', note.body],
  );
  const current = await f.memberClient.run<Discussion>(get, { id: next.id, version: next.version });
  assert.deepEqual(
    current.notes.map((n) => n.body),
    ['Any advice?'],
  );
});

test('Preview includes the selected lead without enrolling the reviewed member’s account', async (t) => {
  const f = await setup(t, ',review-discussion-mcp=preview,lead-read-mcp=preview');
  const { review, note } = await submitted(f);
  await hidden(f.memberClient);
  const lead = f.leadClient;
  assert.deepEqual(
    (await lead.tools()).filter((tool) => tool.name.startsWith('discussion.')).map((tool) => tool.name),
    [get, post],
  );
  await lead.run(post, { ...note, ...review });
  const current = await lead.run<Discussion>(get, review);
  assert.equal(current.notes[1]?.authorId, f.lead.id);
  assert.equal(current.notes[1]?.body, note.body);
});
