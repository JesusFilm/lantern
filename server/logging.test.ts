import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLogging } from './logging.js';

test('hosted switch and minimum level filter before transport, including repeated errors', async () => {
  for (const environment of ['stage','production'] as const) {
    for (const enabled of ['0','1']) {
      for (const level of ['info','error']) {
        const sent: Record<string,string>[] = [];
        const log = createLogging(environment, 'a'.repeat(40), {
          LANTERN_LOG_ENABLED: enabled, LOG_LEVEL: level, DD_API_KEY: 'test', DD_SITE: 'datadoghq.eu',
        }, async (url, init) => {
          assert.equal(url, 'https://http-intake.logs.datadoghq.eu/api/v2/logs');
          assert.equal(new Headers(init?.headers).get('dd-api-key'), 'test');
          sent.push(JSON.parse(String(init?.body)));
          return new Response(null, {status:202});
        });
        await log?.emit('focus.confirmed', 'focus.confirm');
        await log?.emit('server.exception', 'focus.confirm');
        await log?.emit('server.exception', 'focus.confirm');
        assert.deepEqual(sent.map(e => e.status), enabled === '0' ? [] : level === 'info' ? ['info','error','error'] : ['error','error']);
        for (const row of sent) {
          assert.equal(row.service, 'lantern');
          assert.match(row.ddtags!, new RegExp('env:' + (environment === 'stage' ? 'staging' : 'production')));
          assert.equal(row.release, 'a'.repeat(40));
          assert.ok(Date.parse(row.timestamp!));
        }
      }
    }
  }
});

test('local logging is silent by default and only appends to the selected file', async t => {
  const {mkdtemp, readFile, rm} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'lantern-log-'));
  t.after(() => rm(dir, {force:true, recursive:true}));
  const path = join(dir, 'lantern.log');
  let sends = 0;
  const transport = async () => { sends++; throw Error(); };
  const env = {LANTERN_LOG_ENABLED:'1', LOG_LEVEL:'info', DD_SITE:'datadoghq.com', DD_API_KEY:'unused'};
  assert.equal(createLogging('local', undefined, env, transport), undefined);
  const logger = createLogging('local', undefined, {...env, LANTERN_LOCAL_LOG_FILE:path}, transport);
  assert.ok(logger);
  await logger.emit('focus.confirmed','focus.confirm');
  await logger.emit('server.exception','focus.confirm');
  const rows = (await readFile(path,'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual(rows.map(r=>r.event), ['focus.confirmed','server.exception']);
  assert.equal(rows[0].environment,'local');
  assert.equal(sends,0);
});

test('an invalid hosted enable setting is caught at startup', () => {
  assert.throws(() => createLogging('production', undefined, {LANTERN_LOG_ENABLED:'yes'}), /LANTERN_LOG_ENABLED/);
});

test('a failing destination cannot reject the calling action or recursively report', async () => {
  let attempts = 0;
  const log = createLogging('production', undefined, {
    LANTERN_LOG_ENABLED:'1', DD_SITE:'datadoghq.com', DD_API_KEY:'test',
  }, async () => { attempts++; throw Error('unavailable'); });
  assert.ok(log);
  await log.emit('focus.confirmed','focus.confirm');
  await log.emit('server.exception','focus.confirm');
  assert.equal(attempts, 1);
});

test('a rejected intake gives the operator one safe delivery warning per outage', async t => {
  const warnings = t.mock.method(console, 'warn', () => {});
  const statuses = [403,403,202,429];
  const log = createLogging('stage', 'test', {
    LANTERN_LOG_ENABLED:'1', DD_SITE:'datadoghq.com', DD_API_KEY:'private-test-value',
  }, async () => new Response(null, {status:statuses.shift()}));
  for (let i = 0; i < 4; i++) await log?.emit('server.exception','test.operation');
  assert.deepEqual(warnings.mock.calls.map(call=>call.arguments), [
    ['Lantern application log delivery failed. Check the configured destination.'],
    ['Lantern application log delivery failed. Check the configured destination.'],
  ]);
});
