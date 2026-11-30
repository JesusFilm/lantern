import {resolveFeatureConfig} from './features.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { coachingFixture } from './coach-test-support.js';

async function world(points=false) {
  const features=resolveFeatureConfig({LANTERN_FEATURES:points?'':'weekly-publishing=off'},'local');
  const f = await coachingFixture(undefined,features);
  const directory = await mkdtemp(join(tmpdir(), 'lantern-notifications-'));
  const messages: any[] = [], prompts: any[] = [];
  let modelOutput: unknown = { progress: [], blockers: [], help: [] };
  let slackError: string | undefined;
  let requireIdentity = false;
  const external = createServer(async (req, res) => {
    if (requireIdentity && req.headers['user-agent'] !== 'LanternNotifications/1.0') {
      res.statusCode = 403; res.end('{}'); return;
    }
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || '{}');
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/chat.postMessage') {
      if (slackError) return res.end(JSON.stringify({ ok: false, error: slackError }));
      messages.push(body); res.end(JSON.stringify({ ok: true, channel: body.channel, ts: '123.456' }));
    } else if (req.url === '/v1/chat/completions') {
      prompts.push(body);
      res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(modelOutput) } }] }));
    } else { res.statusCode = 404; res.end('{}'); }
  });
  await new Promise<void>(r => external.listen(0, '127.0.0.1', r));
  const address = external.address(); assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}`;
  const token = await (await f.request('member', '/api/team-api-tokens', 'POST', { name: 'Notifications test' })).json();
  const config: any = {
    mode: 'engineer', engineerId: f.ids.member,
    lantern: { url: f.origin, token: token.token },
    slack: { url, token: 'fixture-slack', channel: 'CENGINEERING' },
    model: { url, key: 'fixture-model', model: 'coding' },
    recipients: [
      { memberId: f.ids.member, slackId: 'UENGINEER', timezone: 'Pacific/Auckland', workdays: [0, 1, 2, 3, 4] },
      { memberId: f.ids.peer, slackId: 'UPEER', timezone: 'Pacific/Auckland', workdays: [0, 1] },
    ],
  };
  async function run(now: string, args: string[] = []) {
    const path = join(directory, 'config.json');
    await writeFile(path, JSON.stringify(config), { mode: 0o600 });
    const child = spawn('python3', ['-B', resolve('tools/notifications/worker.py'), '--config', path, '--state', join(directory, 'state.sqlite'), '--now', now, ...args], { env: { ...process.env, LANTERN_NOTIFICATION_TEST_HTTP: '1' } });
    let output = ''; child.stdout.on('data', c => output += c); child.stderr.on('data', c => output += c);
    const code = await new Promise<number | null>(r => child.on('close', r));
    return { code, output };
  }
  return { ...f, features, directory, messages, prompts, config, run,
    model: (value: unknown) => { modelOutput = value; },
    slackFailure: (value?: string) => { slackError = value; },
    requireIdentity: () => { requireIdentity = true; },
    async close() { external.closeAllConnections(); await new Promise<void>(r => external.close(() => r())); await f.close(); await rm(directory, { recursive: true, force: true }); },
  };
}

test('engineer-only reminders use local work hours, persist delivery, and stop after a saved daily update', async () => {
  const f = await world();
  try {
    const run = await f.run('2026-11-29T21:00:00Z'); // Monday 10 am NZDT
    assert.equal(run.code, 0, run.output);
    assert.equal(f.messages.length, 1);
    assert.equal(f.messages[0].channel, 'UENGINEER');
    assert.match(f.messages[0].text, /Lantern/);
    assert.equal((await f.run('2026-11-29T21:01:00Z')).code, 0);
    assert.equal(f.messages.length, 1, 'restart does not repeat the hour');
    assert.equal((await f.run('2026-11-29T21:59:00Z')).code, 0);
    assert.equal(f.messages.length, 1, 'missed hours are not delivered late');
    assert.equal((await f.run('2026-11-29T22:00:00Z')).code,0);
    assert.equal(f.messages.length,2);
    assert.notEqual(f.messages[0].text,f.messages[1].text,'the next reminder uses another message');
    assert.equal((await f.request('member', '/api/weeks/2026-11-30/plans', 'POST', { version: 0, goals: [{ text: 'Ship safely', links: [] }] })).status, 201);
    assert.equal((await f.request('member', '/api/weeks/2026-11-30/updates', 'POST', { date: '2026-11-30', body: 'Shipped safely.', planVersion: 1, goalStatuses: [] })).status, 201);
    assert.equal((await f.run('2026-11-29T23:00:00Z')).code, 0);
    assert.equal(f.messages.length, 2);
  } finally { await f.close(); }
});

test('daily digest is private during engineer testing, grounded in exact-date team updates, and posted once', async () => {
  const f = await world();
  try {
    assert.equal((await f.request('member', '/api/account', 'PATCH', { name: 'Jian Wei Chong' })).status, 200);
    assert.equal((await f.request('peer', '/api/account', 'PATCH', { name: 'Siyang Cao' })).status, 200);
    for (const role of ['member', 'peer', 'outsider']) {
      assert.equal((await f.request(role, '/api/weeks/2026-11-30/plans', 'POST', { version: 0, goals: [{ text: 'Public goal', links: [] }, { text: 'SECRET private goal', links: [], visibility: 'private' }] })).status, 201);
      assert.equal((await f.request(role, '/api/weeks/2026-11-30/updates', 'POST', { date: '2026-11-30', body: role === 'outsider' ? 'SECRET outside department' : role === 'member' ? 'Released the search fix. Need help testing Safari.' : 'Blocked by unavailable staging.', planVersion: 1, goalStatuses: [] })).status, 201);
    }
    f.model({ progress: [{ memberId: f.ids.member, quote: 'Released the search fix.' }], blockers: [{ memberId: f.ids.peer, quote: 'Blocked by unavailable staging.' }], help: [{ memberId: f.ids.member, quote: 'Need help testing Safari.' }] });
    const run = await f.run('2026-11-30T03:15:00Z'); // 4:15 pm NZDT
    assert.equal(run.code, 0, run.output);
    assert.equal(f.messages.length, 1);
    assert.equal(f.messages[0].channel, 'UENGINEER');
    assert.match(f.messages[0].text, /Released the search fix/);
    assert.match(f.messages[0].text, /Blocked by unavailable staging/);
    assert.match(f.messages[0].text, /Need help testing Safari/);
    const message = f.messages[0];
    assert.match(message.text, /• Jian Wei: Released/);
    assert.match(message.text, /• Siyang: Blocked/);
    assert.doesNotMatch(JSON.stringify(message), /AI-selected|Original updates|Open Lantern|Jian Wei Chong|Siyang Cao/);
    assert.deepEqual(message.blocks.filter((block: any) => block.text.type === 'mrkdwn').map((block: any) => block.text.text), ['*Progress*', '*Blockers*', '*Requests for help*']);
    assert.ok(message.blocks.filter((block: any) => block.text.text.includes('•')).every((block: any) => block.text.type === 'plain_text'));
    assert.ok(!JSON.stringify(f.prompts).includes('SECRET'));
    assert.equal((await f.run('2026-11-30T03:16:00Z')).code, 0);
    assert.equal(f.messages.length, 1);
    assert.equal(f.prompts.length, 1, 'restart does not repeat inference for a delivered digest');
  } finally { await f.close(); }
});

test('an immediate engineer test stays in the engineer DM even when team delivery is configured', async () => {
  const f = await world();
  try {
    f.config.mode = 'team';
    const run = await f.run('2026-11-29T05:30:00Z', ['--test']); // Sunday, outside work hours
    assert.equal(run.code, 0, run.output);
    assert.equal(f.messages.length, 2);
    assert.ok(f.messages.every(message => message.channel === 'UENGINEER'));
    assert.match(f.messages[0].text, /test/i);
    assert.match(f.messages[1].text, /No updates posted/);
  } finally { await f.close(); }
});

test('team rollout respects individual workdays, other timezones, DST and the 4 pm boundary', async () => {
  const f = await world();
  try {
    f.config.mode = 'team';
    f.config.recipients[0].timezone = 'America/Los_Angeles';
    const run = await f.run('2026-11-29T21:00:00Z'); // Monday NZ, Sunday LA
    assert.equal(run.code, 0, run.output);
    assert.deepEqual(f.messages.map(message => message.channel), ['UPEER']);
    assert.equal((await f.run('2026-12-02T03:00:00Z')).code, 0); // Wednesday NZ; peer off
    assert.equal(f.messages.length, 1);
    f.config.recipients[0].timezone = 'Pacific/Auckland';
    assert.equal((await f.run('2026-07-06T04:00:00Z')).code, 0); // Monday 4 pm NZST
    assert.equal(f.messages.length, 3);
    assert.equal((await f.run('2026-07-06T05:00:00Z')).code, 0); // 5 pm
    assert.equal(f.messages.length, 3);
    f.config.recipients[0].workdays = [];
    f.config.recipients[1].workdays = [];
    assert.equal((await f.run('2026-07-07T22:00:00Z')).code, 0);
    assert.equal(f.messages.length, 3);
  } finally { await f.close(); }
});

test('unsafe model output is never posted and a corrected model response can be retried', async () => {
  const f = await world();
  try {
    await f.request('member', '/api/weeks/2026-11-30/plans', 'POST', { version: 0, goals: [{ text: 'Ship safely', links: [] }] });
    await f.request('member', '/api/weeks/2026-11-30/updates', 'POST', { date: '2026-11-30', body: 'Ready for review.', planVersion: 1, goalStatuses: [] });
    f.model({ progress: [{ memberId: f.ids.member, quote: 'Invented achievement' }], blockers: [], help: [] });
    const rejected = await f.run('2026-11-30T03:15:00Z');
    assert.equal(rejected.code, 1);
    assert.match(rejected.output, /ungrounded-digest/);
    assert.equal(f.messages.length, 0);
    f.model({ progress: [{ memberId: f.ids.member, quote: 'Ready for review.' }], blockers: [], help: [] });
    const retried = await f.run('2026-11-30T03:16:00Z');
    assert.equal(retried.code, 0, retried.output);
    assert.equal(f.messages.length, 1);
  } finally { await f.close(); }
});

test('revoked credentials, hidden API, invalid preferences and disabled delivery fail without sending', async () => {
  const f = await world();
  try {
    f.config.recipients[0].workdays = [7];
    assert.equal((await f.run('2026-11-29T21:00:00Z')).code, 1);
    f.config.recipients[0].workdays = [0];
    f.config.lantern.token = 'invalid';
    const rejected = await f.run('2026-11-29T21:00:00Z');
    assert.equal(rejected.code, 1);
    assert.ok(!rejected.output.includes('invalid\n'));
    f.config.mode = 'off';
    assert.equal((await f.run('2026-11-29T21:00:00Z')).code, 0);
    assert.equal(f.messages.length, 0);
  } finally { await f.close(); }
});

test('a failed Slack delivery does not expose credentials or repeatedly send the same job', async () => {
  const f = await world();
  try {
    f.slackFailure('not_in_channel');
    const failed = await f.run('2026-11-29T21:00:00Z');
    assert.equal(failed.code, 1);
    assert.match(failed.output, /slack-rejected/);
    assert.ok(!failed.output.includes('fixture-slack'));
    f.slackFailure();
    assert.equal((await f.run('2026-11-29T21:01:00Z')).code, 0);
    assert.equal(f.messages.length, 0, 'operator reconciles rejected/uncertain jobs');
    assert.equal((await f.run('2026-11-29T22:00:00Z')).code, 0);
    assert.equal(f.messages.length, 1, 'next hourly reminder remains available');
  } finally { await f.close(); }
});

test('the worker identifies itself to upstream services that reject the default Python client', async () => {
  const f = await world();
  try {
    f.requireIdentity();
    const run = await f.run('2026-11-29T21:00:00Z');
    assert.equal(run.code, 0, run.output);
    assert.equal(f.messages.length, 1);
  } finally { await f.close(); }
});


test('the pilot enriches reminders with scoped points and available places and refreshes the weekly score',async()=>{
 const f=await world(true);
 try {
  await f.admin.query(`INSERT INTO daily_update_points(user_id,department_id,update_date,rank,points)
    SELECT $1,m.department_id,'2026-11-30',1,5 FROM memberships m WHERE m.user_id=$1`,[f.ids.member]);
  await f.admin.query(`INSERT INTO daily_update_points(user_id,department_id,update_date,rank,points)
    SELECT $1,m.department_id,'2026-12-02',1,5 FROM memberships m WHERE m.user_id=$1`,[f.ids.peer]);
  const run=await f.run('2026-12-01T21:00:00Z');assert.equal(run.code,0,run.output);
  assert.equal(f.messages.length,1);assert.match(f.messages[0].text,/5 points this week/);
  assert.match(f.messages[0].text,/second place \(3 points\)/);
  await f.admin.query(`INSERT INTO daily_update_points(user_id,department_id,update_date,rank,points)
    SELECT $1,m.department_id,'2026-12-01',2,3 FROM memberships m WHERE m.user_id=$1`,[f.ids.member]);
  const hidden=await f.run('2026-12-01T22:00:00Z');assert.equal(hidden.code,0,hidden.output);
  assert.equal(f.messages.length,2);assert.match(f.messages[1].text,/8 points this week/);
 } finally {await f.close();}
});

test('the pilot shares each dated source and score snapshot and skips completed jobs before upstream reads',async()=>{
 const f=await world(true);let teams=0,scores=0;
 const observe=(req:import('node:http').IncomingMessage)=>{if(req.url?.startsWith('/api/v1/team-updates'))teams++;if(req.url?.startsWith('/api/v1/team-points'))scores++;};f.server.on('request',observe);
 try{
  f.config.mode='team';
  assert.equal((await f.run('2026-11-29T21:00:00Z')).code,0);assert.equal(f.messages.length,2);
  assert.equal(teams,1);assert.equal(scores,1);
  assert.equal((await f.run('2026-11-29T21:01:00Z')).code,0);assert.equal(f.messages.length,2);
  assert.equal(teams,1);assert.equal(scores,1);
 }finally{f.server.removeListener('request',observe);await f.close();}
});
