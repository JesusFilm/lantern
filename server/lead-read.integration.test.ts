import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import type { FocusMember, PositionFocus } from '../shared/focus.js';
import { draftFixture, period, workspacePage, author } from './member-test-support.js';
import { memberAccess, memberConsent } from './member-focus-mcp.js';
import { findLinkedAccount } from './delegated-account.js';
import { resolveFeatureConfig } from './features.js';
import { revokeEmail } from './admission.js';
import { departmentId } from './mcp-test-support.js';

const scope = 'lantern:lead:read';
const find = 'lead.findMembers';
const list = 'lead.listFocuses';
const get = 'lead.getFocus';
type Matches = { members: FocusMember[] };

async function discussion(t: TestContext, features = '') {
  const f = await draftFixture(t, features);
  await f.grant('grantLeadRead', f.lead.id);
  const lead = await f.connection('owner', scope);
  return { ...f, leadClient: lead, selected: { memberId: f.member.id } };
}

test('Discuss the focus resolves matching active department members without guessing or browsing drafts', async (t) => {
  const f = await discussion(t);
  await f.signIn('other');
  const other = await f.admin.run<{ id: string }>('accounts.find', { email: 'other@example.test' });
  await f.db.admin.query("INSERT INTO memberships(user_id,department_id,role) VALUES($1,$2,'member')", [
    other.id,
    departmentId,
  ]);
  await f.db.admin.query("UPDATE users SET name='Alex Lee' WHERE id IN ($1,$2)", [f.member.id, other.id]);
  const lead = f.leadClient;
  const matches = [
    { id: f.member.id, name: 'Alex Lee', email: 'member@example.test' },
    { id: other.id, name: 'Alex Lee', email: 'other@example.test' },
  ];
  assert.deepEqual(await lead.run<Matches>(find, { name: 'alex lee' }), { members: matches });
  assert.deepEqual(await lead.run<Matches>(find, { email: ' MEMBER@example.test ' }), { members: [matches[0]] });
  assert.deepEqual(await lead.run<Matches>(find, { name: 'Alex%' }), { members: [] });
  for (const args of [
    {},
    { name: ' ' },
    { email: 3 },
    { name: 'Alex Lee', email: 'other@example.test' },
    { departmentId },
    { name: 'Alex Lee', role: 'career-lead' },
  ])
    await lead.error(find, args, 'invalid_input');
  await f.db.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [other.id]);
  assert.deepEqual(await lead.run<Matches>(find, { name: 'Alex Lee' }), { members: [matches[0]] });
  await f.db.admin.query('UPDATE users SET suspended_at=now() WHERE id=$1', [f.member.id]);
  assert.deepEqual(await lead.run<Matches>(find, { name: 'Alex Lee' }), { members: [] });
});

type Discussion = Awaited<ReturnType<typeof discussion>>;
async function save(f: Discussion, cookie = f.cookie) {
  const response = await f.browser(
    '/api/focuses',
    {
      ...period,
      sections: [
        { kind: 'normal', objective: 'Support readers', goals: ['Ask three readers'] },
        { kind: 'personal-development', objective: 'Learn', goals: ['Attend class'] },
      ],
      goalDateChanges: [
        { section: 0, goal: 0, targetDate: '2030-10-12' },
        { section: 1, goal: 0, targetDate: null },
      ],
    },
    'POST',
    cookie,
  );
  assert.equal(response.status, 201);
  return (await response.json()) as PositionFocus;
}
async function submit(f: Discussion, { id, version }: PositionFocus, cookie = f.cookie) {
  const response = await f.browser(
    '/api/coach/focuses/' + id + '/request',
    { version, note: 'Private discussion text' },
    'POST',
    cookie,
  );
  assert.equal(response.status, 200);
}
async function edit(f: Discussion, { id, version }: PositionFocus) {
  return f.client.run('focuses.updateDraft', {
    id,
    version,
    change: {
      action: 'replace',
      title: 'Unsent title',
      start: '2030-03-01',
      end: '2030-11-29',
      sections: [
        {
          objectiveNumber: 1,
          objective: 'Unsent objective',
          goals: [{ goalNumber: 1, wording: 'Unsent goal', targetDate: '2030-09-20' }],
        },
        { objectiveNumber: 2 },
      ],
    },
  });
}
const activity = async (f: Discussion) =>
  (await f.request('/api/review-activity', { headers: { Cookie: f.leadCookie } })).json();

test('Only submitted titles, periods and versions identify matching focuses, even with newer edits', async (t) => {
  const f = await discussion(t);
  const lead = f.leadClient;
  await f.grant('grantFocusWrite');
  let first = await save(f);
  for (let i = 1; i < 15; i++) {
    first = await f.client.run('focuses.updateDraft', {
      id: first.id,
      version: i,
      change: { action: 'metadata', title: i === 14 ? period.title : 'Before review ' + i },
    });
  }
  assert.equal(first.version, 15);
  const second = await save(f);
  await save(f);
  const choices = () => lead.run<{ focuses: { id: string }[] }>(list, f.selected);
  assert.deepEqual(await choices(), { focuses: [] });
  await submit(f, first);
  await submit(f, second);
  assert.equal((await edit(f, first)).version, 16);
  const open = await lead.call(get, { ...f.selected, id: first.id, version: 15 });
  const text = await open.text();
  assert.match(text, /Ask three readers/);
  assert.doesNotMatch(text, /Unsent (title|objective|goal)|2030-03-01|2030-11-29|2030-09-20/);
  assert.deepEqual(await lead.run(find, { name: 'Unsent title' }), { members: [] });
  const result = (await choices()).focuses;
  assert.deepEqual(
    result.find((x) => x.id === first.id),
    {
      ...period,
      id: first.id,
      status: 'review_requested',
      latestRequestedVersion: 15,
      submittedVersions: [15],
      newerUnsentChanges: true,
      confirmedAt: null,
    },
  );
  assert.deepEqual(
    result.find((x) => x.id === second.id),
    {
      ...period,
      id: second.id,
      status: 'review_requested',
      latestRequestedVersion: 1,
      submittedVersions: [1],
      newerUnsentChanges: false,
      confirmedAt: null,
    },
  );
  assert.equal(result.length, 2);
  await lead.error(list, { ...f.selected, title: 'Unsent title' }, 'invalid_input');
  await lead.error(list, { memberId: randomUUID() }, 'focus_not_found');
});

type Detail = Pick<PositionFocus, 'id' | 'title' | 'start' | 'end' | 'sections' | 'version' | 'confirmedAt'> & {
  status: 'review_requested' | 'superseded' | 'confirmed';
  latestRequestedVersion: number;
  newerUnsentChanges: boolean;
};

test('Open the pinned submission without reading a checkpoint or discussion, acknowledging activity or substituting later versions', async (t) => {
  const f = await discussion(t);
  const lead = f.leadClient;
  assert.deepEqual(
    (await lead.tools()).map((tool) => [tool.name, tool.annotations.readOnlyHint]),
    [
      [find, true],
      [list, true],
      [get, true],
    ],
  );
  const original = await save(f);
  const { id, version } = original;
  const selected = { ...f.selected, id, version };
  await lead.error(get, selected, 'focus_not_found');
  await f.db.runtime.query('INSERT INTO coach_checkpoints(focus_id,document) VALUES($1,$2)', [
    id,
    { context: 'Private coaching' },
  ]);
  await submit(f, original);
  await f.grant('grantFocusWrite');
  const next = await edit(f, original);
  const before = await activity(f);
  assert.match(JSON.stringify(before), /"unreadRequest":true,"unreadNotes":1/);
  const open = () => lead.run<Detail>(get, selected);
  const saved = {
    ...period,
    id,
    sections: original.sections,
    version,
    status: 'review_requested',
    latestRequestedVersion: version,
    newerUnsentChanges: true,
    confirmedAt: null,
  };
  assert.deepEqual(await open(), saved);
  for (const input of [
    { ...selected, version: next.version },
    { ...selected, id: randomUUID() },
    { ...selected, memberId: f.lead.id },
  ]) {
    const response = await (await lead.call(get, input)).text();
    assert.match(response, /focus_not_found/);
    assert.doesNotMatch(response, /Private|Unsent|readers|First thoughts/);
  }
  for (const input of [
    { ...selected, version: 0 },
    { ...selected, version: '1' },
    { ...selected, version: 2 ** 32 },
    { ...selected, owner: f.lead.id },
    { id, version },
    f.selected,
  ])
    await lead.error(get, input, 'invalid_input');
  assert.deepEqual(await activity(f), before);
  assert.equal(f.coachCalls(), 0);
  await submit(f, next);
  assert.deepEqual(await open(), {
    ...saved,
    status: 'superseded',
    newerUnsentChanges: false,
    latestRequestedVersion: next.version,
  });
  const latest = () => lead.run<Detail>(get, { ...selected, version: next.version });
  const resubmitted = await latest();
  assert.equal(resubmitted.title, 'Unsent title');
  assert.equal(resubmitted.sections[0]?.goals[0], 'Unsent goal');
  assert.equal(resubmitted.status, 'review_requested');
  assert.equal(
    (
      await f.browser(
        '/api/department/members/' + f.member.id + '/focuses/' + id + '/confirm',
        { version: next.version },
        'POST',
        f.leadCookie,
      )
    ).status,
    200,
  );
  const locked = await latest();
  assert.ok(locked.confirmedAt);
  assert.deepEqual(locked, { ...resubmitted, status: 'confirmed', confirmedAt: locked.confirmedAt });
  assert.deepEqual(await open(), {
    ...saved,
    status: 'superseded',
    newerUnsentChanges: false,
    latestRequestedVersion: next.version,
  });
  const choices = await lead.run<{ focuses: Detail[] }>(list, f.selected);
  assert.equal(choices.focuses[0]?.newerUnsentChanges, false);
  assert.equal(choices.focuses[0]?.status, 'confirmed');
  await lead.error(get, { ...selected, version: next.version + 1 }, 'focus_not_found');
});

test('A lead can review their own submission and edit their own draft without gaining another author’s permissions', async (t) => {
  const f = await discussion(t);
  const own = await save(f, f.leadCookie);
  const member = await save(f);
  await submit(f, member);
  await submit(f, own, f.leadCookie);
  for (const grant of ['grantFocusRead', 'grantFocusWrite', 'grantReviewRequest']) await f.grant(grant, f.lead.id);
  const personal = await f.connection('owner', author + ' lantern:review:request');
  const mixed = await f.connection('owner', scope + ' ' + author + ' lantern:review:request');
  for (const client of [personal, f.admin]) {
    assert.equal(
      (await client.tools()).some((tool) => tool.name.startsWith('lead.')),
      false,
    );
    assert.match(await (await client.call(list, f.selected)).text(), /Unknown MCP tool/);
  }
  assert.equal((await mixed.run<Detail>(get, { ...f.selected, id: member.id, version: 1 })).title, member.title);
  const target = { id: member.id, version: member.version };
  await mixed.error('focuses.get', { id: member.id }, 'focus_not_found');
  await mixed.error('focuses.requestReview', target, 'focus_not_found');
  for (const change of [
    { action: 'editGoal', objectiveNumber: 1, goalNumber: 1, wording: 'Other' },
    { action: 'replace', sections: [{ objectiveNumber: 1, objective: 'Rewritten' }] },
  ])
    await mixed.error('focuses.updateDraft', { ...target, change }, 'focus_not_found');
  assert.deepEqual(
    (await mixed.run<{ focuses: { id: string }[] }>('focuses.list')).focuses.map((x) => x.id),
    [own.id],
  );
  const edited = await personal.run('focuses.updateDraft', {
    id: own.id,
    version: 1,
    change: { action: 'metadata', title: 'Only mine' },
  });
  assert.equal(edited.title, 'Only mine');
  const snapshot = await f.leadClient.run<Detail>(get, { memberId: f.lead.id, id: own.id, version: 1 });
  assert.equal(snapshot.title, period.title);
  assert.equal(snapshot.newerUnsentChanges, true);
  assert.equal((await f.client.run('focuses.get', { id: member.id })).version, member.version);
});

test('Each call rechecks the same token for role, approval, membership, grant and active department', async (t) => {
  const f = await discussion(t);
  const member = await save(f);
  await submit(f, member);
  const args = { ...f.selected, id: member.id, version: 1 };
  const lead = f.leadClient;
  const cached = await memberAccess(
    f.db.runtime,
    'owner',
    await findLinkedAccount(f.db.runtime, 'owner'),
    resolveFeatureConfig({}, 'stage'),
    memberConsent([scope]),
  );
  assert.ok(cached);
  const denied = async () => {
    for (const action of [find, list, get] as const) {
      assert.equal((await lead.call(action, args)).status, 403);
      await assert.rejects(cached.run(action, args), { code: 'lead_access_required', status: 403 });
    }
  };
  await f.grant('grantLeadRead');
  const peer = await f.connection('member', scope);
  assert.equal((await peer.call(get, args)).status, 403);
  await f.grant('revokeLeadRead', f.lead.id);
  await denied();
  await f.grant('grantLeadRead', f.lead.id);
  assert.equal((await lead.run<Detail>(get, args)).id, member.id);
  const sql = f.db.admin;
  await sql.query("UPDATE memberships SET role='member' WHERE user_id=$1", [f.lead.id]);
  await denied();
  await sql.query("UPDATE memberships SET role='career-lead' WHERE user_id=$1", [f.lead.id]);
  await sql.query('UPDATE departments SET deleted_at=now() WHERE id=$1', [departmentId]);
  await denied();
  await sql.query('UPDATE departments SET deleted_at=NULL WHERE id=$1', [departmentId]);
  await sql.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [f.lead.id]);
  await denied();
  await sql.query('UPDATE memberships SET deleted_at=NULL WHERE user_id=$1', [f.lead.id]);
  await revokeEmail(sql, 'owner@example.test');
  await denied();
});

test('Neither a former member nor an active member in another department exposes snapshots or membership', async (t) => {
  const f = await discussion(t);
  const saved = await save(f);
  await submit(f, saved);
  const sql = f.db.admin;
  const lead = f.leadClient;
  const selected = { ...f.selected, id: saved.id, version: 1 };
  const hidden = async () => {
    assert.deepEqual(await lead.run(find, { email: 'member@example.test' }), { members: [] });
    await lead.error(list, f.selected, 'focus_not_found');
    await lead.error(get, selected, 'focus_not_found');
  };
  await sql.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [f.member.id]);
  await hidden();
  const other = randomUUID();
  await sql.query("INSERT INTO departments(id,name) VALUES($1,'Other')", [other]);
  await sql.query('UPDATE memberships SET deleted_at=NULL, department_id=$1 WHERE user_id=$2', [other, f.member.id]);
  await hidden();
  await sql.query('UPDATE memberships SET department_id=$1 WHERE user_id=$2', [other, f.lead.id]);
  assert.deepEqual(await lead.run(list, f.selected), { focuses: [] });
  await lead.error(get, selected, 'focus_not_found');
  const current = await save(f);
  await submit(f, current);
  assert.equal((await lead.run<Detail>(get, { ...selected, id: current.id })).id, current.id);
  await revokeEmail(sql, 'member@example.test');
  await hidden();
});

test('Lead flag controls execution and discovery separately from other member permissions', async (t) => {
  for (const state of ['off', 'preview']) {
    const f = await draftFixture(t, ',lead-read-mcp=' + state);
    await f.db.migration.query('INSERT INTO lead_read_grants(account_id,granted_by) VALUES($1,$1)', [f.lead.id]);
    await f.grant('grantFocusRead', f.lead.id);
    const dual = await f.connection('owner', scope + ' lantern:focus:read');
    const onlyLead = await f.connection('owner', scope);
    assert.deepEqual(
      (await dual.tools()).map((x) => x.name),
      state === 'off' ? ['focuses.list', 'focuses.get'] : [find, list, get, 'focuses.list', 'focuses.get'],
    );
    assert.equal((await onlyLead.call(list, { memberId: f.member.id })).status, state === 'off' ? 403 : 200);
    if (state === 'off')
      assert.match(await (await dual.call(list, { memberId: f.member.id })).text(), /Unknown MCP tool/);
    const report = await f.admin.run<{ agentAccess: { leadRead: boolean } }>('accounts.find', {
      email: 'owner@example.test',
    });
    assert.equal(report.agentAccess.leadRead, true);
  }
});

test('Discuss the focus agrees with the browser’s submitted draft without opening the unread request', async (t) => {
  const f = await discussion(t);
  const saved = await save(f);
  await submit(f, saved);
  await f.grant('grantFocusWrite');
  await edit(f, saved);
  const snapshot = await f.leadClient.run<Detail>(get, { ...f.selected, id: saved.id, version: saved.version });
  assert.equal(snapshot.newerUnsentChanges, true);
  assert.match(JSON.stringify(await activity(f)), /unreadRequest":true/);
  const { page, expect } = await workspacePage(t, f, f.leadCookie, '?page=reviews');
  await page.getByRole('button', { name: 'Review focus', exact: true }).click();
  await expect(page.getByText('Draft ' + snapshot.version, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(snapshot.sections[0]!.goals[0]!, { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Newer saved changes have not been sent')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm focus', exact: true })).toBeDisabled();
  await expect.poll(() => activity(f)).toEqual({ items: [] });
  await page.unrouteAll({ behavior: 'wait' });
  await page.close();
});

test('Lead consent is independent, including on preview exclusion and on existing clients with multiple read options', async (t) => {
  const f = await discussion(t, ',lead-read-mcp=preview');
  const missing = await f.connection('owner', 'openid');
  const challenge = await missing.call(find, { email: 'owner@example.test' });
  assert.equal(challenge.status, 403);
  assert.match(challenge.headers.get('www-authenticate')!, /scope="lantern:lead:read"/);
  await f.grant('grantFocusRead', f.lead.id);
  const choice = await missing.call(find);
  assert.doesNotMatch(choice.headers.get('www-authenticate')!, / scope="/);
  assert.match(await choice.text(), /lantern:lead:read/);
  await f.grant('grantLeadRead');
  await f.db.admin.query("UPDATE memberships SET role='member' WHERE user_id=$1", [f.lead.id]);
  await f.db.admin.query("UPDATE memberships SET role='career-lead' WHERE user_id=$1", [f.member.id]);
  const excluded = await f.connection('member', scope);
  assert.equal((await excluded.call(find, { email: 'owner@example.test' })).status, 403);
  const mixed = await f.connection('member', scope + ' lantern:focus:read');
  assert.deepEqual(
    (await mixed.tools()).map((tool) => tool.name),
    ['focuses.list', 'focuses.get'],
  );
});

test('An MCP credential cannot fall back to the session-only member, focus or coach endpoints', async (t) => {
  const f = await discussion(t);
  const saved = await save(f);
  const headers = { Authorization: 'Bearer ' + (await f.sign({ scope })) };
  const path = '/api/department/members/' + f.member.id + '/focuses';
  for (const route of [
    path,
    path + '/' + saved.id,
    '/api/coach/focuses/' + saved.id,
    '/api/coach/focuses?view=lead',
    '/api/focuses/' + saved.id,
  ]) {
    const result = await f.request(route, { headers });
    assert.ok([401, 403, 404].includes(result.status), route);
    assert.doesNotMatch(await result.text(), /First thoughts|Support readers/);
  }
});

test('A separately granted non-owner lead sees only submissions in their department and no legacy agreement without a request', async (t) => {
  const f = await discussion(t);
  const foreign = await save(f);
  await submit(f, foreign);
  await f.signIn('other');
  const other = await f.admin.run<{ id: string }>('accounts.find', { email: 'other@example.test' });
  const department = randomUUID();
  const sql = f.db.admin;
  await sql.query("INSERT INTO departments(id,name) VALUES($1,'Synthetic department B')", [department]);
  await sql.query("INSERT INTO memberships(user_id,department_id,role) VALUES($1,$2,'career-lead')", [
    other.id,
    department,
  ]);
  const secondLead = await f.connection('other', scope);
  const select = { ...f.selected, id: foreign.id, version: foreign.version };
  assert.equal((await secondLead.call(get, select)).status, 403);
  await f.grant('grantLeadRead', other.id);
  const listTool = (await secondLead.tools()).find((tool) => tool.name === list);
  assert.match(listTool!.description, /excludes legacy agreements without a review request/i);
  await secondLead.error(get, select, 'focus_not_found');
  assert.deepEqual(await secondLead.run(find, { email: 'member@example.test' }), { members: [] });
  await sql.query('UPDATE memberships SET department_id=$1 WHERE user_id=$2', [department, f.member.id]);
  await secondLead.error(get, select, 'focus_not_found');
  const agreed = await save(f);
  // Historical agreements could be confirmed without a request. Model that legacy record in the isolated fixture.
  await f.db.migration.query(
    `INSERT INTO position_focuses(id,user_id,department_id,title,period_start,period_end,sections,version,status,confirmed_at,confirmed_by)
    SELECT gen_random_uuid(),user_id,department_id,'Legacy agreement',period_start,period_end,sections,1,'confirmed',now(),$2
    FROM position_focuses WHERE id=$1`,
    [agreed.id, other.id],
  );
  assert.deepEqual(await secondLead.run(list, f.selected), { focuses: [] });
  await submit(f, agreed);
  const ownDepartment = { ...f.selected, id: agreed.id, version: agreed.version };
  assert.equal((await secondLead.run<Detail>(get, ownDepartment)).id, agreed.id);
  await f.leadClient.error(get, ownDepartment, 'focus_not_found');
  await sql.query('UPDATE users SET suspended_at=now() WHERE id=$1', [other.id]);
  assert.equal((await secondLead.call(get, ownDepartment)).status, 403);
});
