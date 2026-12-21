import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { createDatabase, createMigrationDatabase } from './database.js';

test('only the migration runner gets longer statement and client deadlines', async () => {
  for (const [connect, statement, read] of [
    [createDatabase, '3s', 4_000],
    [createMigrationDatabase, '30s', 35_000],
  ] as const) {
    const pool = connect(process.env.DATABASE_URL!);
    try {
      assert.equal((await pool.query('SHOW statement_timeout')).rows[0].statement_timeout, statement);
      assert.equal(pool.options.query_timeout, read);
      assert.equal(pool.options.connectionTimeoutMillis, 3_000);
    } finally { await pool.end(); }
  }
});

test('the standalone runner suppresses invalid connection input before opening a pool', () => {
  const result = spawnSync(process.execPath, ['dist/server/migrate.js'], {
    env: { MIGRATION_DATABASE_URL: 'synthetic-private-value' }, encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /phase=configuration reason=invalid-settings/);
  assert.doesNotMatch(result.stderr, /synthetic-private-value|Error:|stack/);
});
