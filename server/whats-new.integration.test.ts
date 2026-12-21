import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { packagedAnnouncements } from './whats-new.js';
import type { Announcement } from './whats-new-catalogue.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coachingFixture } from './coach-test-support.js';

const feed = '/whats-new.json';

test('active members in different departments can read an empty private feed', async t => {
  const fixture = await coachingFixture(undefined, undefined, {
    defaultFeatures: false,
    whatsNew: { entries: async () => [], directory: 'whats-new' },
  });
  t.after(() => fixture.close());
  for (const role of ['member', 'outsider']) {
    const response = await fixture.request(role, feed);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await response.json(), { version: 1, product: 'Lantern', entries: [] });
  }
});

const older = {
  id: 'more-room', type: 'fix', title: 'More room', summary: 'Use the full width.', date: '2026-01-01',
  body: [{ type: 'markdown', markdown: 'Try the sidebar.' }], images: [],
} satisfies Announcement;
const newer = { ...older, id: 'zebra', date: '2099-02-01' };
const illustrated = {
  ...newer, id: 'action', action: { label: 'Open focuses', url: '/?page=focuses' },
  body: [
    ...older.body, { type: 'image', index: 0 },
    { type: 'markdown', markdown: 'Then **expand** it.' }, { type: 'image', index: 1 },
  ],
  images: [{ filename: 'collapsed.webp', alt: 'Collapsed sidebar' }, { filename: 'open.webp', alt: 'Full sidebar' }],
} satisfies Announcement;
const image = '/whats-new/images/action/collapsed.webp';

test('feed exposes only v1 fields in calendar and stable ID order with configured-origin links', async t => {
  const fixture = await coachingFixture(undefined, undefined, {
    whatsNew: { entries: async () => [older, newer, illustrated], directory: 'whats-new' },
  });
  t.after(() => fixture.close());
  const { origin } = fixture;
  const response = await fetch(origin.replace('127.0.0.1', 'localhost') + feed, {
    headers: { Cookie: 'lantern-session=member', 'X-Forwarded-Host': 'other.example.test' },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    version: 1, product: 'Lantern', entries: [
      {
        ...illustrated, url: origin + '/whats-new#action',
        action: { label: 'Open focuses', url: origin + '/?page=focuses' },
        images: [
          { url: origin + image, alt: 'Collapsed sidebar' },
          { url: origin + '/whats-new/images/action/open.webp', alt: 'Full sidebar' },
        ],
      },
      { ...newer, url: origin + '/whats-new#zebra' },
      { ...older, url: origin + '/whats-new#more-room' },
    ],
  });
});

test('only the exact published image paths serve bytes, including after an asset disappears', async t => {
  const root = await mkdtemp(join(tmpdir(), 'lantern-package-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'whats-new');
  const folder = join(directory, illustrated.id);
  await mkdir(folder, { recursive: true });
  const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } }).webp().toBuffer();
  const file = join(folder, 'collapsed.webp');
  await writeFile(file, bytes);
  await writeFile(join(folder, 'unlisted.webp'), bytes);
  await writeFile(join(directory, 'catalogue.json'), JSON.stringify([illustrated, older]));
  const f = await coachingFixture(undefined, undefined, { whatsNew: packagedAnnouncements(directory) });
  t.after(() => f.close());
  f.app.use((_req, res) => res.send('static fallback'));
  const response = await f.request('member', image);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  const copied = (await (await f.request('peer', feed)).json()).entries[0].images[0].url;
  assert.equal(copied, f.origin + image);
  await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [f.ids.peer]);
  const denied = await fetch(copied, { headers: { Cookie: 'lantern-session=peer' } });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('cache-control'), 'private, no-store');
  async function missing(path: string) {
    const response = await f.request('member', path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await response.json(), { error: 'Not found.' });
  }
  for (const path of [
    'removed/collapsed.webp', 'more-room/collapsed.webp', 'action/unlisted.webp', 'action/open.webp',
    'action/index.md', 'action/%2e%2e%2fcatalogue.json', 'action%2fcollapsed.webp', 'action/%zz',
    'action/collapsed.webp/extra', 'action//collapsed.webp', 'action', '',
  ]) await missing('/whats-new/images/' + path);
  await missing('/whats-new/images%2Faction/collapsed.webp');
  await missing('/whats-new/images');
  await missing('/whats-new.json/extra');
  await rm(file);
  await missing(image);
  await symlink(join(folder, 'unlisted.webp'), file);
  await missing(image);
  await rm(folder, { recursive: true });
  await writeFile(join(root, 'collapsed.webp'), bytes);
  await symlink(root, folder);
  await missing(image);
});

test('authorization precedes catalogue lookup and is checked again for every copied link', async t => {
  let reads = 0;
  const f = await coachingFixture(undefined, undefined, {
    whatsNew: { directory: 'whats-new', entries: async () => { reads++; throw new Error('private path'); } },
  });
  t.after(() => f.close());
  async function check(status: number, headers: Record<string, string> = {}) {
    for (const path of [feed, image]) {
      const response = await fetch(f.origin + path, { headers });
      assert.equal(response.status, status, path);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.doesNotMatch(await response.text(), /private path|example.test|collapsed.webp/);
    }
  }
  const session = { Cookie: 'lantern-session=member' };
  await check(401);
  await check(401, { Authorization: 'Bearer example' });
  await check(401, { ...session, Authorization: 'Bearer example' });
  await f.admin.query("UPDATE sessions SET expires_at=now() WHERE user_id=$1", [f.ids.peer]);
  await check(401, { Cookie: 'lantern-session=peer' });
  await f.admin.query("DELETE FROM approved_emails WHERE email='outsider@example.test'");
  await check(401, { Cookie: 'lantern-session=outsider' });
  await f.admin.query('UPDATE users SET suspended_at=now() WHERE id=$1', [f.ids.member]);
  await check(403, session);
  await f.admin.query('UPDATE users SET suspended_at=NULL WHERE id=$1', [f.ids.member]);
  assert.equal(reads, 0);
  await check(503, session);
  assert.equal(reads, 2);
  await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [f.ids.member]);
  await check(403, session);
  assert.equal(reads, 2);
});

test('malformed requests remain private even when body parsing fails before session checks', async t => {
  const f = await coachingFixture();
  t.after(() => f.close());
  for (const path of [feed, image]) {
    const response = await fetch(f.origin + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
    });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
  }
});

test('the page checks current membership before handing off to the frontend', async t => {
  const f = await coachingFixture();
  t.after(() => f.close());
  f.app.get('/index.html', (_req, res) => res.send('app shell'));
  const page = await f.request('member', '/whats-new');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'private, no-store');
  assert.equal(await page.text(), 'app shell');
  await f.admin.query('UPDATE users SET suspended_at=now() WHERE id=$1', [f.ids.member]);
  assert.equal((await f.request('member', '/whats-new')).status, 403);
  await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [f.ids.peer]);
  const denied = await f.request('peer', '/whats-new?signInError=1');
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('cache-control'), 'private, no-store');
  assert.doesNotMatch(await denied.text(), /app shell/);
});

test('recordings use the member-only allowlist and support browser seek requests', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'lantern-clips-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const folder = join(directory, 'action');
  await mkdir(folder);
  const file = join(folder, 'collapsed.webm');
  await writeFile(file, '0123456789');
  const entry = { ...illustrated, images: [{ ...illustrated.images[0]!, recording: 'collapsed.webm' }, illustrated.images[1]!] };
  const f = await coachingFixture(undefined, undefined, { whatsNew: { entries: async () => [entry], directory } });
  t.after(() => f.close());
  const url = f.origin + image.replace('.webp', '.webm');
  const media = (await (await f.request('member', feed)).json()).entries[0].images[0];
  assert.deepEqual(media, { url: f.origin + image, alt: 'Collapsed sidebar', recordingUrl: url });
  const get = (range?: string) => fetch(url, { headers: { Cookie: 'lantern-session=member', ...(range && { Range: range }) } });
  const all = await get();
  assert.equal(all.headers.get('content-type'), 'video/webm');
  assert.equal(all.headers.get('accept-ranges'), 'bytes');
  assert.equal(await all.text(), '0123456789');
  const partial = await get('bytes=2-4');
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('cache-control'), 'private, no-store');
  assert.equal(partial.headers.get('content-range'), 'bytes 2-4/10');
  assert.equal(await partial.text(), '234');
  assert.equal((await get('bytes=20-')).status, 416);
  assert.equal((await fetch(url)).status, 401);
  await writeFile(join(folder, 'hidden.webm'), 'private');
  assert.equal((await f.request('member', '/whats-new/images/action/hidden.webm')).status, 404);
  await rm(file);
  await symlink(join(folder, 'hidden.webm'), file);
  assert.equal((await get()).status, 404);
  await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [f.ids.member]);
  assert.equal((await get('bytes=0-')).status, 403);
});
