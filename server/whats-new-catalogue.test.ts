import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { buildCatalogue, readCatalogue } from './whats-new-catalogue.js';

const fix = `---
id: fix-dates
title: Correct dates
date: 2024-02-29
summary: >
  See the right day
  in your timezone.
type: fix
---
Read the [Guide](/?page=guide) for **examples**.`;

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'lantern-catalogue-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'whats-new');
  async function add(id: string, text: string) {
    const directory = join(source, id);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'index.md'), text);
    return directory;
  }
  return { root, source, add };
}

test('a text-only fix needs no action or screenshot', async (t) => {
  const { source, add } = await fixture(t);
  await add('fix-dates', fix);
  assert.deepEqual(await buildCatalogue(source), [
    {
      id: 'fix-dates',
      title: 'Correct dates',
      date: '2024-02-29',
      type: 'fix',
      summary: 'See the right day in your timezone.',
      body: [{ type: 'markdown', markdown: 'Read the [Guide](/?page=guide) for **examples**.' }],
      images: [],
    },
  ]);
});

const illustrated = `---
id: more-room
title: More room
date: 2026-12-15
summary: Collapse the sidebar.
type: improvement
action:
  label: Open position focuses
  url: /?page=focuses
---
## Try it

- Select **Collapse**.
- Keep *writing*.

![A collapsed sidebar](collapsed.webp)

Select Expand to see the labels again.

![The expanded sidebar](expanded.webp)`;

async function illustrate(add: Awaited<ReturnType<typeof fixture>>['add']) {
  const dir = await add('more-room', illustrated);
  for (const filename of ['collapsed.webp', 'expanded.webp']) {
    await sharp({ create: { width: 8, height: 8, channels: 3, background: 'white' } })
      .webp()
      .toFile(join(dir, filename));
  }
  return dir;
}

test('interleaved illustrations preserve Markdown, reading order and action', async (t) => {
  const { source, add } = await fixture(t);
  await illustrate(add);
  assert.deepEqual(await buildCatalogue(source), [
    {
      id: 'more-room',
      title: 'More room',
      date: '2026-12-15',
      type: 'improvement',
      summary: 'Collapse the sidebar.',
      action: { label: 'Open position focuses', url: '/?page=focuses' },
      body: [
        { type: 'markdown', markdown: '## Try it\n\n- Select **Collapse**.\n- Keep *writing*.' },
        { type: 'image', index: 0 },
        { type: 'markdown', markdown: 'Select Expand to see the labels again.' },
        { type: 'image', index: 1 },
      ],
      images: [
        { filename: 'collapsed.webp', alt: 'A collapsed sidebar' },
        { filename: 'expanded.webp', alt: 'The expanded sidebar' },
      ],
    },
  ]);
});

test('metadata errors identify the offending source and field', async (t) => {
  const { source, add } = await fixture(t);
  for (const [before, after, error] of [
    ['---', '', 'frontmatter'],
    ['id: fix-dates', 'id: other', 'id'],
    ['title: Correct dates', 'title: "  "', 'title'],
    ['2024-02-29', '2023-02-29', 'date'],
    ['2024-02-29', '2024-2-2', 'date'],
    ['summary: >', 'summary: true\nother: >', 'other'],
    ['summary: >\n  See the right day\n  in your timezone.', 'summary: []', 'summary'],
    ['type: fix', 'type: news', 'type'],
    ['type: fix', 'type: fix\nflag: sidebar-collapse', 'Unexpected field flag'],
    ['type: fix', 'type: fix\nflag: unknown', 'Unexpected field flag'],
    ['type: fix', 'type: fix\naction: { label: Read }', 'url'],
    ['type: fix', 'type: fix\naction: { url: / }', 'label'],
    ['type: fix', 'type: fix\naction: { label: Read, url: https://example.org }', 'url'],
    ['type: fix', 'type: fix\naction: { label: Read, url: /, foo: true }', 'foo'],
    ['type: fix', 'type: fix\ntype: feature', 'unique'],
  ] as const) {
    await add('fix-dates', fix.replace(before, after));
    await assert.rejects(buildCatalogue(source), new RegExp('fix-dates/index.md: .*' + error, 'i'), after);
  }
  await add('fix-dates', fix);
  await add('second-entry', fix);
  await assert.rejects(buildCatalogue(source), /second-entry\/index.md: .*id/i);
  await rm(join(source, 'second-entry'), { recursive: true });
  await add('Bad_ID', fix.replace('fix-dates', 'Bad_ID'));
  await assert.rejects(buildCatalogue(source), /Bad_ID\/index.md: .*id/i);
});

test('inline links preserve Lantern repository files and section anchors', async (t) => {
  const { source, add } = await fixture(t);
  const links = [
    '[Setup guide](https://github.com/JesusFilm/lantern/blob/main/docs/api/mcp-access.md#connect-for-position-focus-in-production)',
    '[Source](https://github.com/JesusFilm/lantern/blob/e5a3001/server/whats-new.ts#L20-L35)',
    '[Readme](https://github.com/JesusFilm/lantern/blob/main/README.md)',
  ].join(' ');
  await add('fix-dates', fix + '\n\n' + links);
  const [entry] = await buildCatalogue(source);
  assert.deepEqual(entry?.body, [
    { type: 'markdown', markdown: 'Read the [Guide](/?page=guide) for **examples**.\n\n' + links },
  ]);
});

test('the GitHub exception is limited to inline file links in JesusFilm/lantern', async (t) => {
  const { source, add } = await fixture(t);
  const repo = 'https://github.com/JesusFilm/lantern';
  const file = repo + '/blob/main/README.md';
  for (const url of [
    file.replace('https:', 'http:'),
    file.replace('github.com', 'github.com.example.org'),
    file.replace('github.com', 'user@github.com'),
    file.replace('github.com', 'github.com:8443'),
    file.replace('JesusFilm', 'another-owner'),
    file.replace('lantern', 'lantern-copy'),
    repo + '/issues/416', repo + '/tree/main/docs', repo + '/blob/main/',
    repo + '/blob/main/../../../../other/repo', repo + '/blob/main/%2e%2e/file',
    repo + '/blob/main/a%2Fb', repo + '/blob/main/%00', file + '?raw=true',
  ]) {
    await add('fix-dates', fix.replace('/?page=guide', url));
    await assert.rejects(buildCatalogue(source), /fix-dates\/index.md: /, url);
  }
  await add('fix-dates', fix.replace('type: fix', `type: fix\naction: { label: Open, url: ${file} }`));
  await assert.rejects(buildCatalogue(source), /root-relative Lantern url/);
  await add('fix-dates', fix + `\n\n![Image](${repo}/blob/main/image.webp)`);
  await assert.rejects(buildCatalogue(source), /local WebP/);
});

test('rejects unsupported Markdown and unsafe destinations', async (t) => {
  const { source, add } = await fixture(t);
  for (const text of [
    '',
    '<iframe src="/"></iframe>',
    '**Do <b>this</b>**',
    '> quote',
    '    code',
    '- [Open](javascript:alert(1))',
    '## [Site](//example.org)',
    '[Site](/&#92;example.org)',
    '[Site](/../outside)',
    '[Site](/%2fexample.org)',
    '[Site](https://example.org)',
    '[Read][guide]\n\n[guide]: https://example.org',
  ] as const) {
    await add('fix-dates', fix.slice(0, fix.indexOf('Read the')) + text);
    await assert.rejects(buildCatalogue(source), /fix-dates\/index.md: /, text);
  }
});

test('screenshots need standalone paragraphs, useful alt text, body text and local WebP paths', async (t) => {
  const { source, add } = await fixture(t);
  const directory = await illustrate(add);
  const frontmatter = illustrated.slice(0, illustrated.indexOf('## Try it'));
  for (const [body, diagnostic] of [
    ['Look ![A sidebar](collapsed.webp)', /more-room\/index.md: Place each screenshot in its own paragraph/],
    ['![No entry text](collapsed.webp)', /more-room\/index.md: Missing announcement body text/],
    ['See below.\n\n![](collapsed.webp)', /more-room\/index.md: Missing or invalid screenshot alt text/],
    ['See below.\n\n![ ](collapsed.webp)', /more-room\/index.md: Missing or invalid screenshot alt text/],
  ] as const) {
    await writeFile(join(directory, 'index.md'), frontmatter + body);
    await assert.rejects(buildCatalogue(source), diagnostic, body);
  }
  for (const path of ['../shot.webp', 'shot.png', 'https://example.org/shot.webp', 'sub/shot.webp']) {
    await writeFile(join(directory, 'index.md'), frontmatter + `See below.\n\n![Sidebar](${path})`);
    await assert.rejects(
      buildCatalogue(source),
      /more-room\/index.md: Expected a local WebP screenshot filename/,
      path,
    );
  }
});

test('checks every referenced WebP, including size and decodability', async (t) => {
  const { source, add } = await fixture(t);
  const dir = await illustrate(add);
  const path = join(dir, 'expanded.webp');
  await rm(path);
  await assert.rejects(buildCatalogue(source), /more-room\/.*expanded.webp/);
  await writeFile(path, Buffer.alloc(500 * 1024 + 1));
  await assert.rejects(buildCatalogue(source), /expanded.webp.*500 KiB/);
  await writeFile(path, 'RIFFxxxxWEBP');
  await assert.rejects(buildCatalogue(source), /expanded.webp.*WebP/);
  await sharp(join(dir, 'collapsed.webp'))
    .png()
    .toBuffer()
    .then((data) => writeFile(path, data));
  await assert.rejects(buildCatalogue(source), /expanded.webp.*WebP/);
});

test('never follows symlinks in the source tree', async (t) => {
  const { source, add, root } = await fixture(t);
  const dir = await illustrate(add);
  for (const path of [join(dir, 'expanded.webp'), join(dir, 'index.md'), dir, source]) {
    const moved = join(root, 'elsewhere');
    await rename(path, moved);
    await symlink(moved, path);
    await assert.rejects(buildCatalogue(source), /whats-new.*symlink/i);
    await rm(path);
    await rename(moved, path);
  }
});

test('the check is read-only and packaging replaces stale private output with only approved assets', async (t) => {
  const { root, source, add } = await fixture(t);
  const check = (...args: string[]) =>
    promisify(execFile)(
      process.execPath,
      ['--import', import.meta.resolve('tsx'), resolve('server/check-whats-new.ts'), ...args],
      { cwd: root },
    );
  const output = join(root, 'dist/whats-new');
  await check('--package');
  assert.deepEqual(JSON.parse(await readFile(join(output, 'catalogue.json'), 'utf8')), []);
  const dir = await illustrate(add);
  await writeFile(join(dir, 'unreferenced.webp'), 'unused');
  await check();
  assert.deepEqual(await readdir(output), ['catalogue.json']);
  await check('--package');
  assert.deepEqual(await readCatalogue(output), await buildCatalogue(source));
  assert.deepEqual(await readdir(join(root, 'dist')), ['whats-new']);
  assert.deepEqual((await readdir(join(output, 'more-room'))).sort(), ['collapsed.webp', 'expanded.webp']);
  assert.deepEqual(
    await readFile(join(output, 'more-room/expanded.webp')),
    await readFile(join(dir, 'expanded.webp')),
  );
  await rm(join(dir, 'expanded.webp'));
  await assert.rejects(check('--package'), /expanded.webp/);
  await rm(dir, { recursive: true });
  await check('--package');
  assert.deepEqual(await readdir(output), ['catalogue.json']);
});

test('a screenshot description cannot consist of raw HTML', async (t) => {
  const { source, add } = await fixture(t);
  const dir = await illustrate(add);
  await writeFile(join(dir, 'index.md'), illustrated.replace('A collapsed sidebar', '<b></b>'));
  await assert.rejects(buildCatalogue(source), /more-room\/index.md: .*HTML.*alt text/i);
});
