import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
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
  const context = await browser.newContext({ baseURL: f.origin, timezoneId: 'America/Los_Angeles' });
  const page = await context.newPage();
  await page.context().addCookies([{ name: 'lantern-session', value: 'member', url: f.origin }]);
  return { f, page, directory };
}

const focus: Announcement = {
  id: 'root', type: 'improvement', title: 'Find your next goal', summary: 'Start with your focus.',
  date: '2026-02-01', body: [{ type: 'markdown', markdown: 'Choose a **goal**.' }], images: [],
  action: { label: 'Open position focuses', url: '/?page=focuses' },
};

test('desktop and phone share the feed order, calendar dates and keyboard-accessible sharing', async t => {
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
    await expect(article).toHaveCSS('outline-style', 'none');
    const first = page.getByRole('article').first();
    await expect(first.getByRole('listitem')).toHaveCount(1);
    await expect(article.getByRole('link', { name: 'Open position focuses' })).toBeVisible();
    await expect(first.getByRole('listitem').getByRole('link')).toHaveAttribute('href', '/?page=guide');
    await expect(first.getByRole('img', { name: 'List of topics' })).toBeVisible();
    const screenshot = first.getByRole('img', { name: 'List of topics' });
    await screenshot.evaluate(async image => { await (image as unknown as { decode(): Promise<void> }).decode(); });
    const imageBox = (await screenshot.boundingBox())!;
    const postBox = (await first.boundingBox())!;
    assert.ok(Math.abs(imageBox.x + imageBox.width / 2 - postBox.x - postBox.width / 2) < 1,
      `Screenshot should be centered within its post at ${width}px`);
    await expect(first.getByText(/Screenshot unavailable.*Selected topic/)).toBeVisible();
    assert.deepEqual(await first.locator('ul,img,em').evaluateAll(items => items.map(item => item.tagName)), ['UL', 'IMG', 'EM']);
    assert.equal(await page.locator('html').evaluate(element => element.scrollWidth), width);
    await page.keyboard.press('Tab');
    await expect(article.getByRole('button', { name: /copy link/i })).toBeFocused();
    await expect(article.getByRole('button', { name: /copy link/i })).toHaveCSS('outline-style', 'solid');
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

test('shared updates follow Account appearance on reload and live device changes in System', async t => {
  const { page } = await visit(t, async () => [focus]);
  const body = page.locator('body');
  const back = page.getByRole('link', { name: 'Back to Lantern' });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?page=account');
  await page.getByRole('radio', { name: 'Dark', exact: true }).check();
  await page.goto('/whats-new#root');
  await expect(page.getByRole('article')).toBeFocused();
  await expect(body).toHaveCSS('background-color', 'rgb(16, 31, 44)');
  await page.reload();
  await expect(page.getByRole('article')).toHaveCSS('color', 'rgb(228, 237, 245)');
  await expect(back).toHaveCSS('color', 'rgb(105, 210, 223)');
  await expect(page.locator('header')).toHaveCSS('border-bottom-color', 'rgb(73, 97, 118)');

  await page.goto('/?page=account');
  await page.getByRole('radio', { name: 'System', exact: true }).check();
  await page.getByRole('link', { name: 'What’s new', exact: true }).click();
  await expect(body).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(body).toHaveCSS('background-color', 'rgb(16, 31, 44)');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(body).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(back).toHaveCSS('color', 'rgb(0, 126, 149)');
});

test('a full story stays readable on a white phone page when its image is missing', async t => {
  const entry: Announcement = {
    ...focus, action: undefined,
    title: 'Read your previous weekly updates while planning the week ahead',
    images: [{ filename: 'unavailable.webp', alt: 'Previous updates beside your weekly plan' }],
    body: [{ type: 'image', index: 0 }, ...focus.body],
  };
  const { page } = await visit(t, async () => [entry]);
  await page.goto('/?page=account');
  await page.getByRole('radio', { name: 'Light', exact: true }).check();
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/whats-new');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('main')).toHaveCSS('color', 'rgb(25, 51, 78)');
  const article = page.getByRole('article');
  await expect(article).toContainText(entry.summary);
  await expect(page.getByText('Screenshot unavailable — Previous updates beside your weekly plan')).toBeVisible();
  assert.equal(await page.locator('html').evaluate(element => element.scrollWidth), 320);
  await expect(article.getByRole('button', { name: /copy link/i })).toHaveCount(1);
  await expect(article.getByRole('link')).toHaveCount(0);
  await expect(page.getByText('See how', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Show less', { exact: true })).toHaveCount(0);
});

test('dark device preferences retain readable session alerts and retry hover', async t => {
  let fail = true;
  const { f, page } = await visit(t, async () => {
    if (fail) throw Error('unavailable');
    return [focus];
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/whats-new');
  const retry = page.getByRole('button', { name: 'Try again' });
  await retry.hover();
  await expect(retry).toHaveCSS('background-color', 'rgb(38, 60, 77)');
  await expect(retry).toHaveCSS('color', 'rgb(228, 237, 245)');
  fail = false;
  await retry.click();
  await expect(page.getByRole('article')).toBeVisible();
  await f.admin.query('UPDATE sessions SET expires_at=now() WHERE user_id=$1', [f.ids.member]);
  await page.evaluate("window.dispatchEvent(new Event('focus'))");
  await expect(page.getByRole('alert')).toHaveCSS('background-color', 'rgb(28, 48, 65)');
  await expect(page.getByRole('link', { name: 'Sign in again' })).toHaveCSS('color', 'rgb(105, 210, 223)');
});

test('authored third-level headings stay below the announcement title', async t => {
  const { page } = await visit(t, async () => [{
    ...focus, body: [{ type: 'markdown', markdown: '### Steps\n\nChoose a goal.' }],
  }]);
  await page.goto('/whats-new');
  await expect(page.getByRole('heading', { name: focus.title, level: 3 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Steps', level: 4 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Steps' })).toHaveCSS('font-size', '18px');
  await expect(page.getByRole('heading', { name: focus.title })).not.toHaveCSS('font-size', '18px');
});

test('sharing copies the absolute post URL with a temporary chip and no navigation', async t => {
  const { page, f } = await visit(t, async () => [focus]);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 720 });
    await page.goto('/whats-new');
    const share = page.getByRole('button', { name: 'Copy link to ' + focus.title });
    await share.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status')).toHaveText('Link copied');
    await expect(page.getByRole('status')).toHaveCSS('transition-timing-function', 'ease-out');
    assert.equal(await page.evaluate('navigator.clipboard.readText()'), f.origin + '/whats-new#root');
    await expect(page).toHaveURL(f.origin + '/whats-new');
    await expect(share).toBeFocused();
    await expect.poll(() => page.evaluate("Number(getComputedStyle(document.querySelector('[role=status]')).opacity)"), { intervals: [50] }).toBeLessThan(1);
    await expect(page.getByRole('status')).toHaveCount(0, { timeout: 6000 });
  }
  await page.evaluate("Object.defineProperty(navigator.clipboard, 'writeText', { value: () => Promise.reject(new Error('denied')) })");
  await page.getByRole('button', { name: 'Copy link to ' + focus.title }).click();
  await expect(page.getByRole('status')).toHaveText('Couldn’t copy link. Please try again.');
});

test('sharing handles unavailable clipboard APIs and reports a failed copy truthfully', async t => {
  const { page, f } = await visit(t, async () => [focus]);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript("Object.defineProperty(navigator, 'clipboard', { value: undefined })");
  await page.goto('/whats-new');
  await page.getByRole('button', { name: 'Copy link to ' + focus.title }).click();
  await expect(page.getByRole('status')).toHaveText('Link copied');
  const reader = await page.context().newPage();
  await reader.goto(f.origin + '/whats-new');
  assert.equal(await reader.evaluate('navigator.clipboard.readText()'), f.origin + '/whats-new#root');
  await reader.close();
  await page.evaluate("Object.defineProperty(document, 'execCommand', { value: () => false })");
  await page.getByRole('button', { name: 'Copy link to ' + focus.title }).click();
  await expect(page.getByRole('status')).toHaveText('Couldn’t copy link. Please try again.');
  await expect(page).toHaveURL(f.origin + '/whats-new');
});

test('copying different posts replaces feedback with the latest result', async t => {
  const other: Announcement = { ...focus, id: 'other', title: 'Share another update' };
  const { page } = await visit(t, async () => [focus, other]);
  await page.goto('/whats-new');
  const upper = page.getByRole('button', { name: 'Copy link to ' + other.title });
  const lower = page.getByRole('button', { name: 'Copy link to ' + focus.title });
  await page.evaluate("Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.resolve() }, configurable: true })");
  await lower.click();
  await expect(page.getByRole('status')).toHaveText('Link copied');
  await page.evaluate("navigator.clipboard.writeText = () => Promise.reject(new Error('denied'))");
  await upper.click();
  await expect(page.getByRole('status')).toHaveCount(1);
  await expect(page.getByRole('status')).toHaveText('Couldn’t copy link. Please try again.');
  await page.evaluate("navigator.clipboard.writeText = () => Promise.resolve()");
  await lower.click();
  await expect(page.getByRole('status')).toHaveCount(1);
  await expect(page.getByRole('status')).toHaveText('Link copied');
});

test('an older pending copy cannot replace a newer post’s result', async t => {
  const other: Announcement = { ...focus, id: 'other', title: 'Share another update' };
  const { page } = await visit(t, async () => [focus, other]);
  await page.goto('/whats-new');
  await page.evaluate("Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => new Promise(resolve => { window.finishOldCopy = resolve; }) }, configurable: true })");
  await page.getByRole('button', { name: 'Copy link to ' + focus.title }).click();
  await page.evaluate("navigator.clipboard.writeText = () => Promise.reject(new Error('denied'))");
  await page.getByRole('button', { name: 'Copy link to ' + other.title }).click();
  await expect(page.getByRole('status')).toHaveText('Couldn’t copy link. Please try again.');
  await page.evaluate("window.finishOldCopy()");
  await expect(page.getByRole('status')).toHaveCount(1);
  await expect(page.getByRole('status')).toHaveText('Couldn’t copy link. Please try again.');

  await page.evaluate("navigator.clipboard.writeText = () => new Promise((_resolve, reject) => { window.finishOldCopy = () => reject(new Error('denied')); })");
  await page.getByRole('button', { name: 'Copy link to ' + focus.title }).click();
  await expect(page.getByRole('status')).toHaveCount(0);
  await page.evaluate("navigator.clipboard.writeText = () => Promise.resolve()");
  await page.getByRole('button', { name: 'Copy link to ' + other.title }).click();
  await expect(page.getByRole('status')).toHaveText('Link copied');
  await page.evaluate("window.finishOldCopy()");
  await expect(page.getByRole('status')).toHaveCount(1);
  await expect(page.getByRole('status')).toHaveText('Link copied');
});

test('a recording waits for keyboard activation, plays inline and keeps a readable fallback', async t => {
  const alt = 'The sidebar closes and the Guide opens.';
  const entry: Announcement = {
    ...focus, type: 'feature',
    body: [...focus.body, { type: 'image', index: 0 }],
    images: [{ filename: 'demo.webp', recording: 'demo.webm', alt }],
  };
  const { page, directory } = await visit(t, async () => [entry]);
  const folder = join(directory, 'root');
  await mkdir(folder);
  await sharp({ create: { width: 96, height: 64, channels: 3, background: 'teal' } }).webp().toFile(join(folder, 'demo.webp'));
  const clip = join(folder, 'demo.webm');
  await copyFile('server/test-fixtures/demo.webm', clip);
  const requests: string[] = [];
  page.on('request', req => { if (req.url().endsWith('.webm')) requests.push(req.url()); });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await page.goto('/whats-new');
  const play = page.getByRole('button', { name: 'Play recording: ' + alt });
  await expect(play).toBeVisible({ timeout: 2500 });
  await expect(page.getByText(alt)).toBeVisible();
  assert.equal(requests.length, 0);
  await play.focus();
  await page.keyboard.press('Enter');
  const video = page.locator('video');
  await expect(video).toBeFocused();
  await expect.poll(() => page.evaluate('document.querySelector("video").currentTime')).toBeGreaterThan(0);
  await expect(video).toHaveJSProperty('controls', true);
  await expect(video).toHaveJSProperty('playsInline', true);
  await expect(video).toHaveJSProperty('loop', false);
  assert.ok(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'));
  await rm(clip);
  await page.reload();
  await play.click();
  await expect(page.getByText('Recording unavailable.')).toBeVisible();
  await expect(page.getByText(alt)).toBeVisible();
  await expect(page.locator('article img')).toBeVisible();
});
