import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';
import { coachingFixture, draft } from './coach-test-support.js';
import type { GitHubConnection } from './github.js';
import { resolveFeatureConfig } from './features.js';
import type { WeekRecord } from '../shared/weekly.js';

const path = '/api/weeks/2026-11-16';

async function recoveryWeek(t: TestContext, publishing: 'on' | 'off' = 'on') {
  const now = new Date('2026-11-19T10:00:00+13:00');
  const features = resolveFeatureConfig({ LANTERN_FEATURES: 'weekly-goal-recovery=on,weekly-publishing=' + publishing }, 'local');
  const f = await coachingFixture(undefined, features, { now: () => now });
  const vite = await createServer({ server: { middlewareMode: { server: f.server }, hmr: { server: f.server } }, appType: 'spa' });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); await vite.close(); await f.close(); });
  const context = await browser.newContext({ timezoneId: 'Pacific/Auckland' });
  await context.clock.setFixedTime(now);
  await context.addCookies([{ name: 'lantern-session', value: 'member', url: f.origin }]);
  async function openGoals() {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(f.origin + '/?page=week&week=2026-11-16&view=goals');
    await expect(page.getByRole('textbox', { name: 'Weekly goal 1', exact: true })).toBeVisible();
    return page;
  }
  const read = async (): Promise<WeekRecord> => (await f.request('member', path)).json();
  return { f, context, openGoals, read };
}

test('a lost weekly save response shows the committed plan alongside newer typing without resending', { timeout: 45_000 }, async t => {
  const { openGoals, read } = await recoveryWeek(t);
  const page = await openGoals();
  const goal = page.getByRole('textbox', { name: 'Weekly goal 1', exact: true });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let writes = 0;
  await page.route('**/api/weeks/*/plans', async route => {
    writes++;
    await route.fetch();
    await held;
    await route.abort();
  });
  try {
    await goal.fill('Committed wording');
    await expect.poll(async () => (await read()).plans.at(-1)?.goals[0]?.text).toBe('Committed wording');
    await goal.fill('Newer typing before the response');
    await page.getByRole('group', { name: 'Status for Newer typing before the response' }).getByRole('radio', { name: 'On track' }).check();
    release();
    const comparison = page.getByRole('region', { name: 'Saved weekly plan', exact: true });
    await expect(comparison).toContainText('Committed wording');
    await expect(goal).toHaveValue('Newer typing before the response');
    await goal.fill('Still editing after the comparison');
    await page.waitForTimeout(850); // Past the normal autosave debounce.
    await expect(goal).toHaveValue('Still editing after the comparison');
    assert.equal(writes, 1);
    assert.equal((await read()).plans.length, 1);
    const cancel = page.waitForEvent('dialog').then(async dialog => { const message = dialog.message(); await dialog.dismiss(); return message; });
    await comparison.getByRole('button', { name: 'Use saved goals' }).click();
    assert.match(await cancel, /status choices.*discarded/i);
    await expect(goal).toHaveValue('Still editing after the comparison');
    await expect(page.getByRole('group', { name: 'Status for Still editing after the comparison' }).getByRole('radio', { name: 'On track' })).toBeChecked();
    page.once('dialog', dialog => dialog.accept());
    await comparison.getByRole('button', { name: 'Use saved goals' }).click();
    await expect(goal).toHaveValue('Committed wording');
    await expect(page.getByRole('group', { name: 'Status for Committed wording' }).getByRole('radio', { name: 'On track' })).not.toBeChecked();
  } finally { release(); }
});

test('a concurrent edit can be reviewed and explicitly loaded without losing daily text or status', { timeout: 45_000 }, async t => {
  const { f, openGoals, read } = await recoveryWeek(t);
  assert.equal((await f.request('member', path + '/plans', 'POST', { version: 0, goals: [
    { text: 'Original title', links: [] }, { text: 'Second goal', description: 'Keep these details', completed: true,
      links: [{ kind: 'issue', label: 'Release review', url: 'https://example.test/review' }], visibility: 'private' },
  ] })).status, 201);
  const page = await openGoals(), other = await openGoals();
  const goal = page.getByRole('textbox', { name: 'Weekly goal 1', exact: true });
  await other.getByRole('textbox', { name: 'Weekly goal 2', exact: true }).fill('Concurrent second goal');
  await expect.poll(async () => (await read()).plans.at(-1)?.version).toBe(2);
  const stale = page.waitForResponse('**/api/weeks/*/plans');
  await goal.fill('My unsaved title');
  assert.equal((await stale).status(), 409);
  const comparison = page.getByRole('region', { name: 'Saved weekly plan' });
  await expect(comparison).toContainText('Concurrent second goal');
  const savedSecond = comparison.getByRole('listitem').filter({ hasText: 'Concurrent second goal' }).first();
  await expect(savedSecond).toContainText('Only me');
  await expect(savedSecond).toContainText('Completed');
  await savedSecond.getByText('Description', { exact: true }).click();
  await expect(savedSecond.getByText('Keep these details')).toBeVisible();
  await expect(savedSecond.getByRole('link', { name: 'Issue: Release review' })).toHaveAttribute('href', 'https://example.test/review');
  await expect(page.getByRole('alert')).not.toContainText('another window');
  await expect(page.getByRole('button', { name: 'Retry saving goals' })).toHaveCount(0);
  await expect(comparison).toContainText(/copy.*draft.*reapply/i);
  for (const [width, height] of [[320, 640], [390, 844], [844, 390], [768, 1024], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    assert.ok(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Comparison fits at width ' + width);
    await expect(goal).toHaveValue('My unsaved title');
  }
  await page.getByRole('button', { name: 'Add goal' }).click();
  await page.getByRole('textbox', { name: 'Weekly goal 3' }).fill('Local only');
  await page.getByRole('group', { name: 'Status for Local only' }).getByRole('radio', { name: 'At risk' }).check();
  await page.getByRole('tab', { name: 'Updates' }).click();
  await page.getByRole('textbox', { name: 'Daily update' }).fill('My daily draft');
  await page.getByRole('group', { name: 'Status for My unsaved title' }).getByRole('radio', { name: 'Blocked' }).check();
  await page.getByRole('button', { name: 'Review weekly goals' }).click();
  const useSaved = comparison.getByRole('button', { name: 'Use saved goals' });
  const cancel = page.waitForEvent('dialog').then(async dialog => { const message = dialog.message(); await dialog.dismiss(); return message; });
  await useSaved.click();
  assert.match(await cancel, /status choice/i);
  await expect(goal).toHaveValue('My unsaved title');
  assert.equal((await read()).drafts?.length ?? 0, 0);
  page.once('dialog', dialog => dialog.accept());
  await useSaved.click();
  await expect(goal).toHaveValue('Original title');
  await expect(page.getByRole('textbox', { name: 'Weekly goal 2' })).toHaveValue('Concurrent second goal');
  await expect(comparison).toHaveCount(0);
  await page.getByRole('tab', { name: 'Updates' }).click();
  await expect(page.getByRole('textbox', { name: 'Daily update' })).toHaveValue('My daily draft');
  await expect(page.getByRole('group', { name: 'Status for Original title' }).getByRole('radio', { name: 'Blocked' })).toBeChecked();
  await expect.poll(async () => (await read()).drafts?.[0]?.body).toBe('My daily draft');
  const saved = await read();
  assert.equal(saved.plans.length, 2);
  assert.deepEqual(saved.drafts?.[0]?.goalStatuses, [{ goalId: saved.plans[0]!.goals[0]!.id, status: 'blocked' }]);
});

test('a save blocked before the server can retry after a successful read of its original revision', { timeout: 45_000 }, async t => {
  const { openGoals, read } = await recoveryWeek(t);
  const page = await openGoals();
  const goal = page.getByRole('textbox', { name: 'Weekly goal 1', exact: true });
  const retry = page.getByRole('button', { name: 'Retry saving goals', exact: true });
  await page.route('**' + path + '/plans', route => route.abort(), { times: 1 });
  await page.route('**' + path, route => route.abort(), { times: 1 });
  await goal.fill('Blocked before the server');
  await page.getByRole('button', { name: 'Check saved plan again' }).waitFor();
  await expect(retry).toHaveCount(0);
  await goal.fill('Revised while offline');
  await page.getByRole('button', { name: 'Check saved plan again' }).click();
  await expect(page.getByRole('region', { name: 'Saved weekly plan' })).toContainText('No weekly goals were saved');
  await expect(retry).toBeEnabled();
  assert.deepEqual((await read()).plans, []);
  await retry.click();
  await expect.poll(async () => (await read()).plans.at(-1)?.goals[0]?.text).toBe('Revised while offline');
  await expect(page.getByRole('region', { name: 'Saved weekly plan' })).toHaveCount(0);
  assert.equal((await read()).plans.length, 1);
});

test('retrying the original plan revision preserves newer daily fields returned by the check', { timeout: 45_000 }, async t => {
  const { f, openGoals, read } = await recoveryWeek(t);
  await f.request('member', path + '/plans', 'POST', { version: 0, goals: [{ text: 'First goal', links: [] }] });
  const goalId = (await read()).plans[0]!.goals[0]!.id;
  const note = (body: string, status: string) => f.request('member', path + '/drafts', 'POST', {
    date: '2026-11-19', planVersion: 1, body, goalStatuses: [{ goalId, status }],
  });
  assert.equal((await note('Earlier note', 'on-track')).status, 201);
  const page = await openGoals();
  assert.equal((await note('Newer note', 'at-risk')).status, 201);
  await page.route('**' + path + '/plans', route => route.abort(), { times: 1 });
  await page.getByRole('textbox', { name: 'Weekly goal 1', exact: true }).fill('Revised on retry');
  await page.getByRole('button', { name: 'Retry saving goals' }).click();
  await expect.poll(async () => (await read()).plans.at(-1)?.goals[0]?.text).toBe('Revised on retry');
  await page.getByRole('tab', { name: 'Updates' }).click();
  await expect(page.getByRole('textbox', { name: 'Daily update' })).toHaveValue('Newer note');
  await page.getByRole('group', { name: 'Status for Revised on retry' }).getByRole('radio', { name: 'Blocked' }).check();
  await expect.poll(async () => (await read()).drafts?.[0]?.goalStatuses[0]?.status).toBe('blocked');
  assert.equal((await read()).drafts?.[0]?.body, 'Newer note');
});

for (const publishing of ['on', 'off'] as const) test(`loading saved goals adopts newer daily text and statuses with weekly-publishing ${publishing}`, { timeout: 45_000 }, async t => {
  const { f, openGoals, read } = await recoveryWeek(t, publishing);
  const writer = publishing === 'on' ? '/drafts' : '/updates';
  const daily = (record: WeekRecord) => publishing === 'on' ? record.drafts?.[0] : record.updates[0];
  await f.request('member', path + '/plans', 'POST', { version: 0, goals: ['First goal', 'Other goal'].map(text => ({ text, links: [] })) });
  await f.request('member', path + writer, 'POST', { date: '2026-11-19', planVersion: 1, body: 'Initial daily note', goalStatuses: [] });
  const page = await openGoals(), other = await openGoals();
  let dailyWrites = 0;
  page.on('request', req => { if (req.url().endsWith(path + writer) && req.method() === 'POST') dailyWrites++; });
  await other.getByRole('textbox', { name: 'Weekly goal 1', exact: true }).fill('Revised first goal');
  await expect.poll(async () => (await read()).plans.length).toBe(2);
  await other.getByRole('tab', { name: 'Updates' }).click();
  await other.getByRole('textbox', { name: 'Daily update' }).fill('Updated daily note');
  await other.getByRole('group', { name: 'Status for Other goal' }).getByRole('radio', { name: 'At risk' }).check();
  await expect.poll(async () => { const update = daily(await read()); return [update?.body, update?.goalStatuses[0]?.status]; })
    .toEqual(['Updated daily note', 'at-risk']);
  const newerId = daily(await read())!.id;
  await page.getByRole('textbox', { name: 'Weekly goal 1', exact: true }).fill('Stale plan edit');
  const useSaved = page.getByRole('button', { name: 'Use saved goals' });
  await expect(useSaved).toBeVisible();
  if (publishing === 'off') {
    await page.getByRole('group', { name: 'Status for Stale plan edit' }).getByRole('radio', { name: 'Blocked' }).check();
  }
  page.once('dialog', dialog => dialog.accept());
  await useSaved.click();
  await page.getByRole('tab', { name: 'Updates' }).click();
  await expect(page.getByRole('textbox', { name: 'Daily update' })).toHaveValue('Updated daily note');
  await expect(page.getByRole('group', { name: 'Status for Other goal' }).getByRole('radio', { name: 'At risk' })).toBeChecked();
  const blocked = page.getByRole('group', { name: 'Status for Revised first goal' }).getByRole('radio', { name: 'Blocked' });
  if (publishing === 'on') {
    const posted = page.waitForResponse('**' + path + '/publish');
    await page.getByRole('button', { name: 'Post update' }).click();
    assert.equal((await posted).status(), 201);
    assert.equal((await read()).updates[0]?.id, newerId);
    assert.equal(dailyWrites, 0);
    await blocked.check();
  } else await expect(blocked).toBeChecked();
  await expect.poll(async () => daily(await read())?.goalStatuses.map(flag => flag.status)).toEqual(['blocked', 'at-risk']);
  assert.equal(daily(await read())?.body, 'Updated daily note');
  assert.equal(dailyWrites, 1);
});

test('a stale linked focus keeps its corrective message when the weekly revision is current', { timeout: 45_000 }, async t => {
  const { f, context, openGoals, read } = await recoveryWeek(t);
  const created = await (await f.request('member', '/api/focuses', 'POST', draft)).json();
  const coachPath = '/api/coach/focuses/' + created.id;
  await f.request('member', coachPath + '/request', 'POST', { version: created.version });
  const { focus } = await (await f.request('lead', coachPath + '/confirm', 'POST', { version: created.version })).json();
  // Present an out-of-date focus in the picker. The plan POST and its 409 come from the real server.
  await context.route('**/api/focuses', route => route.fulfill({ json: [{ ...focus, version: focus.version - 1 }] }));
  const page = await openGoals();
  const goal = page.getByRole('textbox', { name: 'Weekly goal 1', exact: true });
  await goal.fill('Link the confirmed objective');
  await expect.poll(async () => (await read()).plans.length).toBe(1);
  await page.getByRole('button', { name: 'Actions for goal 1' }).click();
  await page.getByRole('menuitem', { name: 'Add link' }).click();
  await page.getByRole('button', { name: new RegExp(draft.title) }).click();
  await page.getByLabel('Link to', { exact: true }).selectOption('goal:0:0');
  await context.unroute('**/api/focuses');
  const rejected = page.waitForResponse('**' + path + '/plans');
  await page.getByRole('dialog').getByRole('button', { name: 'Add link', exact: true }).click();
  assert.equal((await rejected).status(), 409);
  await expect(page.getByRole('alert')).toContainText('Choose its current objective or SMART goal');
  await expect(page.getByRole('region', { name: 'Saved weekly plan' })).toHaveCount(0);
  await expect(goal).toHaveValue('Link the confirmed objective');
  await page.getByRole('button', { name: 'Edit work link 1 for goal 1' }).click();
  await page.getByRole('button', { name: 'Update link', exact: true }).click();
  await expect.poll(async () => (await read()).plans.at(-1)?.goals[0]?.links.length).toBe(1);
});

test('a timed-out plan write arriving after a manual retry cannot overwrite it', { timeout: 45_000 }, async t => {
  const { openGoals, read } = await recoveryWeek(t);
  const page = await openGoals();
  const goal = page.getByRole('textbox', { name: 'Weekly goal 1', exact: true });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let lateStatus: number | undefined;
  await page.route('**' + path + '/plans', async route => {
    await held;
    const response = await route.fetch();
    lateStatus = response.status();
    await route.fulfill({ response });
  }, { times: 1 });
  try {
    await goal.fill('Delayed first request');
    const retry = page.getByRole('button', { name: 'Retry saving goals' });
    await expect(retry).toBeEnabled({ timeout: 18_000 });
    await goal.fill('Saved on manual retry');
    await retry.click();
    await expect.poll(async () => (await read()).plans.at(-1)?.goals[0]?.text).toBe('Saved on manual retry');
    release();
    await expect.poll(() => lateStatus).toBe(409);
    await expect(goal).toHaveValue('Saved on manual retry');
    assert.equal((await read()).plans.length, 1);
  } finally { release(); }
});

for (const destination of ['the next week', 'another account']) test(`a wrong-week write response is checked and a late read cannot replace ${destination}`, { timeout: 45_000 }, async t => {
  const { f, context, openGoals, read } = await recoveryWeek(t);
  const other = await (await f.request('member', '/api/weeks/2026-11-23/plans', 'POST', {
    version: 0, goals: [{ text: 'Next week only', links: [] }],
  })).json();
  const nextTitle = destination === 'the next week' ? 'Next week only' : 'Peer goals';
  if (destination === 'another account') {
    assert.equal((await f.request('peer', path + '/plans', 'POST', { version: 0, goals: [{ text: nextTitle, links: [] }] })).status, 201);
  }
  const page = await openGoals();
  const goal = page.getByRole('textbox', { name: 'Weekly goal 1', exact: true });
  await page.route('**' + path + '/plans', async route => {
    await route.fetch();
    await route.fulfill({ status: 201, json: other });
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**' + path, async route => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  }, { times: 1 });
  try {
    await goal.fill('This week only');
    await expect(page.getByRole('status')).toHaveText('Checking the saved plan…');
    await expect(goal).toHaveValue('This week only');
    if (destination === 'the next week') {
      page.once('dialog', dialog => dialog.accept());
      await page.getByRole('button', { name: 'Next week' }).click();
    } else {
      await context.addCookies([{ name: 'lantern-session', value: 'peer', url: f.origin }]);
      await page.evaluate("window.dispatchEvent(new Event('focus'))");
    }
    await expect(goal).toHaveValue(nextTitle);
    const readFinished = page.waitForResponse('**' + path);
    release();
    await readFinished;
    await expect(page.getByRole('region', { name: 'Saved weekly plan' })).toHaveCount(0);
    await expect(goal).toHaveValue(nextTitle);
    assert.equal((await read()).plans.length, 1);
  } finally { release(); }
});

test('weekly goals autosave without replacing newer typing, retain failed edits and retry', async () => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({ LANTERN_FEATURES: 'weekly-goal-recovery=off' }, 'local'));
  const vite = await createServer({ server: { middlewareMode: { server: f.server }, hmr: { server: f.server } }, appType: 'spa' });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  let release = () => {};
  try {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'lantern-session', value: 'member', url: f.origin }]);
    const page = await context.newPage(); page.setDefaultTimeout(5000);
    await page.goto(f.origin + '/?page=week&week=2026-11-16');await page.getByRole('tab', { name: 'Goals', exact: true }).click();
    await expect(page.getByRole('tabpanel', { name: 'Goals', exact: true }).getByRole('region', { name: 'Weekly goals', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save weekly goals', exact: true })).toHaveCount(0);
    let arrived = () => {};
    const waiting = new Promise<void>(resolve => { arrived = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/weeks/*/plans', async route => {
      const response = await route.fetch(); arrived(); await gate; await route.fulfill({ response });
    });
    const goal = page.getByRole('textbox', { name: 'Weekly goal 1', exact: true });
    await goal.fill('First wording');
    await waiting;
    await goal.fill('Newer wording while saving');
    release();
    await expect.poll(async () => (await (await f.request('member', path)).json()).plans.at(-1)?.goals[0].text).toBe('Newer wording while saving');
    await expect(goal).toBeFocused();
    await expect(goal).toHaveValue('Newer wording while saving');
    await expect(page.getByRole('tabpanel', { name: 'Goals', exact: true }).getByRole('region', { name: 'Weekly goals', exact: true })).toBeVisible();
    const saved = await (await f.request('member', path)).json();
    assert.equal(saved.plans[0].goals[0].id, saved.plans.at(-1).goals[0].id);
    await page.unroute('**/api/weeks/*/plans');
    await page.route('**/api/weeks/*/plans', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Try again shortly.' }) }));
    await goal.fill('Keep this unsaved change');
    await expect(page.getByRole('alert')).toContainText('Try again shortly.');
    await expect(page.getByRole('region', { name: 'Saved weekly plan' })).toHaveCount(0);
    await expect(goal).toHaveValue('Keep this unsaved change');
    await page.unroute('**/api/weeks/*/plans');
    await page.getByRole('button', { name: 'Retry saving goals', exact: true }).click();
    await expect.poll(async () => (await (await f.request('member', path)).json()).plans.at(-1)?.goals[0].text).toBe('Keep this unsaved change');
    await page.reload();await page.getByRole('tab', { name: 'Goals', exact: true }).click();
    await expect(goal).toHaveValue('Keep this unsaved change');
  } finally { release(); await browser.close(); await vite.close(); await f.close(); }
});

test('removing a weekly goal requires modal confirmation and autosaves the confirmed removal', async () => {
  const f = await coachingFixture();
  await f.request('member', path + '/plans', 'POST', { version: 0, goals: [{ text: 'Keep this', links: [] }, { text: 'Remove this', links: [] }] });
  const vite = await createServer({ server: { middlewareMode: { server: f.server }, hmr: { server: f.server } }, appType: 'spa' });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'lantern-session', value: 'member', url: f.origin }]);
    const page = await context.newPage(); page.setDefaultTimeout(5000);
    await page.goto(f.origin + '/?page=week&week=2026-11-16');await page.getByRole('tab', { name: 'Goals', exact: true }).click();
    await page.getByRole('button', { name: 'Actions for goal 2', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete this goal?', exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('You can’t undo this');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Weekly goal 2', exact: true })).toHaveValue('Remove this');
    await page.getByRole('button', { name: 'Actions for goal 2', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await dialog.getByRole('button', { name: 'Delete goal', exact: true }).click();
    await expect.poll(async () => (await (await f.request('member', path)).json()).plans.at(-1)?.goals.map((g: { text: string }) => g.text)).toEqual(['Keep this']);
    const saved = await (await f.request('member', path)).json();
    assert.equal(saved.plans[0].goals.length, 2, 'Historical plans stay intact');
  } finally { await browser.close(); await vite.close(); await f.close(); }
});

test('Link has horizontal padding and its picker stays fullscreen across GitHub work types', async () => {
  const source: GitHubConnection = {
    status: async () => ({ connected: true, available: true, account: 'Example' }),
    connect: async () => { throw new Error('Not used'); }, setup: async () => { throw new Error('Not used'); },
    register: async () => { throw new Error('Not used'); }, install: async () => {},
    repositories: async () => [], search: async () => ({ items: [] }),
  };
  const f = await coachingFixture(undefined, undefined, { github: source });
  const vite = await createServer({ server: { middlewareMode: { server: f.server }, hmr: { server: f.server } }, appType: 'spa' });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'lantern-session', value: 'member', url: f.origin }]);
    const page = await context.newPage(); page.setDefaultTimeout(5000);
    await page.goto(f.origin + '/?page=week&week=2026-11-16');await page.getByRole('tab', { name: 'Goals', exact: true }).click();
    await page.getByRole('button', { name: 'Actions for goal 1', exact: true }).click();
    const link = page.getByRole('menuitem', { name: 'Add link', exact: true });
    await expect(link).toHaveText('Add link');
    const padding = await page.evaluate<{ left: number; right: number }>('(() => { const style = getComputedStyle(document.querySelector(".week-goal-menu button")); return { left: parseFloat(style.paddingLeft), right: parseFloat(style.paddingRight) }; })()');
    assert.ok(padding.left >= 10 && padding.right >= 10);
    await link.click();
    const dialog = page.getByRole('dialog', { name: 'Link work to this goal', exact: true });
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      for (const name of ['Repositories', 'Projects', 'Issues']) {
        await page.getByRole('button', { name, exact: true }).click();
        const bounds = await dialog.boundingBox();
        assert.deepEqual(bounds, width < 801 ? { x: 0, y: 0, width, height: 844 } : { x: (width - 1120) / 2, y: 32, width: 1120, height: 780 });
        await expect(page.getByRole('button', { name: 'Close link picker', exact: true })).toBeInViewport();
      }
    }
    await page.screenshot({ path: '/tmp/lantern-fullscreen-links.png' });
    await page.getByRole('button', { name: 'Close link picker', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  } finally { await browser.close(); await vite.close(); await f.close(); }
});
