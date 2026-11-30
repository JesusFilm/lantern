import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';
import { coachingFixture } from './coach-test-support.js';
import { resolveFeatureConfig } from './features.js';
import type { WeekRecord } from '../shared/weekly.js';

const carryOverLabel = 'Carry over unfinished goals';

async function weeklyBrowser(t: TestContext, features: string, now: () => Date, timezoneId = 'Pacific/Auckland') {
  const f = await coachingFixture(undefined, resolveFeatureConfig({ LANTERN_FEATURES: features }, 'local'), { now });
  let vite: Awaited<ReturnType<typeof createServer>> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  const cacheDir = join(tmpdir(), 'lantern-weekly-import-' + f.ids.member);
  t.after(async () => {
    await browser?.close();
    await vite?.close();
    await rm(cacheDir, { recursive: true, force: true });
    await f.close();
  });
  vite = await createServer({ cacheDir, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'spa' });
  f.app.use(vite.middlewares);
  browser = await chromium.launch();
  const context = await browser.newContext({ timezoneId });
  await context.clock.setFixedTime(now());
  await context.addCookies([{ name: 'lantern-session', value: 'member', url: f.origin }]);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  return { f, page, context };
}

test('members enter each week’s goals by hand with carry-over turned off', async t => {
  const { f, page } = await weeklyBrowser(t, 'weekly-goal-import=off,weekly-publishing=off', () => new Date('2026-11-25T10:00:00+13:00'));
  const previous = '/api/weeks/2026-11-16', current = '/api/weeks/2026-11-23';
  await f.request('member', previous + '/plans', 'POST', { version: 0, goals: [{ text: 'Last week’s work', links: [] }] });
  const history = await (await f.request('member', previous)).json();
  await page.goto(f.origin + '/?page=week');await page.getByRole('tab', { name: 'Goals', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Weekly goals', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy last week’s goals', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: carryOverLabel, exact: true })).toHaveCount(0);
  await expect(page.getByText(/Saves automatically\.|Daily updates are visible/)).toHaveCount(0);
  const goal = page.getByRole('textbox', { name: 'Weekly goal 1', exact: true });
  await expect(goal).toHaveValue('');
  await goal.fill('Write this week’s plan deliberately');
  await expect.poll(async () => (await (await f.request('member', current)).json()).plans.at(-1)?.goals[0].text).toBe('Write this week’s plan deliberately');
  await page.reload();await page.getByRole('tab', { name: 'Goals', exact: true }).click(); await expect(goal).toHaveValue('Write this week’s plan deliberately');
  await page.getByRole('tab', { name: 'Updates', exact: true }).click();
  await page.getByRole('button', { name: 'Next week', exact: true }).click();await page.getByRole('tab', { name: 'Goals', exact: true }).click();
  await expect(goal).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Copy last week’s goals', exact: true })).toHaveCount(0);
  assert.deepEqual(await (await f.request('member', previous)).json(), history);
  assert.deepEqual((await (await f.request('peer', current)).json()).plans, []);
});

test('the Auckland week starts blank and only unfinished goals carry over when chosen', async t => {
  let now = new Date('2026-11-29T23:59:50+13:00');
  const { f, page, context } = await weeklyBrowser(t, 'weekly-goal-import=on,weekly-publishing=off', () => now, 'Pacific/Honolulu');
  const previous = '/api/weeks/2026-11-23';
  const title = 'Review the guide';
  const finished = 'Publish the announcement';
  const seeded = await f.request('member', previous + '/plans', 'POST', {
    version: 0,
    goals: [
      { text: title, completed: true, visibility: 'private', links: [{ kind: 'issue', label: 'Guide feedback', url: 'https://example.test/guide' }] },
      { text: finished, links: [] },
    ],
  });
  assert.equal(seeded.status, 201);
  const source: WeekRecord = await seeded.json();
  const [review, announcement] = source.plans[0]!.goals;
  assert.equal((await f.request('member', previous + '/updates', 'POST', {
    date: '2026-11-28', planVersion: 1, body: 'Guide reviewed.', goalStatuses: [{ goalId: review!.id, status: 'done' }],
  })).status, 201);
  assert.equal((await f.request('member', previous + '/updates', 'POST', {
    date: '2026-11-29', planVersion: 1, body: 'Feedback reopened the review.',
    goalStatuses: [{ goalId: review!.id, status: 'blocked' }, { goalId: announcement!.id, status: 'done' }],
  })).status, 201);
  await page.goto(f.origin + '/?page=week');
  const action = page.getByRole('button', { name: carryOverLabel, exact: true });
  const goals = page.getByRole('tab', { name: 'Goals', exact: true });
  const first = page.getByRole('textbox', { name: 'Weekly goal 1', exact: true });
  await expect(page.getByRole('region', { name: 'Daily update', exact: true })).toBeVisible();
  await expect(action).toHaveCount(0);
  await goals.click();
  await expect(first).toHaveValue(title);
  await expect(action).toBeEnabled();
  await page.getByRole('button', { name: 'What makes a useful weekly goal?' }).click();
  const help = page.getByRole('dialog', { name: 'What makes a useful weekly goal?' });
  await expect(help).toContainText(/new week starts blank/i);
  await expect(help).toContainText(/goals marked Done stay in last week/i);
  await page.keyboard.press('Escape');
  await action.click();
  await expect(page.getByRole('status')).toContainText(/no unfinished goals to carry over/i);
  await expect(first).toHaveValue(title);

  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await expect(first).toHaveValue('');
  await expect(action).toHaveCount(0);
  now = new Date('2026-11-30T00:01:00+13:00');
  await context.clock.setFixedTime(now);
  await page.evaluate('window.dispatchEvent(new Event("focus"))');
  await expect(action).toBeEnabled();
  await page.goto(f.origin + '/?page=week');
  const sundayNote = page.getByRole('textbox', { name: 'Daily update', exact: true });
  await expect(sundayNote).toHaveValue('Feedback reopened the review.');
  await expect(sundayNote).toBeEditable();
  const blocked = page.getByRole('group', { name: 'Status for ' + title }).getByRole('radio', { name: 'Blocked' });
  await expect(blocked).toBeChecked();
  await expect(blocked).toBeEnabled();
  await goals.click();
  await expect(action).toHaveCount(0);
  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await expect(first).toHaveValue('');
  await action.click();
  await expect(first).toHaveValue(title);
  await expect(page.getByRole('textbox', { name: /^Weekly goal / })).toHaveCount(1);
  await expect(page.getByRole('status')).toContainText(/carried over 1 unfinished goal/i);
  await expect(page.getByRole('heading', { name: 'Completed', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Visibility for goal 1: Only me', exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Work links for goal 1' })).toContainText('Guide feedback');
  await page.reload();
  await goals.click();
  await expect(first).toHaveValue(title);
  await page.getByRole('button', { name: 'Go to this week', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Completed', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Weekly goal 2', exact: true })).toHaveValue(finished);
  await expect(page.getByRole('group', { name: 'Status for ' + finished }).getByRole('radio', { name: 'Done' })).toBeChecked();
  await expect(page.getByRole('group', { name: 'Status for ' + title }).getByRole('radio', { name: 'Blocked' })).toBeChecked();
  await expect(action).toHaveCount(0);
});

test('Monday’s plan and update stay blank when all of last week’s goals are Done', async t => {
  const { f, page } = await weeklyBrowser(t, 'weekly-goal-import=on,weekly-publishing=on', () => new Date('2026-11-30T09:00:00+13:00'));
  const previous = '/api/weeks/2026-11-23';
  const source: WeekRecord = await (await f.request('member', previous + '/plans', 'POST', {
    version: 0, goals: [{ text: 'Send the guide', links: [] }, { text: 'Archive the notes', completed: true, links: [] }],
  })).json();
  assert.equal((await f.request('member', previous + '/drafts', 'POST', {
    date: '2026-11-29', planVersion: 1, body: 'The guide was sent.',
    goalStatuses: [{ goalId: source.plans[0]!.goals[0]!.id, status: 'done' }],
  })).status, 201);
  await page.goto(f.origin + '/?page=week');
  await expect(page.getByRole('textbox', { name: 'Daily update', exact: true })).toHaveValue('');
  await page.getByRole('tab', { name: 'Goals', exact: true }).click();
  const fields = page.getByRole('textbox', { name: /^Weekly goal / });
  await expect(fields).toHaveValue('');
  await page.getByRole('button', { name: carryOverLabel, exact: true }).click();
  await expect(page.getByRole('status')).toContainText(/no unfinished goals to carry over/i);
  await expect(fields).toHaveCount(1);
  await expect(fields).toHaveValue('');
});

for (const publishing of ['on', 'off']) test(`a note written before the first goal survives slow carry-over with publishing ${publishing}`, async t => {
  const { f, page } = await weeklyBrowser(t, 'weekly-goal-import=on,weekly-publishing=' + publishing, () => new Date('2026-11-30T09:00:00+13:00'));
  assert.equal((await f.request('member', '/api/weeks/2026-11-23/plans', 'POST', {
    version: 0, goals: [{ text: 'Follow up on the guide', links: [] }],
  })).status, 201);
  await page.goto(f.origin + '/?page=week');
  const note = page.getByRole('textbox', { name: 'Daily update', exact: true });
  const message = 'I’ve asked for a second review.';
  await note.fill(message);
  await page.getByRole('tab', { name: 'Goals', exact: true }).click();
  const action = page.getByRole('button', { name: carryOverLabel, exact: true });
  await expect(action).toBeEnabled();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/import-last-week', async route => {
    const response = await route.fetch();
    await held;
    if (publishing === 'on') await route.abort('failed');
    else await route.fulfill({ response });
  });
  await action.click();
  try {
    await page.getByRole('tab', { name: 'Updates', exact: true }).click();
    await expect(note).toHaveValue(message);
    await expect(note).toBeDisabled();
  } finally {
    release();
  }
  await expect(page.getByRole('group', { name: 'Status for Follow up on the guide' })).toBeVisible();
  const current = () => f.request('member', '/api/weeks/2026-11-30').then(response => response.json() as Promise<WeekRecord>);
  await expect.poll(async () => {
    const saved = await current();
    return (publishing === 'on' ? saved.drafts : saved.updates)?.[0]?.body;
  }).toBe(message);
  if (publishing === 'on') assert.deepEqual((await current()).updates, []);
  await page.reload();
  await expect(note).toHaveValue(message);
});

test('carry-over protects manual edits and the private update, including a retry after a lost response', async t => {
  const { f, page } = await weeklyBrowser(t, 'weekly-goal-import=on,weekly-publishing=on', () => new Date('2026-11-30T09:00:00+13:00'));
  assert.equal((await f.request('member', '/api/weeks/2026-11-23/plans', 'POST', {
    version: 0, goals: [{ text: 'Follow up on the release', links: [] }],
  })).status, 201);
  await page.goto(f.origin + '/?page=week');
  const goals = page.getByRole('tab', { name: 'Goals', exact: true });
  const updates = page.getByRole('tab', { name: 'Updates', exact: true });
  const action = page.getByRole('button', { name: carryOverLabel, exact: true });
  const first = page.getByRole('textbox', { name: 'Weekly goal 1', exact: true });
  const update = page.getByRole('textbox', { name: 'Daily update', exact: true });
  const title = 'Prepare this week’s demo';
  const note = 'Waiting for the review before sharing.';
  const blocked = page.getByRole('group', { name: 'Status for ' + title, exact: true }).getByRole('radio', { name: 'Blocked', exact: true });

  await goals.click();
  await page.getByRole('group', { name: 'Status for goal 1', exact: true }).getByRole('radio', { name: 'At risk' }).check();
  await expect(action).toBeDisabled();
  await first.fill(title);
  await page.getByRole('button', { name: 'Add goal' }).click();
  await expect(action).toBeDisabled();
  await page.getByRole('textbox', { name: 'Weekly goal 2', exact: true }).fill('Write the release notes');
  const menu = page.getByRole('button', { name: 'Actions for goal 1', exact: true });
  await menu.click();
  await page.getByRole('menuitem', { name: 'Add link' }).click();
  await page.getByRole('button', { name: 'URL', exact: true }).click();
  await page.getByRole('textbox', { name: 'URL', exact: true }).fill('https://example.test/demo');
  await page.getByRole('button', { name: 'Add link', exact: true }).click();
  await expect(action).toBeEnabled();
  await page.reload();
  await goals.click();
  await expect(page.getByRole('button', { name: 'Edit work link 1 for goal 1' })).toContainText('demo');
  await expect(action).toBeEnabled();
  await updates.click();
  await page.route('**/drafts', route => route.fulfill({ status: 503, json: { error: 'Draft save interrupted.' } }));
  await update.fill(note);
  await blocked.check();
  await goals.click();
  await expect(page.getByRole('alert')).toContainText('Draft save interrupted.');
  await expect(action).toBeDisabled();
  await page.unroute('**/drafts');
  await page.getByRole('button', { name: 'Retry saving update' }).click();
  await expect(action).toBeEnabled();

  await page.route('**/import-last-week', async route => {
    await route.fetch();
    await route.abort('failed');
  }, { times: 1 });
  await action.click();
  await expect(page.getByRole('alert')).toContainText(/unfinished goals.*carried over.*try again/i);
  await expect(first).toHaveValue(title);
  const reorder = page.getByRole('button', { name: 'Reorder goal 1', exact: true });
  await expect(reorder).toBeEnabled();

  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/import-last-week', async route => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  }, { times: 1 });
  await action.click();
  try {
    await expect(page.getByRole('status')).toContainText(/carrying over unfinished goals/i);
    await expect(action).toBeDisabled();
    await expect(first).toBeDisabled();
    await expect(blocked).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Add goal' })).toBeDisabled();
    await expect(reorder).toBeDisabled();
    await expect(menu).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Edit work link 1 for goal 1' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Visibility for goal 1: Team' })).toBeDisabled();
    await updates.click();
    await expect(update).toHaveValue(note);
    await expect(update).toBeDisabled();
    await expect(blocked).toBeDisabled();
    await goals.click();
  } finally {
    release();
  }
  await expect(page.getByRole('status')).toContainText(/unfinished goals.*already.*carried over/i);
  await expect(first).toHaveValue(title);
  await expect(page.getByRole('textbox', { name: /^Weekly goal / })).toHaveCount(3);
  await expect(page.getByRole('textbox', { name: 'Weekly goal 2', exact: true })).toHaveValue('Write the release notes');
  await expect(page.getByRole('textbox', { name: 'Weekly goal 3', exact: true })).toHaveValue('Follow up on the release');
  await page.reload();
  await expect(update).toHaveValue(note);
  await expect(blocked).toBeChecked();
  await expect(page.getByRole('group', { name: 'Status for Follow up on the release' }).getByRole('radio', { checked: true })).toHaveCount(0);
  const ring = page.getByRole('progressbar', { name: 'Weekly points' });
  await expect(ring).toHaveAttribute('aria-valuenow', '0');
  await page.getByRole('button', { name: 'Post update', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Update', exact: true })).toBeVisible();
  await expect(ring).toHaveAttribute('aria-valuenow', '5');
  await page.reload();
  await expect(update).toHaveValue(note);
  await expect(blocked).toBeChecked();
});

test('daily edits use the saved plan after a lost carry-over response, with recovery in either tab', async t => {
  const { f, page } = await weeklyBrowser(t, 'weekly-goal-import=on,weekly-publishing=on', () => new Date('2026-11-30T09:00:00+13:00'));
  const current = '/api/weeks/2026-11-30';
  for (const [path, title] of [['/api/weeks/2026-11-23', 'Check the guide'], [current, 'Review the release']] as const) {
    assert.equal((await f.request('member', path + '/plans', 'POST', { version: 0, goals: [{ text: title, links: [] }] })).status, 201);
  }
  await page.goto(f.origin + '/?page=week');
  const goals = page.getByRole('tab', { name: 'Goals', exact: true });
  const updates = page.getByRole('tab', { name: 'Updates', exact: true });
  const note = page.getByRole('textbox', { name: 'Daily update', exact: true });
  const action = page.getByRole('button', { name: carryOverLabel, exact: true });
  await page.route('**/import-last-week', async route => {
    await route.fetch();
    await route.abort('failed');
  });
  await goals.click();
  await action.click();
  await expect(page.getByRole('alert')).toContainText(/try again/i);
  await updates.click();
  const message = 'The review is ready for feedback.';
  const saved = page.waitForResponse(response => response.url().endsWith(current + '/drafts') && response.request().method() === 'POST');
  await note.fill(message);
  const blocked = page.getByRole('group', { name: 'Status for Review the release' }).getByRole('radio', { name: 'Blocked' });
  await blocked.check();
  assert.equal((await saved).status(), 201, 'The daily draft saves against the carried-over plan');
  await expect(page.getByRole('button', { name: 'Post update', exact: true })).toBeEnabled();
  await page.reload();
  await expect(note).toHaveValue(message);
  await expect(blocked).toBeChecked();
  await expect(page.getByRole('group', { name: 'Status for Check the guide' })).toBeVisible();

  await goals.click();
  await page.route('**' + current, route => route.abort('failed'), { times: 1 });
  await action.click();
  const reload = page.getByRole('button', { name: 'Reload saved week', exact: true });
  await expect(reload).toBeVisible();
  await updates.click();
  await expect(reload).toBeVisible();
  await expect(note).toBeDisabled();
  await reload.click();
  await expect(note).toBeEditable();
  await expect(note).toHaveValue(message);
  await expect(blocked).toBeChecked();
});

test('a stale carry-over can reload the changed plan and the goal limit preserves the published update', async t => {
  const now = new Date('2026-11-30T10:00:00+13:00');
  const { f, page, context } = await weeklyBrowser(t, 'weekly-goal-import=on,weekly-publishing=off', () => now);
  await context.clock.install({ time: now });
  const previous = '/api/weeks/2026-11-23', current = '/api/weeks/2026-11-30';
  const source: WeekRecord = await (await f.request('member', previous + '/plans', 'POST', {
    version: 0, goals: Array.from({ length: 5 }, (_, index) => ({ text: 'Rollout check ' + (index + 1), links: [] })),
  })).json();
  const initial: WeekRecord = await (await f.request('member', current + '/plans', 'POST', {
    version: 0, goals: [{ text: 'Keep the release moving', links: [] }],
  })).json();
  const existing = initial.plans[0]!.goals[0]!;
  const before: WeekRecord = await (await f.request('member', current + '/updates', 'POST', {
    planVersion: 1, date: '2026-11-30', body: 'The release is underway.', goalStatuses: [{ goalId: existing.id, status: 'on-track' }],
  })).json();
  await page.goto(f.origin + '/?page=week');
  const update = page.getByRole('textbox', { name: 'Daily update', exact: true });
  await expect(update).toHaveValue('The release is underway.');
  await page.getByRole('tab', { name: 'Goals', exact: true }).click();
  const action = page.getByRole('button', { name: carryOverLabel, exact: true });
  await expect(action).toBeEnabled();
  const otherWindow = Array.from({ length: 4 }, (_, index) => ({ text: 'Manual goal ' + (index + 1), links: [] }));
  assert.equal((await f.request('member', current + '/plans', 'POST', { version: 1, goals: [existing, ...otherWindow] })).status, 201);

  await action.click();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText(/plan changed/i);
  const reload = alert.getByRole('button', { name: 'Reload saved week', exact: true });
  await expect(reload).toBeVisible();
  await reload.click();
  const fields = page.getByRole('textbox', { name: /^Weekly goal / });
  await expect(fields).toHaveCount(5);
  await expect(fields.last()).toHaveValue('Manual goal 4');
  await action.click();
  await expect(fields).toHaveCount(10);
  await expect(fields.last()).toHaveValue('Rollout check 5');
  await expect(page.getByRole('status')).toContainText(/carried over 5 unfinished goals/i);
  await expect(page.getByRole('radio', { name: 'On track', checked: true })).toHaveCount(1);

  assert.equal((await f.request('member', previous + '/plans', 'POST', {
    version: 1, goals: [...source.plans[0]!.goals, { text: 'Another carry-over', links: [] }],
  })).status, 201);
  await action.click();
  await expect(alert).toContainText(/10 goals/);
  await expect(fields).toHaveCount(10);
  await expect(fields.first()).toHaveValue('Keep the release moving');
  await context.clock.fastForward(1500);
  await page.getByRole('tab', { name: 'Updates', exact: true }).click();
  await expect(update).toHaveValue('The release is underway.');
  const after: WeekRecord = await (await f.request('member', current)).json();
  assert.deepEqual(after.updates, before.updates, 'Carry-over keeps the original published snapshot');
});
