import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Server} from 'node:http';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {Client, totp} from './ipayroll.ts';
import {normalize} from './normalize.ts';
function origin(server: Server): string {const address = server.address(); assert.ok(address && typeof address !== 'string'); return `http://127.0.0.1:${address.port}`;}
test('TOTP uses the known RFC test vector', () => {
  assert.equal(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59), '287082');
});
test('missing and empty source schedule quantities never become zero workdays', async t => {
  let quantity: unknown = null;
  const server = createServer((req, res) => {
    let result;
    if (req.url === '/api/v1/webkiosk') result = {organisation: {organisationNumber: 42}, internalId: 2};
    else if (req.url === '/api/v1/webkiosk/leaves/history') result = [];
    else if (req.url?.startsWith('/api/v1/webkiosk/leaves?')) result = {page: {number: 0, totalElements: 0, totalPages: 0}, content: []};
    else result = {numberOfWorkingHours: quantity, numberOfWorkingDays: quantity};
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(result));
  }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {server.closeAllConnections(); return new Promise(resolve => server.close(resolve));});
  for (quantity of [null, '', ' ', false, undefined]) {
    const client = new Client(origin(server));
    await assert.rejects(async () => {
      const collection = await client.collectPersonal('2026-12-18', '2026-12-18');
      normalize({source: 'ipayroll', complete: true, observedAt: '2026-12-16T00:00:00Z', coverageStart: '2026-12-18', coverageEnd: '2026-12-18', ...collection});
    });
  }
});
test('source destination and POST allowlist reject writes and cross-origin redirects', async t => {
  let reached = 0, forbiddenPosts = 0;
  const foreign = createServer((_req, res) => {reached++; res.end('forbidden');}); foreign.listen(0, '127.0.0.1'); await once(foreign, 'listening');
  const server = createServer((req, res) => {if (req.url === '/change-request') forbiddenPosts++; res.writeHead(302, {Location: origin(foreign) + "/secret"});res.end();}); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {for (const s of [server, foreign]) {s.closeAllConnections(); s.close();}});
  const client = new Client(origin(server));
  await assert.rejects(client.request('/change-request', {approve: 'yes'}));
  await assert.rejects(client.request('/redirect'));
  assert.equal(forbiddenPosts, 0);
  assert.equal(reached, 0);
});
