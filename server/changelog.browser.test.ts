import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import express from 'express';
import { coachingFixture } from './coach-test-support.js';
import { resolveFeatureConfig } from './features.js';

test('a stale changelog flag and bookmark cannot restore department publishing', async t => {
  const flags = resolveFeatureConfig({ LANTERN_FEATURES: 'changelog=on' }, 'local');
  const f = await coachingFixture(undefined, flags);
  t.after(() => f.close());
  f.app.use(express.static('dist/client'));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL: f.origin });
  await page.context().addCookies([{ name: 'lantern-session', value: 'member', url: f.origin }]);
  await page.goto('/?page=changelog');
  await expect(page.getByRole('link', { name: 'My week', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Changelog' })).toHaveCount(0);
  await expect(page).toHaveTitle(/Position focuses/);
  assert.equal((await page.request.get('/api/changelog')).status(), 404);
  assert.equal((await page.request.post('/api/changelog/entries', { data: {}, headers: { Origin: f.origin } })).status(), 404);
  assert.deepEqual(flags.unknown, ['changelog']);
});
