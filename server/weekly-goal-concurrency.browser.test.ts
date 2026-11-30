import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { chromium, expect, type Page } from '@playwright/test';
import { createServer } from 'vite';
import type { WeekRecord } from '../shared/weekly.js';
import { coachingFixture } from './coach-test-support.js';
import { resolveFeatureConfig } from './features.js';

const weekPath = '/api/weeks/2026-11-30';
const now = new Date('2026-12-01T10:00:00+13:00');
const planUrl = '**' + weekPath + '/plans';
const goal = (page: Page) => page.getByRole('textbox', { name: 'Weekly goal 1', exact: true });

async function openFixture(t: TestContext, publishing: 'on' | 'off') {
  const config = resolveFeatureConfig({ LANTERN_FEATURES: 'weekly-goal-recovery=on,weekly-publishing=' + publishing }, 'local');
  const f = await coachingFixture(undefined, config, { now: () => now });
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    cacheDir: join(tmpdir(), 'lantern-weekly-concurrency-' + f.ids.member),
    appType: 'spa',
  });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    await vite.close();
    await rm(vite.config.cacheDir, { recursive: true, force: true });
    await f.close();
  });

  const context = await browser.newContext({ timezoneId: 'Pacific/Auckland' });
  await context.clock.install({ time: new Date(now.getTime() - 60_000) });
  await context.clock.pauseAt(now);
  await context.addCookies([{ name: 'lantern-session', value: 'member', url: f.origin }]);
  async function openGoals() {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(f.origin + '/?page=week&week=2026-11-30&view=goals');
    await expect(goal(page)).toBeVisible();
    return page;
  }
  async function savedWeek(): Promise<WeekRecord> {
    const response = await f.request('member', weekPath);
    expect(response.status).toBe(200);
    return response.json();
  }
  return { f, context, openGoals, savedWeek };
}

test('simultaneous plan edits in two tabs commit one revision and retain the other tab’s conflicting input', async t => {
  const { f, context, openGoals, savedWeek } = await openFixture(t, 'on');
  const seed = await f.request('member', weekPath + '/plans', 'POST', {
    version: 0, goals: [{ text: 'Original goal', links: [] }],
  });
  expect(seed.status).toBe(201);
  const pages = [await openGoals(), await openGoals()];
  const edits = ['Review the guide', 'Review the release'];
  const baseVersions: number[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  try {
    for (const [index, page] of pages.entries()) {
      await expect(goal(page)).toHaveValue('Original goal');
      await page.route(planUrl, async route => {
        baseVersions.push(route.request().postDataJSON().version);
        await gate;
        await route.continue();
      });
      await goal(page).fill(edits[index]!);
    }
    await context.clock.fastForward(600);
    await expect.poll(() => baseVersions).toEqual([1, 1]);
    expect((await savedWeek()).plans).toHaveLength(1);

    const responses = pages.map(page => page.waitForResponse(planUrl));
    release();
    const statuses = (await Promise.all(responses)).map(response => response.status());
    expect([...statuses].sort()).toEqual([201, 409]);
    const winner = statuses.indexOf(201), loser = statuses.indexOf(409);
    const comparison = pages[loser]!.getByRole('region', { name: 'Saved weekly plan' });
    await expect(comparison).toContainText(edits[winner]!);
    await expect(goal(pages[loser]!)).toHaveValue(edits[loser]!);
    await context.clock.fastForward(1800);
    expect(baseVersions).toEqual([1, 1]);
    expect((await savedWeek()).plans.map(plan => [plan.version, plan.goals[0]?.text]))
      .toEqual([[1, 'Original goal'], [2, edits[winner]]]);
  } finally {
    release();
  }
});

async function holdNextPost(page: Page, url: string) {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(url, async route => {
    await gate;
    await route.continue();
  }, { times: 1 });
  return release;
}

test('goal typing resets the 600 ms debounce and Save details waits for the in-flight goal POST', async t => {
  const { context, openGoals, savedWeek } = await openFixture(t, 'off');
  const page = await openGoals();
  const nextWeek = page.getByRole('button', { name: 'Next week', exact: true });
  const posts: [number, string, string][] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === weekPath + '/plans') {
      const { version, goals } = request.postDataJSON();
      posts.push([version, goals[0].text, goals[0].description]);
    }
  });
  const release = await holdNextPost(page, planUrl);
  try {
    await goal(page).fill('R');
    await context.clock.fastForward(400);
    await goal(page).fill('Review notes');
    await context.clock.fastForward(599);
    await expect(nextWeek).toBeEnabled();
    expect(posts).toEqual([]);
    await context.clock.fastForward(1);
    await expect.poll(() => posts).toEqual([[0, 'Review notes', '']]);
    await expect(nextWeek).toBeDisabled();

    await goal(page).fill('Review and share notes');
    await context.clock.fastForward(1200);
    expect(posts).toHaveLength(1);

    await page.getByRole('button', { name: 'Actions for goal 1' }).click();
    await page.getByRole('menuitem', { name: 'Edit details' }).click();
    const details = page.getByRole('dialog', { name: 'Edit goal 1' });
    await details.getByLabel('Markdown description for goal 1').fill('Share with the team');
    await details.getByRole('button', { name: 'Save details' }).click();
    await expect(goal(page)).toHaveValue('Review and share notes');
    await context.clock.fastForward(1800);
    expect(posts).toHaveLength(1);
    expect((await savedWeek()).plans).toHaveLength(0);

    release();
    await expect(nextWeek).toBeEnabled();
    await context.clock.fastForward(599);
    expect(posts).toHaveLength(1);
    const second = page.waitForResponse(planUrl);
    await context.clock.fastForward(1);
    expect((await second).status()).toBe(201);
    await expect(nextWeek).toBeEnabled();
    await context.clock.fastForward(1800);
    expect(posts).toEqual([[0, 'Review notes', ''], [1, 'Review and share notes', 'Share with the team']]);
    const { plans } = await savedWeek();
    expect(plans.map(({ version, goals }) => [version, goals[0]?.text, goals[0]?.description]))
      .toEqual([[1, 'Review notes', ''], [2, 'Review and share notes', 'Share with the team']]);
  } finally {
    release();
  }
});

for (const publishing of ['on', 'off'] as const) {
  test(`goal autosave and the daily writer wait for each other with weekly-publishing ${publishing}`, async t => {
    const { f, context, openGoals, savedWeek } = await openFixture(t, publishing);
    const dailyAction = publishing === 'on' ? 'drafts' : 'updates';
    const seedPlan = await f.request('member', weekPath + '/plans', 'POST', {
      version: 0, goals: [{ text: 'Starting goal', links: [] }],
    });
    expect(seedPlan.status).toBe(201);
    const seedDaily = await f.request('member', weekPath + '/' + dailyAction, 'POST', {
      planVersion: 1, date: '2026-12-01', body: 'Starting update', goalStatuses: [],
    });
    expect(seedDaily.status).toBe(201);

    const page = await openGoals();
    const goals = page.getByRole('tab', { name: 'Goals', exact: true });
    const updates = page.getByRole('tab', { name: 'Updates', exact: true });
    const composer = page.getByRole('region', { name: 'Daily update', exact: true });
    const post = composer.getByRole('button', { name: 'Post update', exact: true });
    const nextWeek = page.getByRole('button', { name: 'Next week' });
    await updates.click();
    await expect(composer.getByRole('button', { name: /save/i })).toHaveCount(0);
    if (publishing === 'on') await expect(post).toBeEnabled();
    else await expect(post).toHaveCount(0);

    const writes: string[] = [];
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (request.method() !== 'POST' || !path.startsWith(weekPath + '/')) return;
      const action = path.slice(weekPath.length + 1);
      const body = request.postDataJSON();
      writes.push(action === 'publish' ? action : action + '@' + (body.version ?? body.planVersion));
    });
    const releasePlan = await holdNextPost(page, planUrl);
    const dailyUrl = '**' + weekPath + '/' + dailyAction;
    const heldDailyUrl = publishing === 'on' ? '**' + weekPath + '/publish' : dailyUrl;
    const releaseDaily = await holdNextPost(page, heldDailyUrl);
    try {
      await goals.click();
      await goal(page).fill('Goal for the update');
      await updates.click();
      if (publishing === 'on') await expect(post).toBeDisabled();
      await context.clock.fastForward(600);
      await expect.poll(() => writes).toEqual(['plans@1']);
      await composer.getByRole('textbox', { name: 'Daily update' }).fill('Report progress');
      await context.clock.fastForward(1800);
      if (publishing === 'on') await expect(post).toBeDisabled();
      expect(writes).toEqual(['plans@1']);

      releasePlan();
      await expect(nextWeek).toBeEnabled();
      await context.clock.fastForward(600);
      const firstWrites = ['plans@1', dailyAction + '@2'];
      await expect.poll(() => writes).toEqual(firstWrites);
      if (publishing === 'on') {
        await expect(post).toBeEnabled();
        await post.click();
        firstWrites.push('publish');
        await expect.poll(() => writes).toEqual(firstWrites);
      }
      // Keep the legacy update or explicit publication outstanding while editing the plan.
      await expect(nextWeek).toBeDisabled();
      await goals.click();
      await goal(page).fill('Goal after the update');
      await context.clock.fastForward(1800);
      expect(writes).toEqual(firstWrites);
      expect((await savedWeek()).plans).toHaveLength(2);

      const dailyResult = page.waitForResponse(heldDailyUrl);
      releaseDaily();
      expect((await dailyResult).status()).toBe(201);
      await expect(nextWeek).toBeEnabled();
      const planResponse = page.waitForResponse(planUrl);
      await context.clock.fastForward(600);
      expect((await planResponse).status()).toBe(201);
      await expect(nextWeek).toBeEnabled();
      // The unchanged daily text now refers to revision 3, so it autosaves once more.
      const dailyResponse = page.waitForResponse(dailyUrl);
      await context.clock.fastForward(600);
      expect((await dailyResponse).status()).toBe(201);
      await expect(nextWeek).toBeEnabled();
      await context.clock.fastForward(1800);
      expect(writes).toEqual([...firstWrites, 'plans@2', dailyAction + '@3']);

      const record = await savedWeek();
      expect(record.plans.map(plan => plan.goals[0]?.text))
        .toEqual(['Starting goal', 'Goal for the update', 'Goal after the update']);
      expect(record.updates).toHaveLength(1);
      expect(record.updates[0]).toMatchObject({ body: 'Report progress', planVersion: publishing === 'on' ? 2 : 3 });
      if (publishing === 'on') {
        expect(record.drafts).toHaveLength(1);
        expect(record.drafts![0]).toMatchObject({ body: 'Report progress', planVersion: 3 });
        await updates.click();
        await expect(composer.getByRole('button', { name: 'Update', exact: true })).toBeEnabled();
      }
    } finally {
      releasePlan();
      releaseDaily();
    }
  });
}
