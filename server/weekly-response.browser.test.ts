import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';
import { checkedWeeklyPlan } from '../client/workspace/weekly-response.js';
import type { WeekRecord } from '../shared/weekly.js';
import { coachingFixture } from './coach-test-support.js';
import { resolveFeatureConfig } from './features.js';

const week = '/api/weeks/2026-11-30';
const now = new Date('2026-12-01T10:00:00+13:00');

async function openWeek(t: TestContext) {
  const features = resolveFeatureConfig({ LANTERN_FEATURES: 'weekly-goal-recovery=on,weekly-publishing=on' }, 'local');
  const f = await coachingFixture(undefined, features, { now: () => now });
  const post = async (route: string, payload: unknown): Promise<WeekRecord> => {
    const response = await f.request('member', week + route, 'POST', payload);
    assert.equal(response.status, 201);
    return response.json();
  };
  const plan = await post('/plans', { version: 0, goals: [{ text: 'Original goal', links: [
    { kind: 'issue', label: 'Release notes', url: 'https://example.test/notes' },
  ] }] });
  const daily = await post('/drafts', { date: '2026-12-01', body: 'Daily note', planVersion: 1,
    goalStatuses: [{ goalId: plan.plans[0]!.goals[0]!.id, status: 'on-track' }] });
  await post('/publish', { draftId: daily.drafts![0]!.id });

  const vite = await createServer({ server: { middlewareMode: { server: f.server }, hmr: { server: f.server } },
    cacheDir: join(tmpdir(), 'lantern-weekly-response-' + f.ids.member), appType: 'spa' });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    await vite.close();
    await rm(vite.config.cacheDir, { recursive: true, force: true });
    await f.close();
  });
  const context = await browser.newContext({ timezoneId: 'Pacific/Auckland' });
  await context.clock.setFixedTime(now);
  await context.addCookies([{ name: 'lantern-session', value: 'member', url: f.origin }]);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(f.origin + '/?page=week&week=2026-11-30&view=goals');
  const goal = page.getByRole('textbox', { name: 'Weekly goal 1', exact: true });
  await expect(goal).toHaveValue('Original goal');
  const read = async (): Promise<WeekRecord> => (await f.request('member', week)).json();
  const comparison = page.getByRole('region', { name: 'Saved weekly plan', exact: true });
  return { page, goal, comparison, errors, read };
}

test('an incomplete daily update in a committed plan response preserves newer input during recovery', async t => {
  const { page, goal, comparison, errors, read } = await openWeek(t);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**' + week + '/plans', async route => {
    const response = await route.fetch();
    const saved = await response.json();
    delete saved.updates[0].goalStatuses;
    await gate;
    await route.fulfill({ response, json: saved });
  }, { times: 1 });
  try {
    await goal.fill('Committed goal');
    await expect.poll(async () => (await read()).plans.at(-1)?.goals[0]?.text).toBe('Committed goal');
    await goal.fill('Newer wording while waiting');
    release();
    await expect(comparison).toContainText('Committed goal');
    await expect(goal).toHaveValue('Newer wording while waiting');
    assert.deepEqual(errors, []);
    assert.equal((await read()).plans.length, 2);
  } finally { release(); }
});

test('a null link in the comparison read keeps the draft available for a healthy recheck and explicit retry', async t => {
  const { page, goal, comparison, errors, read } = await openWeek(t);
  let reads = 0, writes = 0;
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path === week && request.method() === 'GET') reads++;
    if (path === week + '/plans' && request.method() === 'POST') writes++;
  });
  await page.route('**' + week + '/plans', route => route.abort(), { times: 1 });
  await page.route('**' + week, async route => {
    const response = await route.fetch();
    const saved = await response.json();
    saved.plans.at(-1).goals[0].links = [null];
    await route.fulfill({ response, json: saved });
  }, { times: 1 });

  await goal.fill('Local draft to retry');
  const recheck = comparison.getByRole('button', { name: 'Check saved plan again' });
  await expect(recheck).toBeVisible();
  await expect(goal).toHaveValue('Local draft to retry');
  await expect(comparison.getByRole('button', { name: 'Use saved goals' })).toHaveCount(0);
  await recheck.click();
  await expect(comparison.getByRole('link', { name: 'Issue: Release notes' })).toBeVisible();
  await comparison.getByRole('button', { name: 'Retry saving goals' }).click();
  await expect.poll(async () => (await read()).plans.map(plan => plan.goals[0]?.text))
    .toEqual(['Original goal', 'Local draft to retry']);
  await expect(page.getByRole('button', { name: 'Next week' })).toBeEnabled();
  await expect(comparison).toHaveCount(0);
  assert.deepEqual({ reads, writes, errors }, { reads: 2, writes: 2, errors: [] });
});

test('the response guard accepts older goal shapes and checks focus targets, historical revisions and private draft statuses', () => {
  const date = '2026-11-30', createdAt = now.toISOString();
  const empty = { week: date, plans: [], updates: [] };
  assert.equal(checkedWeeklyPlan(empty, date, 0), undefined);

  const goal = { id: 'goal', text: 'Prepare review', links: [] };
  const first = { version: 1, createdAt, goals: [goal] };
  const focus = { kind: 'focus' as const, focusId: 'focus', title: 'Engineering' };
  const target = { version: 3, section: 0, goal: null, objective: 'Improve sign-in' };
  const second = { version: 2, createdAt, goals: [{ ...goal, links: [focus, { ...focus, target }] }] };
  const draft = { id: 'draft', date, createdAt, planVersion: 1, body: 'Ready', supersededByPublication: false,
    goalStatuses: [{ goalId: 'goal', status: 'on-track' as const }] };
  const saved: WeekRecord = { ...empty, plans: [first, second], drafts: [draft] };
  assert.deepEqual(checkedWeeklyPlan(saved, date, 2), second);

  const badTarget = { ...focus, target: { ...target, section: 'first' } };
  for (const record of [
    { ...saved, plans: [{ ...first, goals: [{ ...goal, links: [badTarget] }] }, second] },
    { ...saved, drafts: [{ ...draft, goalStatuses: [{ goalId: 'goal', status: 'unknown' }] }] },
    { ...saved, drafts: [{ ...draft, supersededByPublication: 'false' }] },
  ]) assert.throws(() => checkedWeeklyPlan(record, date, 2), /Invalid weekly plan response/);
});
