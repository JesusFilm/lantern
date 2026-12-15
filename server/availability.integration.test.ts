import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { Writable } from 'node:stream';
import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { coachingFixture } from './coach-test-support.js';
import { resolveFeatureConfig } from './features.js';

async function token(f: Awaited<ReturnType<typeof coachingFixture>>) {
  return (await (await f.request('lead', '/api/availability-tokens', 'POST', { name: 'Collector' })).json()).token as string;
}

async function submit(f: Awaited<ReturnType<typeof coachingFixture>>, credential: string, body: unknown) {
  return fetch(f.origin + '/api/v1/availability-imports', { method: 'POST', headers: {
    Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json',
  }, body: JSON.stringify(body) });
}

test('an operator-provisioned member credential imports only while its sponsor remains approved and active in its original department', async () => {
  const f = await coachingFixture();
  try {
    const credential = 'lantern_availability_' + randomBytes(32).toString('base64url');
    const tokenId = randomUUID();
    await f.admin.query(`INSERT INTO availability_tokens(id,user_id,department_id,name,token_hash,expires_at)
      SELECT $1,user_id,department_id,'Operator provisioned',$3,now()+interval '90 days'
      FROM memberships WHERE user_id=$2 AND deleted_at IS NULL`,
    [tokenId, f.ids.member, createHash('sha256').update(credential).digest('hex')]);
    const mapping = { source: 'ipayroll', externalPersonId: 'payroll-member', memberId: f.ids.member };
    assert.equal((await f.request('lead', '/api/availability-mappings', 'PUT', mapping)).status, 200);
    const snapshot = { source: 'ipayroll', complete: true, observedAt: new Date().toISOString(),
      coverageStart: '2026-12-15', coverageEnd: '2026-12-15', records: [
        { sourceId: 'approved-leave', externalPersonId: 'payroll-member', kind: 'leave', startDate: '2026-12-15', endDate: '2026-12-15' },
      ] };
    assert.equal((await submit(f, credential, snapshot)).status, 201);
    assert.equal((await (await f.request('member', '/api/my-availability')).json()).notices.length, 1);
    assert.equal((await f.request('member', '/api/availability-tokens', 'POST', { name: 'Self issued' })).status, 403);
    assert.equal((await f.request('member', '/api/availability-mappings', 'PUT', mapping)).status, 403);
    assert.equal((await fetch(f.origin + '/api/v1/team-availability?date=2026-12-15', { headers: { Authorization: 'Bearer ' + credential } })).status, 401);
    for (const [disable, restore] of [
      ["DELETE FROM approved_emails WHERE email=(SELECT lower(btrim(email)) FROM users WHERE id=$1)", "INSERT INTO approved_emails(email) SELECT lower(btrim(email)) FROM users WHERE id=$1"],
      ["UPDATE availability_tokens SET department_id=(SELECT id FROM departments WHERE name='Other') WHERE user_id=$1", 'UPDATE availability_tokens SET department_id=(SELECT department_id FROM memberships WHERE user_id=$1 AND deleted_at IS NULL) WHERE user_id=$1'],
      ['UPDATE users SET suspended_at=now() WHERE id=$1', 'UPDATE users SET suspended_at=NULL WHERE id=$1'],
      ['UPDATE memberships SET deleted_at=now() WHERE user_id=$1', 'UPDATE memberships SET deleted_at=NULL WHERE user_id=$1'],
      ["UPDATE availability_tokens SET expires_at=now()-interval '1 second' WHERE user_id=$1", "UPDATE availability_tokens SET expires_at=now()+interval '90 days' WHERE user_id=$1"],
      ['UPDATE availability_tokens SET revoked_at=now() WHERE user_id=$1', 'UPDATE availability_tokens SET revoked_at=NULL WHERE user_id=$1'],
    ]) {
      await f.admin.query(disable!, [f.ids.member]);
      assert.equal((await submit(f, credential, snapshot)).status, 401);
      await f.admin.query(restore!, [f.ids.member]);
      assert.equal((await submit(f, credential, snapshot)).status, 200);
    }
  } finally { await f.close(); }
});

test('only a career lead can create a separate revocable availability import token', async () => {
  const f = await coachingFixture();
  try {
    const path = '/api/availability-tokens';
    assert.equal((await f.request('member', path, 'POST', { name: 'Leave collector' })).status, 403);
    const response = await f.request('lead', path, 'POST', { name: 'Leave collector' });
    assert.equal(response.status, 201);
    const created = await response.json();
    assert.match(created.token, /^lantern_availability_[A-Za-z0-9_-]{43}$/);
    const listed = await (await f.request('lead', path)).json();
    assert.equal(listed.tokens.length, 1);
    assert.equal(listed.tokens[0].id, created.id);
    assert.ok(!JSON.stringify(listed).includes(created.token));
    assert.equal((await f.request('lead', `${path}/${created.id}`, 'DELETE')).status, 204);
    assert.deepEqual((await (await f.request('lead', path)).json()).tokens, []);
  } finally { await f.close(); }
});

test('failed, stale and partial imports preserve notices while complete corrections reconcile one source', async () => {
  const f = await coachingFixture();
  try {
    const credential = await token(f);
    const mapping = { source: 'slack', externalPersonId: 'slack-peer', memberId: f.ids.peer };
    assert.equal((await f.request('member', '/api/availability-mappings', 'PUT', mapping)).status, 403);
    assert.equal((await f.request('lead', '/api/availability-mappings', 'PUT', { ...mapping, memberId: f.ids.outsider })).status, 403);
    assert.equal((await f.request('lead', '/api/availability-mappings', 'PUT', mapping)).status, 200);
    const observedAt = new Date(Date.now() - 30000).toISOString();
    const snapshot = { source: 'slack', complete: true, observedAt, coverageStart: '2026-12-14', coverageEnd: '2026-12-14', records: [
      { sourceId: 'message-001', externalPersonId: 'slack-peer', kind: 'remote', startDate: '2026-12-14', endDate: '2026-12-14' },
      { sourceId: 'message-001-offline', externalPersonId: 'slack-peer', kind: 'offline', startDate: '2026-12-14', endDate: '2026-12-14', startTime: '10:30', endTime: '13:00', sourceUrl: 'https://jfp-digital.slack.com/archives/C02KWLU5DRT/p1797192654062839' },
    ] };
    assert.equal((await submit(f, credential, snapshot)).status, 201);
    const read = async () => (await (await f.request('member', '/api/team-availability?date=2026-12-14')).json()).notices;
    for (const bad of [
      { ...snapshot, complete: false, records: [] },
      { ...snapshot, observedAt: new Date(Date.now() - 60000).toISOString(), records: [] },
      { ...snapshot, records: [] },
      { ...snapshot, observedAt: new Date().toISOString(), records: [{ ...snapshot.records[0], externalPersonId: 'unknown' }] },
      { ...snapshot, records: [{ ...snapshot.records[0], sourceUrl: 'https://example.com/private' }] },
      { ...snapshot, departmentId: 'forged' },
    ]) {
      assert.ok([400, 409].includes((await submit(f, credential, bad)).status));
      assert.equal((await read()).length, 2);
    }
    assert.equal((await submit(f, credential, { ...snapshot, observedAt: new Date().toISOString(), records: [] })).status, 201);
    assert.deepEqual(await read(), []);
    await f.admin.query("UPDATE availability_tokens SET expires_at=now()-interval '1 second'");
    assert.equal((await submit(f, credential, snapshot)).status, 401);
  } finally { await f.close(); }
});

test('the local publisher imports through the real HTTP interface without exposing its credential', async () => {
  const f = await coachingFixture();
  const gateway = createServer(async (req, res) => {
    if (req.headers['user-agent'] !== 'Lantern-Availability-Importer/1.0') { res.writeHead(403); res.end(); return; }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const upstream = await fetch(f.origin + req.url, { method: 'POST', headers: {
      Authorization: req.headers.authorization ?? '', 'Content-Type': 'application/json',
    }, body: Buffer.concat(chunks) });
    res.writeHead(upstream.status, { 'Content-Type': 'application/json' }); res.end(await upstream.text());
  });
  await new Promise<void>(resolve => gateway.listen(0, '127.0.0.1', resolve));
  const address = gateway.address(); assert.ok(address && typeof address !== 'string');
  const publishOrigin = `http://127.0.0.1:${address.port}`;
  try {
    const credential = await token(f);
    await f.request('lead', '/api/availability-mappings', 'PUT', { source: 'ipayroll', externalPersonId: 'publisher-peer', memberId: f.ids.peer });
    const snapshot = { source: 'ipayroll', complete: true, observedAt: new Date().toISOString(), coverageStart: '2026-12-14', coverageEnd: '2026-12-18', records: [
      { sourceId: 'publisher-leave', externalPersonId: 'publisher-peer', kind: 'leave', startDate: '2026-12-14', endDate: '2026-12-18' },
    ] };
    async function publish(body: unknown) {
      const child = spawn('/usr/bin/python3', ['tools/availability/publish.py', 'publish', '--config-fd', '3'], { stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
      let output = '', error = '';
      child.stdout!.on('data', chunk => { output += String(chunk); });
      child.stderr!.on('data', chunk => { error += String(chunk); });
      const finished = new Promise<number | null>((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
      const configPipe = child.stdio[3]; assert.ok(configPipe instanceof Writable);
      configPipe.end(JSON.stringify({ origin: publishOrigin, token: credential }));
      child.stdin!.end(JSON.stringify(body));
      return { code: await finished, output, error };
    }
    const first = await publish(snapshot);
    assert.equal(first.code, 0, first.error);
    assert.match(first.output, /Snapshot imported/);
    assert.ok(!(first.output + first.error).includes(credential));
    assert.equal((await publish(snapshot)).code, 0);
    const view = await (await f.request('member', '/api/team-availability?date=2026-12-14')).json();
    assert.equal(view.notices.length, 1);
    const failed = await publish({ ...snapshot, complete: false });
    assert.equal(failed.code, 1);
    assert.ok(!failed.output.includes('imported'));
  } finally { gateway.closeAllConnections(); await new Promise<void>(resolve => gateway.close(() => resolve())); await f.close(); }
});

test('each member can inspect only their own imported records and source, including Google Calendar', async () => {
  const f = await coachingFixture();
  try {
    const credential = await token(f);
    for (const role of ['member', 'peer'] as const) assert.equal((await f.request('lead', '/api/availability-mappings', 'PUT', {
      source: 'google-calendar', externalPersonId: role, memberId: f.ids[role],
    })).status, 200);
    const snapshot = { source: 'google-calendar', complete: true, observedAt: new Date().toISOString(), coverageStart: '2026-12-01', coverageEnd: '2027-01-31', records: [
      { sourceId: 'event-member', externalPersonId: 'member', kind: 'out-of-office', startDate: '2026-12-21', endDate: '2026-12-23', sourceUrl: 'https://calendar.google.com/calendar/event?eid=synthetic' },
      { sourceId: 'birthday-member', externalPersonId: 'member', kind: 'birthday', startDate: '2026-12-14', endDate: '2026-12-14' },
      { sourceId: 'event-peer', externalPersonId: 'peer', kind: 'out-of-office', startDate: '2026-12-14', endDate: '2026-12-14' },
    ] };
    assert.equal((await submit(f, credential, snapshot)).status, 201);
    const response = await f.request('member', '/api/my-availability');
    assert.equal(response.status, 200);
    const own = await response.json();
    assert.equal(own.notices.length, 2);
    assert.equal(own.notices[0].source, 'google-calendar');
    assert.equal(own.notices[0].sourceId, 'event-member');
    assert.equal(own.notices[0].startDate, '2026-12-21');
    assert.ok(own.notices[0].importedAt);
    assert.equal(own.notices[1].kind, 'birthday');
    assert.equal((await f.request('lead', '/api/my-availability?memberId=' + f.ids.member)).status, 400);
    assert.deepEqual((await (await f.request('lead', '/api/my-availability')).json()).notices, []);
  } finally { await f.close(); }
});

test('the availability flag hides imports, management and reads with production defaults', async () => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({}, 'production'));
  try {
    for (const path of ['/api/availability-tokens', '/api/availability-settings', '/api/my-availability', '/api/team-availability?date=2026-12-14'])
      assert.equal((await f.request('lead', path)).status, 404);
    assert.equal((await submit(f, 'lantern_availability_' + 'a'.repeat(43), {})).status, 404);
  } finally { await f.close(); }
});

test('a scoped complete snapshot persists mapped approved leave and exposes it only to its department', async () => {
  const f = await coachingFixture();
  try {
    const credential = await token(f);
    assert.equal((await f.request('lead', '/api/availability-mappings', 'PUT', {
      source: 'ipayroll', externalPersonId: 'staff-001', memberId: f.ids.peer,
    })).status, 200);
    const snapshot = { source: 'ipayroll', complete: true, observedAt: new Date().toISOString(),
      coverageStart: '2026-12-01', coverageEnd: '2027-01-31', records: [{ sourceId: 'leave-001', externalPersonId: 'staff-001', kind: 'leave', startDate: '2026-12-14', endDate: '2026-12-18' }] };
    assert.equal((await submit(f, credential, snapshot)).status, 201);
    assert.equal((await submit(f, credential, snapshot)).status, 200, 'retry is idempotent');
    const response = await f.request('member', '/api/team-availability?date=2026-12-14');
    assert.equal(response.status, 200);
    const view = await response.json();
    assert.equal(view.notices.length, 1);
    assert.equal(view.notices[0].memberId, f.ids.peer);
    assert.equal(view.notices[0].kind, 'leave');
    assert.equal(view.notices[0].endDate, '2026-12-18');
    assert.equal((await (await f.request('outsider', '/api/team-availability?date=2026-12-14')).json()).notices.length, 0);
    assert.equal((await (await f.request('member', '/api/team-availability?date=2026-12-19')).json()).notices.length, 0);
    const readOnly = await (await f.request('member', '/api/team-api-tokens', 'POST', { name: 'Read only' })).json();
    assert.equal((await submit(f, readOnly.token, snapshot)).status, 401);
    assert.equal((await f.request('lead', '/api/availability-tokens/' + (await (await f.request('lead', '/api/availability-tokens')).json()).tokens[0].id, 'DELETE')).status, 204);
    assert.equal((await submit(f, credential, snapshot)).status, 401);
    assert.equal((await (await f.request('member', '/api/team-availability?date=2026-12-14')).json()).notices.length, 1);
  } finally { await f.close(); }
});

test('a recent import outside today does not claim current personal availability is fresh', async () => {
  const f = await coachingFixture();
  try {
    const credential = await token(f);
    const snapshot = { source: 'google-calendar', complete: true, observedAt: new Date().toISOString(),
      coverageStart: '2000-01-01', coverageEnd: '2000-01-31', records: [] };
    assert.equal((await submit(f, credential, snapshot)).status, 201);
    const own = await (await f.request('member', '/api/my-availability')).json();
    const calendar = own.sources.find((source: { source: string }) => source.source === 'google-calendar');
    assert.equal(calendar.observedAt, snapshot.observedAt);
    assert.equal(calendar.stale, true, 'historical coverage cannot verify today');
  } finally { await f.close(); }
});

test('suspending an issuer invalidates their unattended availability credential', async () => {
  const f = await coachingFixture();
  try {
    const credential = await token(f);
    const snapshot = { source: 'ipayroll', complete: true, observedAt: new Date().toISOString(), coverageStart: '2026-12-01', coverageEnd: '2026-12-31', records: [] };
    assert.equal((await submit(f, credential, snapshot)).status, 201);
    await f.admin.query('UPDATE users SET suspended_at=now() WHERE id=$1', [f.ids.lead]);
    assert.equal((await submit(f, credential, { ...snapshot, observedAt: new Date().toISOString() })).status, 401);
  } finally { await f.close(); }
});

test('partial payroll leave retains its quantity without inventing clock times or merging a full calendar day', async () => {
  const f = await coachingFixture();
  try {
    const credential = await token(f);
    for (const source of ['ipayroll', 'google-calendar']) {
      assert.equal((await f.request('lead', '/api/availability-mappings', 'PUT', {source, externalPersonId:'member', memberId:f.ids.member})).status, 200);
    }
    const base = { complete:true, observedAt:new Date().toISOString(), coverageStart:'2026-12-01', coverageEnd:'2026-12-31' };
    const record = { sourceId:'half-day', externalPersonId:'member', kind:'leave', startDate:'2026-12-15', endDate:'2026-12-15', partialDuration:{amount:0.5,unit:'days'} };
    assert.equal((await submit(f, credential, {...base,source:'ipayroll',records:[record]})).status, 201);
    assert.equal((await submit(f, credential, {...base,source:'google-calendar',records:[{sourceId:'calendar-day',externalPersonId:'member',kind:'out-of-office',startDate:'2026-12-15',endDate:'2026-12-15'}]})).status, 201);
    const view = await (await f.request('member','/api/my-availability')).json();
    assert.equal(view.notices.length, 2);
    const partial = view.notices.find((n: {source:string}) => n.source==='ipayroll');
    assert.deepEqual(partial.partialDuration,{amount:0.5,unit:'days'});
    assert.deepEqual(partial.evidence[0].partialDuration,{amount:0.5,unit:'days'});
    assert.equal(partial.startTime,undefined);
    assert.equal(partial.endTime,undefined);
    const later = new Date(Date.now()+1000).toISOString();
    for (const partialDuration of [{amount:0,unit:'days'},{amount:-1,unit:'hours'},{amount:25,unit:'hours'},{amount:1,unit:'weeks'}]) {
      assert.equal((await submit(f,credential,{...base,observedAt:later,source:'ipayroll',records:[{...record,partialDuration}]})).status,400);
    }
  } finally { await f.close(); }
});
