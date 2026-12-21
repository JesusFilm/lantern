import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { mcpRequest, rpc } from './mcp-test-support.js';
import { draftFixture, period, read, type RpcResult } from './member-test-support.js';

test('only dispatched member tools count, including validation errors, rolled-back writes and retries', async t => {
  const { db, member, client, request, sign, grant } = await draftFixture(t);
  const Authorization = 'Bearer ' + await sign({ sub: 'member', scope: read });
  for (const method of ['initialize', 'ping', 'tools/list'])
    assert.equal((await request('/mcp', mcpRequest(rpc(method), { Authorization }))).status, 200);
  assert.equal((await request('/mcp', mcpRequest(rpc('tools/call', { name: 'focuses.list' })))).status, 401);
  for (const name of ['private unknown name', 'focuses.createDraft', 'lead.findMembers'])
    assert.match(await (await client.call(name)).text(), /Unknown MCP tool/);
  await grant('grantFocusWrite');
  const receipts = async () => (await db.admin.query('SELECT count(*) FROM owner_audit')).rows[0].count;
  const before = await receipts();
  assert.ok(Number(before) > 0);
  assert.equal((await db.admin.query('SELECT * FROM mcp_tool_usage')).rowCount, 0);

  const input = { ...period, requestId: randomUUID() };
  await client.error('focuses.get', { id: 'private invalid input' }, 'invalid_input');
  await db.migration.query('ALTER TABLE draft_creation_keys ADD CONSTRAINT synthetic_failure CHECK(false)');
  assert.equal((await client.call('focuses.createDraft', input)).status, 503);
  await db.migration.query('ALTER TABLE draft_creation_keys DROP CONSTRAINT synthetic_failure');
  assert.deepEqual(await client.run('focuses.list'), { focuses: [] });
  const draft = await client.run('focuses.createDraft', input);
  assert.deepEqual(await client.run('focuses.createDraft', input), draft);
  assert.equal((await db.admin.query('SELECT * FROM position_focuses')).rowCount, 1);
  assert.equal(await receipts(), before);

  const events = await db.admin.query('SELECT * FROM mcp_tool_usage ORDER BY occurred_at');
  assert.deepEqual(events.fields.map(field => field.name), ['occurred_at', 'account_id', 'tool_name', 'outcome', 'duration_ms']);
  assert.deepEqual(events.rows.map(row => [row.tool_name, row.outcome]), [
    ['focuses.get', 'failure'], ['focuses.createDraft', 'failure'], ['focuses.list', 'success'],
    ['focuses.createDraft', 'success'], ['focuses.createDraft', 'success'],
  ]);
  for (const row of events.rows) {
    assert.equal(row.account_id, member.id);
    assert.ok(row.occurred_at instanceof Date);
    assert.ok(Number.isInteger(row.duration_ms) && row.duration_ms >= 0);
  }
});

test('usage insert failure preserves the original tool result, validation error and single committed change', async t => {
  const { db, client, grant } = await draftFixture(t);
  await grant('grantFocusWrite');
  await db.migration.query('ALTER TABLE mcp_tool_usage ADD CONSTRAINT usage_unavailable CHECK(false)');
  const draft = await client.run('focuses.createDraft', { ...period, requestId: randomUUID() });
  const updated = await client.run('focuses.updateDraft', {
    id: draft.id, version: draft.version,
    change: { action: 'addObjective', kind: 'normal', objective: 'Private objective' },
  });
  assert.equal(updated.version, draft.version + 1);
  assert.equal(updated.sections.length, 1);
  assert.deepEqual(await client.run('focuses.get', { id: draft.id }), updated);
  await client.error('focuses.list', { extra: 'private' }, 'invalid_input');
  assert.equal((await db.admin.query('SELECT * FROM mcp_tool_usage')).rowCount, 0);
});

test('lead reads and shared discussion calls count once for the actor, including a replayed note', async t => {
  const f = await draftFixture(t);
  await f.grant('grantReviewRequest');
  await f.grant('grantReviewDiscussion');
  await f.grant('grantFocusRead', f.lead.id);
  await f.grant('grantLeadRead', f.lead.id);
  await f.grant('grantReviewDiscussion', f.lead.id);
  const member = await f.connection('member', read + ' lantern:review:request lantern:review:discuss');
  const lead = await f.connection('owner', read + ' lantern:lead:read lantern:review:discuss');
  const saved = await f.browser('/api/focuses', {
    ...period, sections: [{ kind: 'normal', objective: 'Private objective', goals: ['Private goal'] }],
    goalDateChanges: [{ section: 0, goal: 0, targetDate: null }],
  });
  assert.equal(saved.status, 201);
  const { id, version } = await saved.json() as { id: string; version: number };
  const review = { id, version, memberId: f.member.id };
  await lead.error('lead.getFocus', review, 'focus_not_found');
  const { requestId } = await member.run<{requestId: string}>('focuses.requestReview', { id, version });
  await lead.run('lead.getFocus', review);
  await lead.run('discussion.get', review);
  const note = { ...review, requestId, idempotencyKey: randomUUID(), body: 'Private note' };
  for (const created of [true, false])
    assert.equal((await lead.run<{created: boolean}>('discussion.postNote', note)).created, created);
  await member.run('discussion.get', { id, version });
  const events = await f.db.admin.query('SELECT account_id,tool_name,outcome FROM mcp_tool_usage ORDER BY occurred_at');
  assert.deepEqual(events.rows.map(row => [row.account_id, row.tool_name, row.outcome]), [
    [f.lead.id, 'lead.getFocus', 'failure'],
    [f.member.id, 'focuses.requestReview', 'success'],
    [f.lead.id, 'lead.getFocus', 'success'],
    [f.lead.id, 'discussion.get', 'success'],
    [f.lead.id, 'discussion.postNote', 'success'],
    [f.lead.id, 'discussion.postNote', 'success'],
    [f.member.id, 'discussion.get', 'success'],
  ]);
});

test('every advertised Position Focus tool has a recordable canonical name', async t => {
  const f = await draftFixture(t);
  for (const grant of ['grantFocusRead', 'grantGuideRead', 'grantFocusWrite', 'grantReviewRequest', 'grantLeadRead', 'grantReviewDiscussion'])
    await f.grant(grant, f.lead.id);
  const lead = await f.connection('owner', read + ' lantern:guide:read lantern:focus:write lantern:review:request lantern:lead:read lantern:review:discuss');
  const names = (await lead.tools()).map(tool => tool.name);
  assert.equal(names.length, 12);
  for (const name of names) await lead.call(name, { unexpected: 'private' });
  const events = await f.db.admin.query("SELECT tool_name FROM mcp_tool_usage WHERE outcome='failure'");
  assert.deepEqual(events.rows.map(row => row.tool_name).sort(), names.sort());
});

test('a blocked usage insert releases the response before the normal database timeout', async t => {
  const operations: string[] = [];
  const { db, client } = await draftFixture(t, '', {
    async emit(event, operation) { operations.push(event + ' ' + operation); },
  });
  const blocker = await db.migration.connect();
  try {
    await blocker.query('BEGIN; LOCK TABLE mcp_tool_usage IN SHARE MODE');
    const start = performance.now();
    assert.deepEqual(await client.run('focuses.list'), { focuses: [] });
    assert.ok(performance.now() - start < 2500);
    assert.deepEqual(operations, ['server.exception mcp.usage_insert_timeout']);
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
  }
});

test('a tool can reply even when other work takes every connection before usage is recorded', async t => {
  const operations: string[] = [];
  const { db, client } = await draftFixture(t, '', {
    async emit(event, operation) { operations.push(event + ' ' + operation); },
  });
  const blocker = await db.migration.connect();
  const held: import('pg').PoolClient[] = [];
  try {
    await blocker.query('BEGIN; LOCK TABLE position_focuses IN ACCESS EXCLUSIVE MODE');
    const response = client.run('focuses.list');
    // The tool has acquired its read snapshot. Queue another caller behind it.
    const deadline = Date.now() + 5000;
    while (!(await blocker.query(`SELECT 1 FROM pg_locks
      WHERE relation = 'position_focuses'::regclass AND database = (SELECT oid FROM pg_database WHERE datname=current_database())
        AND NOT granted`)).rowCount) {
      assert.ok(Date.now() < deadline, 'focus read did not start');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    for (let i = 1; i < db.runtime.options.max; i++) held.push(await db.runtime.connect());
    const next = db.runtime.connect();
    await blocker.query('COMMIT');
    held.push(await next);
    const start = performance.now();
    assert.deepEqual(await response, { focuses: [] });
    assert.ok(performance.now() - start < 2500);
    assert.deepEqual(operations, ['server.exception mcp.usage_insert_timeout']);
  } finally {
    for (const connection of held) connection.release();
    await blocker.query('ROLLBACK');
    blocker.release();
  }
});

test('documented operator SQL counts calls and returning accounts within a half-open UTC window', async t => {
  const { db, member, lead } = await draftFixture(t);
  await db.migration.query(`INSERT INTO mcp_tool_usage(occurred_at, account_id, tool_name, outcome, duration_ms) VALUES
    ('2029-12-31 23:59+00',$2,'guide.get','failure',100),
    ('2030-01-01 00:00+00',$1,'focuses.list','success',10),
    ('2030-01-01 23:59+00',$1,'focuses.list','failure',20),
    ('2030-01-02 00:01+00',$1,'guide.get','success',40),
    ('2030-01-01 05:00+00',$2,'focuses.list','success',30),
    ('2030-01-01 10:00+00',$2,'guide.get','success',20),
    ('2030-02-01 00:00+00',$2,'guide.get','failure',100)`, [member.id, lead.id]);
  const guide = await readFile(new URL('../docs/operations/mcp-tool-usage.md', import.meta.url), 'utf8');
  const operator = await db.admin.connect();
  try {
    await operator.query("BEGIN READ ONLY; SET LOCAL TIME ZONE 'Pacific/Auckland'");
    const results = [];
    for (const match of guide.matchAll(/```sql\n([^`]+)```/g))
      results.push((await operator.query(match[1]!)).rows);
    assert.deepEqual(results, [
      [
        { tool_name: 'focuses.list', calls: '3', accounts: '2', failures: '1', mean_ms: '20.0', p95_ms: 30 },
        { tool_name: 'guide.get', calls: '2', accounts: '2', failures: '0', mean_ms: '30.0', p95_ms: 40 },
      ],
      [{ distinct_accounts: '2', returning_accounts: '1' }],
    ]);
  } finally {
    await operator.query('ROLLBACK');
    operator.release();
  }
});

test('only a failed usage insert logs an exception with the request reference and no tool data', async t => {
  const records: unknown[] = [];
  const { db, client } = await draftFixture(t, '', {
    async emit(...args) { records.push(args); },
  });
  await client.run('focuses.list');
  await client.error('focuses.get', { id: 'private' }, 'invalid_input');
  assert.deepEqual(records, []);

  await db.migration.query('ALTER TABLE mcp_tool_usage ADD CONSTRAINT private_failure CHECK(false) NOT VALID');
  const response = await client.call('focuses.list');
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json() as RpcResult<unknown>).result.structuredContent, { focuses: [] });
  const reference = response.headers.get('X-Lantern-Request-Ref');
  assert.ok(reference);
  assert.deepEqual(records, [
    ['server.exception', 'mcp.usage_insert_failed', { request_ref: reference, error_kind: 'database' }],
  ]);
});

test('a throwing, rejected or stalled logging sink cannot change MCP saves or errors', { timeout: 10000 }, async t => {
  const operations: string[] = [];
  const { db, client, grant } = await draftFixture(t, '', {
    emit(_event, operation) {
      operations.push(operation);
      if (operations.length === 1) throw new Error('Synthetic logging fault');
      if (operations.length === 2) return Promise.reject(new Error('Synthetic delivery fault'));
      return new Promise<void>(() => {});
    },
  });
  await grant('grantFocusWrite');
  await db.migration.query('ALTER TABLE mcp_tool_usage ADD CONSTRAINT usage_unavailable CHECK(false)');
  const draft = await client.run('focuses.createDraft', { ...period, requestId: randomUUID() });
  await client.error('focuses.get', { id: 'private' }, 'invalid_input');
  assert.deepEqual(await client.run('focuses.get', { id: draft.id }), draft);
  assert.equal((await db.admin.query('SELECT * FROM position_focuses')).rowCount, 1);
  assert.deepEqual(operations, Array(3).fill('mcp.usage_insert_failed'));
});
