import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, writeFile, chmod, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Writable} from 'node:stream';
import {validateConfig} from './publish.ts';
const TOKEN = 'lantern_availability_' + 'a'.repeat(43);
const ROOT = new URL('.', import.meta.url).pathname;
test('publisher validates origin and dedicated credential', () => {
  for (const origin of ['http://example.com', 'https://user:pass@example.com', 'https://example.com/', 'https://example.com/path', 'https://example.com?secret=1', 'https://example.com#x']) assert.throws(() => validateConfig({origin, token: TOKEN}));
  for (const token of ['wrong', true, 'lantern_availability_short']) assert.throws(() => validateConfig(Object.assign({origin: 'https://example.com', token: ''}, {token})));
});
test('publisher CLI private fd imports retries and failures without credential disclosure or redirects', async t => {
  let requests = 0, mode = 201, redirected = 0;
  const server = createServer(async (req, res) => {
    if (req.url === '/redirected') {redirected++; res.end(); return;}
    requests++;
    assert.equal(req.headers.authorization, 'Bearer ' + TOKEN);
    assert.equal(req.headers['user-agent'], 'Lantern-Availability-Importer/1.0');
    let body = ''; for await (const chunk of req) body += chunk;
    assert.equal(JSON.parse(body).complete, true);
    res.writeHead(mode, mode === 302 ? {Location: '/redirected'} : {}); res.end('{}');
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {server.closeAllConnections(); return new Promise(resolve => server.close(resolve));});
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  async function run(payload: unknown) {
    const child = spawn(process.execPath, [join(ROOT, 'publish.ts'), 'publish', '--config-fd', '3'], {stdio: ['pipe', 'pipe', 'pipe', 'pipe']});
    let stdout = '', stderr = ''; child.stdout.on('data', c => {stdout += c;}); child.stderr.on('data', c => {stderr += c;});
    const ended = once(child, 'close'); assert.ok(child.stdio[3] instanceof Writable);
    child.stdio[3].end(JSON.stringify({origin, token: TOKEN})); child.stdin.end(JSON.stringify(payload));
    const [code] = await ended; assert.ok(!(stdout + stderr).includes(TOKEN)); return {code, stdout};
  }
  const payload = {complete: true, records: []};
  assert.equal((await run(payload)).code, 0); mode = 200; assert.equal((await run(payload)).code, 0);
  const before = requests; assert.equal((await run({complete: false})).code, 1); assert.equal(requests, before);
  for (mode of [302, 401, 409, 500]) assert.equal((await run(payload)).code, 1);
  assert.equal(redirected, 0);
});
test('keyring adapter looks up the explicit schema using a synthetic executable only', async t => {
  const home = await mkdtemp(join(tmpdir(), 'lantern-keyring-')); t.after(() => rm(home, {recursive: true, force: true}));
  const path = join(home, 'secret-tool');
  await writeFile(path, `#!${process.execPath}\nif(process.argv.slice(2).join(' ')!=='lookup xdg:schema org.lantern.AvailabilityImporter application lantern service availability-import')process.exit(1);console.log(JSON.stringify({origin:'https://example.com',token:'${TOKEN}'}));`);
  await chmod(path, 0o700);
  const child = spawn(process.execPath, [join(ROOT, 'publish.ts'), 'check'], {env: {...process.env, HOME: home, PATH: home}});
  const ended = once(child, 'close'); let output = ''; child.stdout.on('data', c => {output += c;}); child.stderr.resume();
  assert.equal((await ended)[0], 0); assert.match(output, /configuration is available/); assert.ok(!output.includes(TOKEN));
});
test('missing keyring adapter fails with sanitized output', async t => {
  const home = await mkdtemp(join(tmpdir(), 'lantern-no-keyring-')); t.after(() => rm(home, {recursive: true, force: true}));
  const child = spawn(process.execPath, [join(ROOT, 'publish.ts'), 'check'], {env: {...process.env, HOME: home, PATH: home}});
  const ended = once(child, 'close'); let output = '', error = '';
  child.stdout.on('data', c => {output += c;}); child.stderr.on('data', c => {error += c;});
  assert.equal((await ended)[0], 1); assert.equal(output, '');
  assert.match(error, /^Importer could not complete\./); assert.doesNotMatch(error, /node:|ENOENT|at /);
});
test('publisher canonicalizes previously accepted origin spellings without permitting URL extras', () => {
  for (const origin of ['https://example.com:443', 'https://EXAMPLE.com']) assert.equal(validateConfig({origin, token: TOKEN}).origin, 'https://example.com');
});
test('cancelled publication never starts an HTTP write', async () => {
  const {publish} = await import('./publish.ts');
  const controller = new AbortController(); controller.abort(Error('interrupted'));
  let requests = 0;
  await assert.rejects(publish({source: 'ipayroll', complete: true, observedAt: '2026-12-16T00:00:00Z', coverageStart: '2026-12-16', coverageEnd: '2026-12-16', records: []}, {origin: 'https://example.com', token: TOKEN}, async () => {requests++; return new Response('{}', {status: 201});}, controller.signal));
  assert.equal(requests, 0);
});
