import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import type { PositionFocus } from '../shared/focus.js';
import { findLinkedAccount } from './delegated-account.js';
import { resolveFeatureConfig } from './features.js';
import { memberAccess, memberConsent } from './member-focus-mcp.js';
import { departmentId, fixture, mcpRequest, rpc } from './mcp-test-support.js';

interface RpcResult<T> {
  result: { isError?: boolean; structuredContent: T };
}
const read = 'lantern:focus:read';
const write = 'lantern:focus:write';
const author = read + ' ' + write;
const period = { title: 'First thoughts', start: '2030-01-01', end: '2030-12-31' };
const creation = () => ({ ...period, requestId: randomUUID() });

async function draftFixture(t: TestContext, features = '') {
  const f = await fixture('stage', {
    LANTERN_FEATURES: 'owner-api=on,member-focus-mcp=on' + features,
    LANTERN_ADMIN_API_OWNER_EMAILS: 'owner@example.test',
    LANTERN_PREVIEW_EMAILS: 'owner@example.test',
  });
  t.after(f.close);
  async function connection(sub: string, scope: string) {
    const Authorization = 'Bearer ' + (await f.sign({ sub, scope }));
    const request = (method: string, params?: object) =>
      f.request('/mcp', mcpRequest(rpc(method, params), { Authorization }));
    const call = (name: string, args: object = {}) => request('tools/call', { name, arguments: args });
    return {
      call,
      async tools() {
        const body = (await (await request('tools/list')).json()) as {
          result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] };
        };
        return body.result.tools;
      },
      async run<T = PositionFocus>(name: string, args: object = {}): Promise<T> {
        const response = await call(name, args);
        const body = (await response.json()) as RpcResult<T>;
        assert.ok(response.ok && body.result && !body.result.isError, JSON.stringify(body));
        return body.result.structuredContent;
      },
      async error(name: string, args: object, code: string) {
        const body = (await (await call(name, args)).json()) as RpcResult<{ code: string }>;
        assert.equal(body.result?.isError, true, JSON.stringify(body));
        assert.equal(body.result.structuredContent.code, code);
      },
    };
  }
  const leadCookie = await f.signIn('owner');
  const cookie = await f.signIn('member');
  const admin = await connection('owner', 'lantern:admin');
  const account = (email: string) => admin.run<{ id: string }>('accounts.find', { email });
  const member = await account('member@example.test');
  const lead = await account('owner@example.test');
  await f.db.admin.query(
    "INSERT INTO memberships(user_id,department_id,role) VALUES($1,$3,'member'),($2,$3,'career-lead')",
    [member.id, lead.id, departmentId],
  );
  const grant = (capability: string, id = member.id) => admin.run('agentAccess.' + capability, { id });
  await grant('grantFocusRead');
  const client = await connection('member', author);
  const browser = (path: string, body: object, method = 'POST', Cookie = cookie) =>
    f.request(path, {
      method,
      headers: { Cookie, Origin: f.appOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { ...f, admin, member, lead, client, connection, grant, browser, cookie, leadCookie };
}

test('Draft MCP create needs both permissions and makes one incomplete draft across concurrent retries', async (t) => {
  const { client, grant, connection, admin } = await draftFixture(t);
  const args = creation();
  const unavailable = async (c: typeof client) => {
    assert.ok(!(await c.tools()).some((tool) => tool.name === 'focuses.createDraft'));
    assert.deepEqual(await (await c.call('focuses.createDraft', args)).json(), {
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32602, message: 'Unknown MCP tool.' },
    });
  };
  await unavailable(client);
  await grant('grantFocusWrite');
  await unavailable(admin);
  await unavailable(await connection('member', read));
  assert.equal((await (await connection('member', write)).call('focuses.createDraft', args)).status, 403);
  assert.equal(
    (await client.tools()).find((tool) => tool.name === 'focuses.createDraft')?.annotations.readOnlyHint,
    false,
  );
  await client.error('focuses.createDraft', { ...args, userId: randomUUID() }, 'invalid_input');
  await client.error('focuses.createDraft', { ...args, end: '2020-01-01' }, 'invalid_input');
  const create = () => client.run('focuses.createDraft', args);
  const [draft, replay] = await Promise.all([create(), create()]);
  assert.equal(draft.id, replay.id);
  assert.deepEqual(draft, await client.run('focuses.get', { id: draft.id }));
  assert.equal(draft.version, 1);
  assert.equal(draft.status, 'draft');
  assert.equal(draft.latestRequestedVersion, null);
  assert.deepEqual(draft.sections, []);
  assert.equal(draft.title, period.title);
  await client.error('focuses.createDraft', { ...args, title: 'changed' }, 'request_conflict');
  const second = await client.run('focuses.createDraft', creation());
  assert.notEqual(second.id, draft.id);
  assert.equal((await client.run<{ focuses: unknown[] }>('focuses.list')).focuses.length, 2);
  await grant('revokeFocusWrite');
  await unavailable(client);
  await grant('grantFocusWrite');
  await grant('revokeFocusRead');
  assert.equal((await client.call('focuses.createDraft', args)).status, 403);
});

test('Revocation between discovery and execution takes precedence over malformed member arguments', async (t) => {
  const { db, grant } = await draftFixture(t);
  await grant('grantFocusWrite');
  const access = await memberAccess(
    db.runtime,
    'member',
    await findLinkedAccount(db.runtime, 'member'),
    resolveFeatureConfig({}, 'stage'),
    memberConsent([read, write]),
  );
  assert.ok(access);
  await assert.rejects(access.run('focuses.get', null), { code: 'invalid_input' });
  await assert.rejects(access.run('focuses.createDraft', null), { code: 'invalid_input' });
  await grant('revokeFocusRead');
  await assert.rejects(access.run('focuses.get', null), { status: 403, code: 'focus_access_required' });
  await assert.rejects(access.run('focuses.createDraft', null), { status: 403, code: 'draft_access_required' });
});

const selection = ({ id, version }: PositionFocus) => ({ id, version });
const edit = (focus: PositionFocus, change: object) => ({ ...selection(focus), change });

test('Prepare my draft edits an existing draft, rejects a stale number after a browser save and preserves unrelated content', async (t) => {
  const { grant, client, browser, leadCookie } = await draftFixture(t);
  await grant('grantFocusWrite');
  const direction = await browser(
    '/api/department/direction',
    {
      mission: 'Serve',
      version: 0,
      initiatives: [{ name: 'Start here', description: 'Support newcomers', archived: false }],
    },
    'PUT',
    leadCookie,
  );
  assert.equal(direction.status, 200);
  const { initiatives } = (await direction.json()) as { initiatives: { id: string }[] };
  const alignment = { initiatives: [{ id: initiatives[0]!.id }], other: false };
  const response = await browser('/api/focuses', {
    ...period,
    sections: [{ kind: 'leadership', objective: 'Mentor', goals: ['Keep   this.'], alignment }],
    goalDateChanges: [{ section: 0, goal: 0, targetDate: '2032-04-30' }],
  });
  assert.equal(response.status, 201);
  const { id } = (await response.json()) as PositionFocus;
  const get = () => client.run('focuses.get', { id });
  const first = await get();
  const update = (focus: PositionFocus, change: object) => client.run('focuses.updateDraft', edit(focus, change));
  const renamed = await update(first, {
    action: 'metadata',
    title: 'Plan',
    start: '2030-03-01',
    end: '2030-06-30',
  });
  assert.equal(renamed.title, 'Plan');
  assert.equal(renamed.start, '2030-03-01');
  assert.equal(renamed.end, '2030-06-30');
  const added = await update(renamed, { action: 'addObjective', objective: 'Try', kind: 'personal-development' });
  const revised = await update(added, {
    action: 'editObjective',
    objectiveNumber: 2,
    objective: 'Try a workshop',
    kind: 'normal',
  });
  const one = await update(revised, {
    action: 'addGoal',
    objectiveNumber: 2,
    wording: 'Invite participants',
    targetDate: '2031-02-28',
  });
  const two = await update(one, { action: 'addGoal', objectiveNumber: 2, wording: 'Run it', targetDate: null });
  const intent = { action: 'editGoal', objectiveNumber: 2, goalNumber: 1, wording: 'Invite three participants' };
  await client.error('focuses.updateDraft', edit(two, { ...intent, wording: ' RUN   it ' }), 'invalid_input');
  await client.error('focuses.updateDraft', edit(two, { ...intent, targetDate: '2001-04-30' }), 'invalid_input');
  await client.error('focuses.updateDraft', edit(two, { ...intent, goalNumber: 0 }), 'invalid_input');
  const browserSave = await browser(
    '/api/focuses/' + id,
    {
      title: 'From browser',
      start: two.start,
      end: two.end,
      version: two.version,
      sections: [
        { kind: 'leadership', objective: 'Mentor', goals: ['Keep   this.'], alignment },
        { kind: 'normal', objective: 'Try a workshop', goals: ['Contact partners', 'Run it'] },
      ],
      targetMoves: [
        { from: [0, 0], to: [0, 0] },
        { from: [1, 0], to: [1, 0] },
        { from: [1, 1], to: [1, 1] },
      ],
    },
    'PUT',
  );
  assert.equal(browserSave.status, 200);
  await client.error('focuses.updateDraft', edit(two, intent), 'stale_version');
  const refreshed = await get();
  assert.equal(refreshed.sections[1]?.goals[0], 'Contact partners');
  const result = await update(refreshed, { ...intent, wording: 'Contact three partners' });
  assert.deepEqual(result, await get());
  assert.equal(result.title, 'From browser');
  assert.deepEqual(result.sections[0], first.sections[0]);
  assert.deepEqual(result.sections[1]?.goals, ['Contact three partners', 'Run it']);
  assert.deepEqual(result.sections[1]?.goalTargetDates, [
    { goal: 0, targetDate: '2031-02-28' },
    { goal: 1, targetDate: null },
  ]);
  assert.equal(result.latestRequestedVersion, null);
});

type Preview = {
  id: string;
  version: number;
  previewId: string;
  confirmationRequired: boolean;
  removals: object[];
};
const confirm = (args: object, preview: Preview) => ({
  ...args,
  confirmation: { previewId: preview.previewId, confirmed: true },
});
const objectives = [
  { kind: 'normal', objective: 'Improve', goals: ['First', 'Second'] },
  { kind: 'leadership', objective: 'Coach', goals: ['Discuss', 'Reflect'] },
];
async function twoObjectives(f: Awaited<ReturnType<typeof draftFixture>>) {
  await f.grant('grantFocusWrite');
  const response = await f.browser('/api/focuses', {
    ...period,
    sections: objectives,
    goalDateChanges: [
      { section: 0, goal: 0, targetDate: null },
      { section: 0, goal: 1, targetDate: '2030-12-30' },
      { section: 1, goal: 0, targetDate: null },
      { section: 1, goal: 1, targetDate: null },
    ],
  });
  assert.equal(response.status, 201);
  const { id } = (await response.json()) as PositionFocus;
  const get = () => f.client.run('focuses.get', { id });
  return { get, initial: await get() };
}

test('Draft MCP removal is previewed, cancellable and bound to the exact target and version across concurrent confirmations', async (t) => {
  const f = await draftFixture(t);
  const { client } = f;
  const { get, initial } = await twoObjectives(f);
  const goal = edit(initial, { action: 'removeGoal', objectiveNumber: 1, goalNumber: 1 });
  const whole = { action: 'removeObjective', objectiveNumber: 2 };
  const update = 'focuses.updateDraft';
  await client.error(
    update,
    { ...goal, confirmation: { confirmed: true, previewId: randomUUID() } },
    'invalid_preview',
  );
  const preview = await client.run<Preview>(update, goal);
  assert.equal(preview.confirmationRequired, true);
  assert.deepEqual(preview.removals, [
    { objectiveNumber: 1, objective: 'Improve', goalNumber: 1, wording: 'First' },
  ]);
  await client.error(update, confirm(edit(initial, whole), preview), 'invalid_preview');
  await client.run('focuses.cancelRemoval', { ...selection(initial), previewId: preview.previewId });
  await client.error(update, confirm(goal, preview), 'invalid_preview');
  assert.deepEqual(await get(), initial);
  const fresh = await client.run<Preview>(update, goal);
  const race = await Promise.all(
    [1, 2].map(
      async () =>
        ((await (await client.call(update, confirm(goal, fresh))).json()) as RpcResult<{ code?: string }>).result
          .structuredContent,
    ),
  );
  assert.deepEqual(race.map((r) => r.code ?? 'success').sort(), ['stale_version', 'success']);
  const saved = await get();
  assert.deepEqual(saved.sections[0]?.goals, ['Second']);
  assert.deepEqual(saved.sections[0]?.goalTargetDates, [{ goal: 0, targetDate: '2030-12-30' }]);
  assert.deepEqual(saved.sections[1], initial.sections[1]);
  const removeObjective = edit(saved, whole);
  const group = await client.run<Preview>(update, removeObjective);
  assert.deepEqual(group.removals, [{ objectiveNumber: 2, objective: 'Coach', goals: ['Discuss', 'Reflect'] }]);
  const changed = await client.run(update, edit(saved, { action: 'metadata', title: 'Later' }));
  await client.error(update, confirm(removeObjective, group), 'stale_version');
  await client.error(update, confirm(edit(changed, whole), group), 'invalid_preview');
  const selected = edit(changed, whole);
  const again = await client.run<Preview>(update, selected);
  const done = await client.run(update, confirm(selected, again));
  assert.deepEqual(done.sections, [saved.sections[0]]);
  await client.error(update, confirm(selected, again), 'stale_version');
  assert.deepEqual(await get(), done);
});

test('A full save that cannot pass content checks never replaces a valid removal preview', async (t) => {
  const f = await draftFixture(t);
  const { get, initial } = await twoObjectives(f);
  const update = 'focuses.updateDraft';
  const valid = edit(initial, { action: 'removeObjective', objectiveNumber: 2 });
  const preview = await f.client.run<Preview>(update, valid);
  for (const change of [
    { start: '2020-01-01', end: '2020-12-31', sections: [{ objectiveNumber: 1 }] },
    { sections: [{ objectiveNumber: 1, goals: [{ goalNumber: 1 }, { goalNumber: 2, wording: 'First' }] }] },
    { sections: [{ objectiveNumber: 1, alignment: { other: false, initiatives: [{ id: randomUUID() }] } }] },
  ]) {
    await f.client.error(update, edit(initial, { action: 'replace', ...change }), 'invalid_input');
    assert.deepEqual(await get(), initial);
  }
  const saved = await f.client.run(update, confirm(valid, preview));
  assert.deepEqual(saved.sections, [initial.sections[0]]);
});

test('Draft MCP full save previews every omitted source and commits all or nothing after a storage failure', async (t) => {
  const f = await draftFixture(t);
  const { client, db } = f;
  const { get, initial } = await twoObjectives(f);
  const update = 'focuses.updateDraft';
  const change = {
    action: 'replace',
    title: 'Shorter',
    sections: [
      { objectiveNumber: 1, goals: [{ goalNumber: 2, wording: 'Still second' }] },
      { kind: 'personal-development', objective: 'Learn', goals: [] },
    ],
  };
  const args = edit(initial, change);
  const preview = await client.run<Preview>(update, args);
  assert.deepEqual(preview.removals, [
    { objectiveNumber: 1, objective: 'Improve', goalNumber: 1, wording: 'First' },
    { objectiveNumber: 2, objective: 'Coach', goals: ['Discuss', 'Reflect'] },
  ]);
  assert.deepEqual(await get(), initial);
  await client.error(update, confirm(edit(initial, { ...change, title: 'Another' }), preview), 'invalid_preview');
  await client.error(
    update,
    edit(initial, { ...change, sections: [{ objectiveNumber: 1 }, { objectiveNumber: 1 }] }),
    'invalid_input',
  );
  await client.error(
    update,
    edit(initial, {
      ...change,
      sections: [{ objectiveNumber: 1, goals: [{ goalNumber: 1 }, { goalNumber: 1 }] }],
    }),
    'invalid_input',
  );
  await db.migration.query(
    "ALTER TABLE position_focuses ADD CONSTRAINT synthetic_failure CHECK(title <> 'Shorter')",
  );
  const confirmed = confirm(args, preview);
  assert.equal((await client.call(update, confirmed)).status, 503);
  assert.deepEqual(await get(), initial);
  await db.migration.query('ALTER TABLE position_focuses DROP CONSTRAINT synthetic_failure');
  const saved = await client.run(update, confirmed);
  assert.equal(saved.title, 'Shorter');
  assert.deepEqual(saved.sections[0]?.goals, ['Still second']);
  assert.deepEqual(saved.sections[0]?.goalTargetDates, [{ goal: 0, targetDate: '2030-12-30' }]);
  assert.equal(saved.sections[1]?.objective, 'Learn');
  assert.deepEqual(await get(), saved);
  await client.error(update, confirmed, 'stale_version');
});

test('Draft MCP authoring gives a career lead access only to their own active-department draft and never confirmed work', async (t) => {
  const f = await draftFixture(t);
  const { get, initial } = await twoObjectives(f);
  const { client, lead, grant, member, browser, leadCookie, db } = f;
  await grant('grantFocusRead', lead.id);
  await grant('grantFocusWrite', lead.id);
  const leadClient = await f.connection('owner', author);
  const own = await leadClient.run('focuses.createDraft', creation());
  const update = 'focuses.updateDraft';
  const change = { action: 'metadata', title: 'Changed by lead' };
  assert.equal((await leadClient.run(update, edit(own, change))).title, change.title);
  const path = '/api/department/members/' + member.id + '/focuses/' + initial.id;
  assert.equal((await f.request(path, { headers: { Cookie: leadCookie } })).status, 200);
  for (const operation of [
    change,
    { action: 'removeObjective', objectiveNumber: 1 },
    { action: 'replace', sections: [] },
  ]) {
    await leadClient.error(update, edit(initial, operation), 'focus_not_found');
  }
  await client.error(update, edit(own, change), 'focus_not_found');
  await client.error(update, { ...edit(initial, change), departmentId, userId: lead.id }, 'invalid_input');
  assert.deepEqual(await get(), initial);
  const remove = edit(initial, { action: 'removeGoal', objectiveNumber: 1, goalNumber: 1 });
  const preview = await client.run<Preview>(update, remove);
  assert.equal(
    (await browser('/api/coach/focuses/' + initial.id + '/request', { version: initial.version })).status,
    200,
  );
  assert.equal((await browser(path + '/confirm', { version: initial.version }, 'POST', leadCookie)).status, 200);
  await client.error(update, confirm(remove, preview), 'confirmed');
  const locked = await get();
  await client.error(update, edit(locked, change), 'confirmed');
  assert.equal(locked.status, 'confirmed');
  const request = creation();
  const before = await client.run('focuses.createDraft', request);
  const next = randomUUID();
  await db.admin.query("INSERT INTO departments(id,name) VALUES ($1,'Next')", [next]);
  await db.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [member.id]);
  assert.equal((await client.call(update, edit(before, change))).status, 403);
  await db.admin.query('UPDATE memberships SET department_id=$1, deleted_at=NULL WHERE user_id=$2', [
    next,
    member.id,
  ]);
  await client.error(update, edit(before, change), 'focus_not_found');
  await client.error('focuses.createDraft', request, 'request_conflict');
  assert.deepEqual(await client.run('focuses.list'), { focuses: [] });
  await db.admin.query('UPDATE users SET suspended_at=now() WHERE id=$1', [member.id]);
  assert.equal((await client.call('focuses.createDraft', creation())).status, 403);
});

test('Draft MCP preview excludes a member from writes even with grants and consent', async (t) => {
  const { client, grant } = await draftFixture(t, ',member-draft-mcp=preview');
  await grant('grantFocusWrite');
  assert.deepEqual(
    (await client.tools()).map((tool) => tool.name),
    ['focuses.list', 'focuses.get'],
  );
  assert.equal(
    ((await (await client.call('focuses.createDraft', creation())).json()) as { error: { code: number } }).error
      .code,
    -32602,
  );
});

test('Draft MCP concurrent appends and lost responses cannot duplicate content or submit a draft', async (t) => {
  const f = await draftFixture(t, ',smart-goal-target-date=off');
  const { client, grant, db } = f;
  await grant('grantFocusWrite');
  const input = creation();
  await db.migration.query('ALTER TABLE draft_creation_keys ADD CONSTRAINT synthetic_failure CHECK(false)');
  assert.equal((await client.call('focuses.createDraft', input)).status, 503);
  assert.deepEqual(await client.run('focuses.list'), { focuses: [] });
  await db.migration.query('ALTER TABLE draft_creation_keys DROP CONSTRAINT synthetic_failure');
  const draft = await client.run('focuses.createDraft', input);
  const update = 'focuses.updateDraft';
  const objective = await client.run(
    update,
    edit(draft, { action: 'addObjective', kind: 'normal', objective: 'Start' }),
  );
  const append = { action: 'addGoal', objectiveNumber: 1, wording: 'A' };
  await client.error(update, edit(objective, { ...append, targetDate: null }), 'invalid_input');
  const args = edit(objective, append);
  await Promise.all([client.call(update, args), client.call(update, args)]);
  await client.error(update, args, 'stale_version');
  const saved = await client.run('focuses.createDraft', input);
  assert.equal(saved.version, 3);
  assert.deepEqual(saved.sections[0]?.goals, ['A']);
  assert.equal(saved.latestRequestedVersion, null);
});

test('Draft MCP keeps initiative IDs and follows ordinary snapshot rules on a department rename', async (t) => {
  const { browser, leadCookie, grant, client } = await draftFixture(t);
  await grant('grantFocusWrite');
  const put = (version: number, initiative: object) =>
    browser(
      '/api/department/direction',
      { version, mission: 'Serve', initiatives: [{ archived: false, description: 'Help', ...initiative }] },
      'PUT',
      leadCookie,
    );
  const direction = await put(0, { name: 'Prior' });
  const { initiatives } = (await direction.json()) as { initiatives: { id: string }[] };
  const id = initiatives[0]!.id;
  const initial = await client.run('focuses.createDraft', creation());
  const add = {
    action: 'addObjective',
    kind: 'normal',
    objective: 'Learn',
    alignment: { other: false, initiatives: [{ id }] },
  };
  const saved = await client.run('focuses.updateDraft', edit(initial, add));
  assert.equal((await put(1, { id, name: 'Renamed' })).status, 200);
  const revised = await client.run('focuses.updateDraft', edit(saved, { action: 'metadata', title: 'Next' }));
  assert.deepEqual(revised.sections[0]?.alignment?.initiatives, [{ id, name: 'Renamed' }]);
  assert.equal((await put(2, { id, name: 'Renamed', archived: true })).status, 200);
  await client.error('focuses.updateDraft', edit(revised, add), 'invalid_input');
  const kept = await client.run('focuses.updateDraft', edit(revised, { action: 'metadata', title: 'Last' }));
  assert.deepEqual(kept.sections, revised.sections);
});

test('Prepare my draft in Chromium invalidates a removal preview and shows only the confirmed change after reload', async (t) => {
  const f = await draftFixture(t);
  const { get, initial } = await twoObjectives(f);
  const update = 'focuses.updateDraft';
  const remove = { action: 'removeGoal', objectiveNumber: 1, goalNumber: 1 };
  const before = edit(initial, remove);
  const pending = await f.client.run<Preview>(update, before);
  const { chromium, expect } = await import('@playwright/test');
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, ws: false } });
  t.after(() => vite.close());
  await vite.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(20000);
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const response = await f.request(url.pathname + url.search, {
      method: request.method(),
      headers: { Cookie: f.cookie, Origin: f.appOrigin, 'Content-Type': 'application/json' },
      body: request.postData() ?? undefined,
    });
    await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
  });
  await page.goto(vite.resolvedUrls!.local[0]! + '?focus=' + initial.id);
  await page.getByRole('button', { name: 'Edit title & dates', exact: true }).click();
  await page.getByLabel('Document title').fill('Keep the browser title');
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'PUT' && r.url().endsWith('/api/focuses/' + initial.id),
  );
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  assert.equal((await saved).status(), 200);
  await f.client.error(update, confirm(before, pending), 'stale_version');
  const current = await get();
  assert.equal(current.title, 'Keep the browser title');
  assert.deepEqual(current.sections, initial.sections);
  const refreshed = edit(current, remove);
  const preview = await f.client.run<Preview>(update, refreshed);
  await f.client.run(update, confirm(refreshed, preview));
  await page.reload();
  await expect(page.getByText('Second', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('First', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Reflect', { exact: true }).first()).toBeVisible();
});
