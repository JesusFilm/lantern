import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WeekRecord } from '../shared/weekly.js';
import { coachingFixture } from './coach-test-support.js';
import { resolveFeatureConfig } from './features.js';

const previous = '/api/weeks/2026-11-23';
const current = '/api/weeks/2026-11-30';
const importPath = current + '/import-last-week';
const monday = new Date('2026-11-30T00:01:00+13:00');
const goal = (text: string) => ({ text, links: [] });

test('on Monday a member carries over only unfinished and reopened work with fresh progress', async t => {
  let now = new Date('2026-11-29T23:59:00+13:00');
  const f = await coachingFixture(undefined, resolveFeatureConfig({}, 'local'), { now: () => now });
  t.after(() => f.close());
  const link = { kind: 'other', label: 'Test plan', url: 'https://example.test/test-plan' };
  const content = { text: 'Verify the weekly plan', description: 'Include the mobile layout.', visibility: 'private', links: [link] };
  await f.request('member', previous + '/plans', 'POST', { version: 0, goals: [goal('Retired goal')] });
  const source = await (await f.request('member', previous + '/plans', 'POST', {
    version: 1, goals: [{ ...content, completed: true }, goal('Discuss the results'),
      goal('Finished on Sunday'), { ...goal('Previously checked off'), completed: true }],
  })).json() as WeekRecord;
  const sourceGoals = source.plans[1]!.goals;
  const draft = await (await f.request('member', previous + '/drafts', 'POST', {
    date: '2026-11-29', body: 'Sunday summary', planVersion: 2,
    goalStatuses: [{ goalId: sourceGoals[0]!.id, status: 'blocked' }, { goalId: sourceGoals[2]!.id, status: 'done' }],
  })).json() as WeekRecord;
  const history = await (await f.request('member', previous + '/publish', 'POST', { draftId: draft.drafts![0]!.id })).json() as WeekRecord;
  assert.equal(history.updates[0]!.points, 5);
  now = monday;
  const target = await (await f.request('member', current + '/plans', 'POST', {
    version: 0, goals: [goal('Already planned for Monday')],
  })).json() as WeekRecord;
  const response = await f.request('member', importPath, 'POST', { version: 1 });
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.outcome, 'imported');
  assert.equal(result.imported, 2);
  const record: WeekRecord = result.record;
  const imported = record.plans[1]!.goals;
  assert.deepEqual(imported.map(item => item.text), ['Already planned for Monday', content.text, 'Discuss the results']);
  assert.deepEqual(record.plans[0], target.plans[0]);
  assert.deepEqual(imported[0], target.plans[0]!.goals[0]);
  assert.equal(imported[2]!.text, 'Discuss the results');
  const { id, completed, ...fields } = imported[1]!;
  assert.deepEqual(fields, content);
  assert.equal(!!completed, false);
  assert.ok(id && !sourceGoals.some(sourceGoal => sourceGoal.id === id));
  assert.deepEqual(record.updates, []);
  assert.deepEqual(record.drafts ?? [], []);
  assert.deepEqual(await (await f.request('member', current)).json(), record);
  assert.deepEqual(await (await f.request('member', previous)).json(), history);
});

test('concurrent imports and retries after editing or removing a copy add each source goal once', async t => {
  const f = await coachingFixture(undefined, undefined, { now: () => monday });
  t.after(() => f.close());
  await f.request('member', previous + '/plans', 'POST', { version: 0, goals: [goal('Repeat one'), goal('Repeat two')] });
  const importGoals = (version: number) => f.request('member', importPath, 'POST', { version });
  const simultaneous = await Promise.all([importGoals(0), importGoals(0)]);
  assert.deepEqual(simultaneous.map(response => response.status).sort(), [200, 201]);
  const record = await (await f.request('member', current)).json() as WeekRecord;
  assert.equal(record.plans.length, 1);
  const [first, second] = record.plans[0]!.goals;
  assert.notEqual(first!.id, second!.id);
  const edited = await (await f.request('member', current + '/plans', 'POST', {
    version: 1, goals: [{ ...first, text: 'Monday revision' }],
  })).json();
  for (const version of [0, 2]) {
    const retry = await importGoals(version);
    assert.equal(retry.status, 200);
    assert.deepEqual(await retry.json(), { record: edited, imported: 0, outcome: 'already-imported' });
  }
});

test('matching manual entries use one slot and over-limit or stale imports leave the plan intact', async t => {
  const f = await coachingFixture(undefined, undefined, { now: () => monday });
  t.after(() => f.close());
  const shared = goal('Prepare the agenda');
  const detailed = { ...shared, description: 'For the review meeting' };
  await f.request('member', previous + '/plans', 'POST', {
    version: 0, goals: [shared, detailed, ...Array.from({ length: 5 }, (_, i) => goal('Review item ' + i))],
  });
  const existing = await (await f.request('member', current + '/plans', 'POST', {
    version: 0, goals: [{ ...shared, description: '', visibility: 'team' }, ...Array.from({ length: 4 }, (_, i) => goal('Monday item ' + i))],
  })).json() as WeekRecord;
  const overLimit = await f.request('member', importPath, 'POST', { version: 1 });
  assert.equal(overLimit.status, 400);
  assert.match((await overLimit.json()).error, /10 goals/);
  assert.deepEqual(await (await f.request('member', current)).json(), existing);
  const revised = await (await f.request('member', current + '/plans', 'POST', {
    version: 1, goals: existing.plans[0]!.goals.slice(0, 4),
  })).json() as WeekRecord;
  assert.equal((await f.request('member', importPath, 'POST', { version: 1 })).status, 409);
  assert.deepEqual(await (await f.request('member', current)).json(), revised);
  const response = await f.request('member', importPath, 'POST', { version: 2 });
  assert.equal(response.status, 201);
  const { record, imported } = await response.json();
  assert.equal(imported, 6);
  assert.equal(record.plans[2].goals.length, 10);
  assert.deepEqual(record.plans[2].goals.slice(0, 4), revised.plans[1]!.goals);
  assert.equal(record.plans[2].goals[4].description, detailed.description);
});

test('the import destination changes at Auckland midnight and reads the immediately preceding calendar week only', async t => {
  let now = new Date('2027-01-03T23:59:59+13:00');
  const f = await coachingFixture(undefined, undefined, { now: () => now });
  t.after(() => f.close());
  const sundayWeek = '/api/weeks/2026-12-28';
  const mondayWeek = '/api/weeks/2027-01-04';
  const importInto = (url: string) => f.request('member', url + '/import-last-week', 'POST', { version: 0 });
  await f.request('member', '/api/weeks/2026-12-14/plans', 'POST', { version: 0, goals: [goal('Too far back')] });
  await f.request('peer', '/api/weeks/2026-12-21/plans', 'POST', { version: 0, goals: [goal('Peer only')] });
  await f.request('outsider', '/api/weeks/2026-12-21/plans', 'POST', { version: 0, goals: [goal('Another department')] });
  const empty = await importInto(sundayWeek);
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), {
    outcome: 'empty', imported: 0, record: { week: '2026-12-28', plans: [], updates: [] },
  });
  await f.request('member', sundayWeek + '/plans', 'POST', { version: 0, goals: [goal('New year prep')] });
  assert.equal((await importInto(mondayWeek)).status, 400);
  now = new Date('2027-01-04T00:00:00+13:00');
  assert.equal((await importInto(sundayWeek)).status, 400);
  assert.equal((await importInto(mondayWeek)).status, 201);
  const result = await (await f.request('member', mondayWeek)).json() as WeekRecord;
  assert.deepEqual(result.plans[0]!.goals.map(goal => goal.text), ['New year prep']);
});

test('import keeps private focus links private and respects the switch for creating specific targets', async t => {
  const config = resolveFeatureConfig({}, 'local');
  const states = new Map(config.states);
  const f = await coachingFixture(undefined, { ...config, states }, { now: () => monday });
  t.after(() => f.close());
  const created = await (await f.request('member', '/api/focuses', 'POST', {
    title: 'Release coverage', start: '2026-01-01', end: '2026-12-31',
    sections: [{ kind: 'normal', objective: 'Check the new flow', goals: ['Run the rehearsal'] }],
  })).json();
  await f.request('member', '/api/coach/focuses/' + created.id + '/request', 'POST', { version: created.version });
  const { focus } = await (await f.request('lead', '/api/coach/focuses/' + created.id + '/confirm', 'POST', { version: created.version })).json();
  const link = { kind: 'focus', focusId: focus.id, target: { version: focus.version, section: 0, goal: 0 } };
  const previousPlan = await (await f.request('member', previous + '/plans', 'POST', {
    version: 0, goals: [{ text: 'Do the rehearsal', visibility: 'private', links: [link] }],
  })).json() as WeekRecord;
  states.set('weekly-goal-privacy', 'off');
  states.set('weekly-focus-links', 'off');
  const attempt = () => f.request('member', importPath, 'POST', { version: 0 });
  assert.equal((await attempt()).status, 400);
  assert.deepEqual((await (await f.request('member', current)).json()).plans, []);
  states.set('weekly-focus-links', 'on');
  const saved = await attempt();
  assert.equal(saved.status, 201);
  const imported = (await saved.json()).record.plans[0].goals[0];
  assert.equal(imported.visibility, 'private');
  assert.deepEqual(imported.links, previousPlan.plans[0]!.goals[0]!.links);
  const team = await (await f.request('lead', '/api/team-updates?week=2026-11-30')).json();
  assert.deepEqual(team.members.find((m: { id: string }) => m.id === f.ids.member).goals, []);
});

test('the feature is session-scoped, validates the request and requires active membership', async t => {
  const config = resolveFeatureConfig({ LANTERN_FEATURES: 'weekly-goal-import=preview', LANTERN_PREVIEW_EMAILS: 'member@example.test' }, 'local');
  const f = await coachingFixture(undefined, config, { now: () => monday });
  t.after(() => f.close());
  await f.request('member', previous + '/plans', 'POST', { version: 0, goals: [goal('Member plan')] });
  assert.equal((await f.request('missing', importPath, 'POST', { version: 0 })).status, 401);
  for (const other of ['peer', 'lead', 'outsider'])
    assert.equal((await f.request(other, importPath, 'POST', { version: 0 })).status, 404);
  for (const invalid of [{}, { version: -1 }, { version: 0.5 }, { version: '0' },
    { version: 0, userId: f.ids.peer }, { version: 0, departmentId: 'other' }, { version: 0, sourceWeek: '2026-11-16' }])
    assert.equal((await f.request('member', importPath, 'POST', invalid)).status, 400);
  assert.equal((await f.request('member', '/api/weeks/2026-11-29/import-last-week', 'POST', { version: 0 })).status, 400);
  assert.deepEqual((await (await f.request('member', current)).json()).plans, []);
  await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [f.ids.member]);
  assert.equal((await f.request('member', importPath, 'POST', { version: 0 })).status, 403);
});

test('matching focus links are recognized after their display title changes', async t => {
  const f = await coachingFixture(undefined, undefined, { now: () => monday });
  t.after(() => f.close());
  const draft = { title: 'Draft title', start: '2026-11-01', end: '2026-12-31', sections: [] };
  const focus = await (await f.request('member', '/api/focuses', 'POST', draft)).json();
  const linked = { text: 'Plan the review', links: [{ kind: 'focus', focusId: focus.id }] };
  assert.equal((await f.request('member', previous + '/plans', 'POST', { version: 0, goals: [linked] })).status, 201);
  assert.equal((await f.request('member', '/api/focuses/' + focus.id, 'PUT', { ...draft, version: focus.version, title: 'New title' })).status, 200);
  const currentRecord = await (await f.request('member', current + '/plans', 'POST', { version: 0, goals: [linked] })).json() as WeekRecord;
  assert.deepEqual(currentRecord.plans[0]!.goals[0]!.links, [{ ...linked.links[0], title: 'New title' }]);
  const result = await f.request('member', importPath, 'POST', { version: 1 });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { outcome: 'already-imported', imported: 0, record: currentRecord });
});

test('import keeps Monday’s private draft publishable while preserving its last posted update', async t => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({}, 'local'), { now: () => monday });
  t.after(() => f.close());
  const source = await (await f.request('member', previous + '/plans', 'POST', { version: 0, goals: [goal('First source goal')] })).json() as WeekRecord;
  const target = await (await f.request('member', current + '/plans', 'POST', { version: 0, goals: [goal('Monday task')] })).json() as WeekRecord;
  const goalId = target.plans[0]!.goals[0]!.id;
  const saveDraft = async (body: string) => (await (await f.request('member', current + '/drafts', 'POST', {
    date: '2026-11-30', body, planVersion: 1, goalStatuses: [{ goalId, status: 'at-risk' }],
  })).json() as WeekRecord).drafts![0]!;
  const publish = (draftId: string) => f.request('member', current + '/publish', 'POST', { draftId });
  const posted = await (await publish((await saveDraft('Already shared')).id)).json() as WeekRecord;
  const privateDraft = await saveDraft('Review this before sharing');
  const { record } = await (await f.request('member', importPath, 'POST', { version: 1 })).json() as { record: WeekRecord };
  assert.deepEqual(record.updates, posted.updates);
  const draft = record.drafts![0]!;
  assert.equal(draft.body, privateDraft.body);
  assert.deepEqual(draft.goalStatuses, privateDraft.goalStatuses);
  assert.equal(draft.planVersion, 2);
  assert.notEqual(draft.id, privateDraft.id);
  assert.equal((await publish(privateDraft.id)).status, 404);
  const response = await publish(draft.id);
  assert.equal(response.status, 201);
  const published = await response.json() as WeekRecord;
  assert.equal(published.updates[0]!.body, privateDraft.body);
  assert.equal(published.updates[0]!.postedAt, posted.updates[0]!.postedAt);
  await f.request('member', previous + '/plans', 'POST', { version: 1, goals: [...source.plans[0]!.goals, goal('Second source goal')] });
  const again = await (await f.request('member', importPath, 'POST', { version: 2 })).json();
  assert.equal(again.imported, 1);
  assert.deepEqual(again.record.drafts, published.drafts);
  assert.deepEqual(again.record.updates, published.updates);
});

test('a fully finished week is a no-op and a later private reopening carries only that goal into the last slot', async t => {
  let now = new Date('2026-11-27T12:00:00+13:00');
  const config = resolveFeatureConfig({}, 'local');
  const states = new Map(config.states);
  const f = await coachingFixture(undefined, { ...config, states }, { now: () => now });
  t.after(() => f.close());
  const source = await (await f.request('member', previous + '/plans', 'POST', {
    version: 0, goals: [goal('Completed on Friday'), goal('Reopened on Sunday')],
  })).json() as WeekRecord;
  const [first, second] = source.plans[0]!.goals;
  const friday = await (await f.request('member', previous + '/drafts', 'POST', {
    date: '2026-11-27', planVersion: 1, body: 'Finished both', goalStatuses: [first!, second!].map(goal => ({ goalId: goal.id, status: 'done' })),
  })).json() as WeekRecord;
  assert.equal((await f.request('member', previous + '/publish', 'POST', { draftId: friday.drafts![0]!.id })).status, 201);
  now = monday;
  const target = await (await f.request('member', current + '/plans', 'POST', {
    version: 0, goals: Array.from({ length: 9 }, (_, i) => goal('Monday goal ' + i)),
  })).json() as WeekRecord;
  const carryOver = () => f.request('member', importPath, 'POST', { version: 1 });
  const expected = { record: target, imported: 0, outcome: 'empty' };
  assert.deepEqual(await (await carryOver()).json(), expected);
  const sunday = await f.request('member', previous + '/drafts', 'POST', {
    date: '2026-11-29', planVersion: 1, body: '', goalStatuses: [{ goalId: second!.id, status: 'at-risk' }],
  });
  assert.equal(sunday.status, 201);
  // The owner's last saved status still applies after a publishing-flag change.
  states.set('weekly-publishing', 'off');
  const result = await (await carryOver()).json();
  assert.equal(result.imported, 1);
  assert.equal(result.record.plans[1].goals.length, 10);
  assert.equal(result.record.plans[1].goals[9].text, 'Reopened on Sunday');
  assert.deepEqual(result.record.updates, []);
  assert.deepEqual(result.record.drafts ?? [], []);
});

test('a manually matched goal stays private after an edit and stays removed on a later retry', async t => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({}, 'local'), { now: () => monday });
  t.after(() => f.close());
  const agenda = goal('Prepare the agenda');
  await f.request('member', previous + '/plans', 'POST', {
    version: 0, goals: [agenda, agenda, goal('Follow up')],
  });
  const save = async (version: number, goals: unknown[]) => {
    const response = await f.request('member', current + '/plans', 'POST', { version, goals });
    assert.equal(response.status, 201);
    return await response.json() as WeekRecord;
  };
  await save(0, [agenda]);
  const carryOver = (version: number) => f.request('member', importPath, 'POST', { version });
  const first = await (await carryOver(1)).json();
  assert.equal(first.imported, 2);
  const [manual, ...others] = (first.record as WeekRecord).plans.at(-1)!.goals;
  const privatePlan = await save(2, [{ ...manual, visibility: 'private' }, ...others]);
  const retry = await carryOver(3);
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), { record: privatePlan, outcome: 'already-imported', imported: 0 });
  const removed = await save(3, others);
  assert.deepEqual(await (await carryOver(4)).json(), { record: removed, outcome: 'already-imported', imported: 0 });
});

test('carry-over keeps an already stale daily draft subject to review before publishing', async t => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({}, 'local'), { now: () => monday });
  t.after(() => f.close());
  await f.request('member', previous + '/plans', 'POST', { version: 0, goals: [goal('Carry me')] });
  const first = await (await f.request('member', current + '/plans', 'POST', { version: 0, goals: [goal('Original task')] })).json() as WeekRecord;
  const task = first.plans[0]!.goals[0]!;
  const saved = await (await f.request('member', current + '/drafts', 'POST', {
    date: '2026-11-30', body: 'Finished the original task', planVersion: 1, goalStatuses: [{ goalId: task.id, status: 'done' }],
  })).json() as WeekRecord;
  const renamed = await f.request('member', current + '/plans', 'POST', { version: 1, goals: [{ ...task, text: 'Different task' }] });
  assert.equal(renamed.status, 201);
  const draftId = saved.drafts![0]!.id;
  const publish = () => f.request('member', current + '/publish', 'POST', { draftId });
  assert.equal((await publish()).status, 409);
  const carry = await f.request('member', importPath, 'POST', { version: 2 });
  assert.equal(carry.status, 201);
  const { record } = await carry.json();
  assert.deepEqual(record.drafts, saved.drafts);
  assert.deepEqual(record.updates, []);
  assert.equal((await publish()).status, 409);
});

test('the first manual match is bound to its source even when identical titles later share private visibility', async t => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({}, 'local'), { now: () => monday });
  t.after(() => f.close());
  const agenda = goal('Agenda');
  const agendas = [{ ...agenda, visibility: 'team' }, { ...agenda, visibility: 'private' }];
  await f.request('member', previous + '/plans', 'POST', { version: 0, goals: agendas });
  const save = async (version: number, goals: unknown[]) => {
    const response = await f.request('member', current + '/plans', 'POST', { version, goals });
    assert.equal(response.status, 201);
    return await response.json() as WeekRecord;
  };
  const initial = await save(0, agendas);
  const carry = (version: number) => f.request('member', importPath, 'POST', { version });
  assert.deepEqual(await (await carry(1)).json(), { record: initial, imported: 0, outcome: 'already-imported' });
  const madePrivate = await save(1, initial.plans[0]!.goals.map(item => ({ ...item, visibility: 'private' })));
  const retry = await carry(2);
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), { record: madePrivate, imported: 0, outcome: 'already-imported' });
  const team = await (await f.request('peer', '/api/team-updates?week=2026-11-30')).json();
  assert.deepEqual(team.members.find((member: { id: string }) => member.id === f.ids.member).goals, []);
});

test('a manual goal removed before the first carry-over does not consume the source', async t => {
  const f = await coachingFixture(undefined, undefined, { now: () => monday });
  t.after(() => f.close());
  const match = goal('Prepare a review');
  await f.request('member', previous + '/plans', 'POST', { version: 0, goals: [match] });
  const first = await (await f.request('member', current + '/plans', 'POST', { version: 0, goals: [match, goal('Keep the meeting')] })).json() as WeekRecord;
  await f.request('member', current + '/plans', 'POST', { version: 1, goals: [first.plans[0]!.goals[1]] });
  const response = await f.request('member', importPath, 'POST', { version: 2 });
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.imported, 1);
  assert.deepEqual(result.record.plans.at(-1).goals.map((g: { text: string }) => g.text), ['Keep the meeting', match.text]);
});

for (const publishing of [false, true]) test(`carry-over uses each goal’s last explicit same-day status with private drafts ${publishing ? 'on' : 'off'}`, async t => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({ LANTERN_FEATURES: 'weekly-publishing=' + (publishing ? 'on' : 'off') }, 'local'), { now: () => monday });
  t.after(() => f.close());
  const saved = await (await f.request('member', previous + '/plans', 'POST', {
    version: 0, goals: [goal('Finished'), { ...goal('Reopened'), completed: true }, goal('Late addition')],
  })).json() as WeekRecord;
  const [finished, reopened, late] = saved.plans[0]!.goals;
  const save = (goalStatuses: unknown[]) => f.request('member', previous + (publishing ? '/drafts' : '/updates'), 'POST', {
    date: '2026-11-29', planVersion: 1, body: 'Sunday', goalStatuses,
  });
  assert.equal((await save([{ goalId: finished!.id, status: 'done' }, { goalId: reopened!.id, status: 'blocked' }])).status, 201);
  assert.equal((await save([{ goalId: late!.id, status: 'at-risk' }])).status, 201);
  const archived = await (await f.request('member', previous)).json();
  assert.deepEqual(archived.finalGoalStatuses, { [finished!.id]: 'done', [reopened!.id]: 'blocked', [late!.id]: 'at-risk' });
  const carry = await f.request('member', importPath, 'POST', { version: 0 });
  assert.equal(carry.status, 201);
  const result = await carry.json();
  assert.deepEqual(result.record.plans[0].goals.map((g: { text: string }) => g.text), ['Reopened', 'Late addition']);
  assert.deepEqual(result.record.drafts ?? [], []);
  assert.deepEqual(result.record.updates, []);
});

test('a failed match write rolls back the Monday plan and permits a clean retry', async t => {
  const f = await coachingFixture(undefined, undefined, { now: () => monday });
  t.after(() => f.close());
  await f.request('member', previous + '/plans', 'POST', { version: 0, goals: [goal('Carry once')] });
  const before = await (await f.request('member', current)).json();
  await f.migration.query(`CREATE FUNCTION reject_test_match() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic match failure'; END $$;
    CREATE TRIGGER reject_test_match BEFORE INSERT ON weekly_goal_carryovers FOR EACH ROW EXECUTE FUNCTION reject_test_match()`);
  const carry = () => f.request('member', importPath, 'POST', { version: 0 });
  assert.equal((await carry()).status, 503);
  assert.deepEqual(await (await f.request('member', current)).json(), before);
  assert.equal((await f.runtime.query('SELECT source_goal_id FROM weekly_goal_carryovers')).rowCount, 0);
  await f.migration.query('DROP TRIGGER reject_test_match ON weekly_goal_carryovers');
  assert.equal((await carry()).status, 201);
  assert.equal((await carry()).status, 200);
  assert.equal((await f.runtime.query('SELECT source_goal_id FROM weekly_goal_carryovers')).rowCount, 1);
});
