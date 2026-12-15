import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { chromium, expect } from '@playwright/test';
import express from 'express';
import sharp from 'sharp';
import { coachingFixture } from './coach-test-support.js';
import type { WhatsNewSource } from './whats-new.js';
import type { Announcement } from './whats-new-catalogue.js';
import type { WhatsNewFeed } from '../shared/whats-new.js';

async function visit(t: TestContext, entries: WhatsNewSource['entries']) {
  const directory = await mkdtemp(join(tmpdir(), 'lantern-updates-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const f = await coachingFixture(undefined, undefined, { defaultFeatures: false, whatsNew: { directory, entries } });
  t.after(() => f.close());
  f.app.use(express.static('dist/client'));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL: f.origin, timezoneId: 'America/Los_Angeles' });
  await page.context().addCookies([{ name: 'lantern-session', value: 'member', url: f.origin }]);
  return { f, page, directory };
}

const focus: Announcement = {
  id: 'root', type: 'improvement', title: 'Find your next goal', summary: 'Start with your focus.',
  date: '2026-02-01', body: [{ type: 'markdown', markdown: 'Choose a **goal**.' }], images: [],
  action: { label: 'Open position focuses', url: '/?page=focuses' },
};

test('desktop and phone share the feed order, calendar dates and keyboard-accessible permalinks', async t => {
  const illustrated: Announcement = {
    ...focus, id: 'guide', type: 'feature', title: 'Read the Guide', date: '2026-02-02',
    body: [
      { type: 'markdown', markdown: '## First steps\n\n- Browse the [Guide](/?page=guide).' },
      { type: 'image', index: 0 },
      { type: 'markdown', markdown: 'Then *choose* a topic.' },
      { type: 'image', index: 1 },
    ],
    images: [{ filename: 'topics.webp', alt: 'List of topics' }, { filename: 'missing.webp', alt: 'Selected topic' }],
  };
  let entries = [focus, illustrated];
  const { f, page, directory } = await visit(t, async () => entries);
  await mkdir(join(directory, 'guide'));
  await sharp({ create: { width: 750, height: 960, channels: 3, background: 'teal' } })
    .webp().toFile(join(directory, 'guide/topics.webp'));
  const feed: WhatsNewFeed = await (await f.request('member', '/whats-new.json')).json();
  const destination = feed.entries[1]!.url;
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 720 });
    const documentResponse = await page.goto(destination);
    assert.equal(documentResponse!.headers()['cache-control'], 'private, no-store');
    const article = page.getByRole('article', { name: focus.title });
    await expect(article).toBeFocused();
    await expect(article.getByRole('heading')).toBeInViewport();
    await page.reload();
    await expect(article.getByRole('heading')).toBeInViewport();
    assert.equal(await page.locator('aside').count(), 0);
    assert.equal(await page.locator('[id="root"]').count(), 1);
    assert.deepEqual(await page.getByRole('article').evaluateAll(items => items.map(item => item.id)), feed.entries.map(entry => entry.id));
    await expect(article.locator('time')).toHaveText('1 February 2026');
    await expect(article.locator('strong')).toHaveText('goal');
    await expect(article.getByRole('link', { name: /permalink/i })).toHaveAttribute('href', destination);
    const first = page.getByRole('article').first();
    const preview = first.getByRole('link', { name: /Read the Guide/ });
    await expect(preview).toContainText('See how');
    await expect(preview.locator('img')).toHaveAttribute('alt', '');
    await expect(first.getByRole('listitem')).toHaveCount(0);
    await preview.focus();
    await page.keyboard.press('Enter');
    await expect(first).toBeFocused();
    await expect(page).toHaveURL(feed.entries[0]!.url);
    await expect(article.getByRole('link', { name: 'Open position focuses' })).toHaveCount(0);
    await expect(first.getByRole('listitem').getByRole('link')).toHaveAttribute('href', '/?page=guide');
    await expect(first.getByRole('img', { name: 'List of topics' })).toBeVisible();
    await expect(first.getByText(/Screenshot unavailable.*Selected topic/)).toBeVisible();
    assert.deepEqual(await first.locator('ul,img,em').evaluateAll(items => items.map(item => item.tagName)), ['UL', 'IMG', 'EM']);
    await page.getByRole('link', { name: 'Show less' }).click();
    await expect(preview).toBeFocused();
    await expect(preview).toBeInViewport();
    assert.equal(new URL(page.url()).hash, '');
    await page.goBack();
    await expect(first).toBeFocused();
    await page.goForward();
    await expect(preview).toBeFocused();
    await article.getByRole('link', { name: /Find your next goal/ }).click();
    await expect(article).toBeFocused();
    assert.equal(await page.locator('html').evaluate(element => element.scrollWidth), width);
    await page.keyboard.press('Tab');
    await expect(article.getByRole('link', { name: /permalink/i })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(article.getByRole('link', { name: 'Open position focuses' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(f.origin + '/?page=focuses');
  }
  entries = [illustrated];
  await page.goto(destination);
  await expect(page.getByText('This update is unavailable.')).toBeVisible();
  await expect(page.getByText(focus.title)).toHaveCount(0);
  await page.goto('/whats-new#unknown');
  await expect(page.getByText('This update is unavailable.')).toBeVisible();
  await page.getByRole('link', { name: 'Back to Lantern' }).click();
  await expect(page).toHaveURL(f.origin + '/');
  await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [f.ids.member]);
  assert.equal((await page.goto(destination))!.status(), 403);
  await expect(page.getByText(illustrated.title)).toHaveCount(0);
});

test('loading, retry, empty and lost access are distinct', async t => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let fail = true;
  const { f, page } = await visit(t, async () => {
    await pending;
    if (fail) throw new Error('internal details');
    return [];
  });
  await page.goto('/whats-new');
  await expect(page.getByRole('status')).toHaveText('Loading updates…');
  release();
  await expect(page.getByRole('alert')).toContainText('Couldn’t load updates.');
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('status')).toHaveText('No updates yet.');
  await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [f.ids.member]);
  await page.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}))");
  await expect(page.getByRole('alert')).toContainText('Active department membership is required.');
});

test('returning to the tab after session expiry clears the feed and offers sign-in', async t => {
  const { f, page } = await visit(t, async () => [focus]);
  await page.goto('/whats-new');
  await expect(page.getByRole('article')).toBeVisible();
  await f.admin.query('UPDATE sessions SET expires_at=now() WHERE user_id=$1', [f.ids.member]);
  await page.evaluate("window.dispatchEvent(new Event('focus'))");
  await expect(page.getByRole('alert')).toContainText('Your session has expired.');
  await expect(page.getByRole('article')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/whats-new');
});

test('highlights group by publication month across years and keep historical fixes reachable only by link', async t => {
  const fix: Announcement = { ...focus, id: 'dates', title: 'Corrected dates', type: 'fix', date: '2027-02-01' };
  const january: Announcement = { ...focus, id: 'alpha', title: 'Plan ahead', type: 'feature', date: '2027-01-01' };
  const other = { ...january, id: 'beta', title: 'Share a goal' };
  const december = { ...focus, date: '2026-12-31' };
  let entries = [other, december, fix, january];
  const { page } = await visit(t, async () => entries);
  await page.goto('/whats-new');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['January 2027', 'December 2026']);
  await expect(page.getByRole('article')).toHaveCount(3);
  assert.deepEqual(await page.getByRole('article').evaluateAll(rows => rows.map(row => row.id)), ['alpha', 'beta', 'root']);
  await expect(page.getByText(fix.title)).toHaveCount(0);
  await page.goto('/whats-new#dates');
  await expect(page.getByRole('article', { name: fix.title })).toBeFocused();
  entries = [fix];
  await page.goto('/whats-new');
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('No updates yet.');
});

test('a single long story stays readable on a phone when its thumbnail is missing', async t => {
  const entry: Announcement = {
    ...focus, action: undefined,
    title: 'Read your previous weekly updates while planning the week ahead',
    images: [{ filename: 'unavailable.webp', alt: 'Previous updates beside your weekly plan' }],
    body: [{ type: 'image', index: 0 }, ...focus.body],
  };
  const { page } = await visit(t, async () => [entry]);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/whats-new');
  const preview = page.getByRole('link', { name: new RegExp(entry.title) });
  await expect(preview).toBeVisible();
  await expect(preview.locator('img')).toHaveCount(0);
  await expect(preview).toContainText(entry.summary);
  assert.equal(await page.locator('html').evaluate(element => element.scrollWidth), 320);
  await preview.click();
  await expect(page.getByText('Screenshot unavailable — Previous updates beside your weekly plan')).toBeVisible();
  await expect(page.getByRole('article').getByRole('link')).toHaveCount(1);
  await expect(page.getByText('Show less')).toBeVisible();
});
