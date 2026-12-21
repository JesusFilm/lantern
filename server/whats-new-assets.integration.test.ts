import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { build, createServer, isFileServingAllowed } from 'vite';
import { coachingFixture } from './coach-test-support.js';

test('development servers never expose announcement source or packaged files', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lantern-private-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = [
    'whats-new/example/index.md',
    'whats-new/example/test.webp',
    'whats-new/example/demo.webm',
    'dist/whats-new/catalogue.json',
    'dist/whats-new/example/test.webp',
  ];
  for (const file of files) {
    await mkdir(join(root, file, '..'), { recursive: true });
    await writeFile(join(root, file), '{"body":"private announcement"}');
  }
  for (const configFile of ['vite.config.ts', 'tools/guide-preview/vite.config.ts']) {
    const fixture = await coachingFixture();
    t.after(() => fixture.close());
    const vite = await createServer({
      configFile: resolve(configFile),
      root,
      logLevel: 'silent',
      optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true, hmr: false, ws: false },
    });
    t.after(() => vite.close());
    fixture.app.use(vite.middlewares);
    for (const file of files) {
      for (const url of ['/' + file, '/@fs/' + join(root, file), '/' + file.replace('whats', '%77hats')]) {
        for (const query of ['', '?raw', '?import', '?inline', '?url']) {
          const response = await fetch(fixture.origin + url + query, { redirect: 'manual' });
          assert.ok([403, 404].includes(response.status), configFile + ' ' + url + query + ': ' + response.status);
        }
      }
    }
  }
});

test('an accidental client import cannot put announcements in browser bundles or source maps', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lantern-bundle-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'whats-new/example'), { recursive: true });
  await writeFile(join(root, 'whats-new/example/index.md'), 'private announcement');
  await writeFile(join(root, 'index.html'), '<script type="module" src="/main.js"></script>');
  await writeFile(
    join(root, 'main.js'),
    'import body from "./whats-new/example/index.md?raw"; console.log(body);',
  );
  await assert.rejects(
    build({
      configFile: resolve('vite.config.ts'),
      root,
      logLevel: 'silent',
      build: { sourcemap: true },
    }),
    /private announcement/i,
  );
});

test('Vite cannot inline or emit private screenshots through indirect asset references', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lantern-assets-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const script = '<script type="module" src="/main.js"></script>';
  for (const configFile of ['vite.config.ts', 'tools/guide-preview/vite.config.ts']) {
    const bundle = () =>
      build({
        configFile: resolve(configFile),
        root,
        logLevel: 'silent',
        build: { write: false, sourcemap: true, outDir: join(root, 'out') },
      });
    for (const source of ['whats-new/example', 'dist/whats-new/example']) {
      await mkdir(join(root, source), { recursive: true });
      await writeFile(join(root, source, 'test.webp'), 'private screenshot');
      await writeFile(join(root, source, 'demo.webm'), 'private recording');
      const url = './' + source + '/test.webp';
      for (const [name, html, js, css] of [
        ['JavaScript URL', script, `console.log(new URL('${url}', import.meta.url))`, ''],
        ['Normalized asset', script, `console.log(new URL('./${source}/./test.webp', import.meta.url))`, ''],
        ['HTML video', `<video src="./${source}/demo.webm"></video>`, '', ''],
        ['HTML image', `<img src="${url}">`, '', ''],
        ['CSS URL', script, 'import "./style.css"', `body { background: url(${url}?no-inline) }`],
      ] as const) {
        await writeFile(join(root, 'index.html'), html);
        await writeFile(join(root, 'main.js'), js);
        await writeFile(join(root, 'style.css'), css);
        await assert.rejects(bundle(), /private announcement/i, configFile + ' ' + name);
      }
    }
    await writeFile(join(root, 'index.html'), script);
    await writeFile(join(root, 'main.js'), 'console.log("/whats-new/images/example/test.webp")');
    await bundle();
  }
});

test('a worktree named whats-new allows ordinary modules while keeping its own announcement files private', async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'lantern-[test]-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'whats-new/lantern');
  await mkdir(join(root, 'whats-new/example'), { recursive: true });
  await writeFile(join(root, 'whats-new/example/index.md'), 'private announcement');
  await writeFile(join(root, 'index.html'), '<script type="module" src="/main.js"></script>');
  await writeFile(join(root, 'main.js'), 'console.log("ordinary client")');
  const fixture = await coachingFixture();
  t.after(() => fixture.close());
  const configFile = resolve('vite.config.ts');
  await build({ configFile, root, logLevel: 'silent', build: { write: false } });
  const vite = await createServer({
    configFile,
    root,
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false },
  });
  t.after(() => vite.close());
  fixture.app.use(vite.middlewares);
  for (const prefix of ['/', '/@fs/' + root + '/']) {
    const module = await fetch(fixture.origin + prefix + 'main.js');
    assert.equal(module.status, 200);
    assert.match(await module.text(), /ordinary client/);
    const denied = await fetch(fixture.origin + prefix + 'whats-new/example/index.md?raw');
    assert.ok([403, 404].includes(denied.status));
  }
  assert.equal(isFileServingAllowed(join(root, 'whats-new/example/index.md'), vite), false);
  assert.equal(isFileServingAllowed(join(root, 'dist/whats-new/catalogue.json'), vite), false);
});

test('guide preview protects announcement trees outside its own root', async (t) => {
  const vite = await createServer({
    configFile: resolve('tools/guide-preview/vite.config.ts'),
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, fs: { allow: [resolve('.')] } },
  });
  t.after(() => vite.close());
  assert.equal(isFileServingAllowed(resolve('client/main.tsx'), vite), true);
  assert.equal(isFileServingAllowed(resolve('whats-new/example/index.md'), vite), false);
  assert.equal(isFileServingAllowed(resolve('dist/whats-new/catalogue.json'), vite), false);
});
