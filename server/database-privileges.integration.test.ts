import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrate, assertSchemaReady } from './schema.js';
import { grantApplicationPrivileges } from './database-privileges.js';
import { approveEmail, approvedEmails } from './admission.js';

import { privilegeFixture } from './privilege-test-support.js';

test('separate database roles migrate and administer while runtime is denied DDL and administrative writes', async () => {
  const fixture = await privilegeFixture();
  const { migration, runtime, admin, roles } = fixture;
  try {
    await migrate(migration);
    await grantApplicationPrivileges(migration, roles);
    await assertSchemaReady(runtime);
    await approveEmail(admin, 'synthetic@example.test');
    assert.deepEqual(await approvedEmails(runtime), ['synthetic@example.test']);
    for (const sql of [
      'CREATE TABLE forbidden(id integer)', 'CREATE TABLE public.forbidden(id integer)',
      'CREATE TEMP TABLE forbidden(id integer)', 'CREATE SCHEMA forbidden',
      'ALTER TABLE users ADD COLUMN forbidden text', 'DROP TABLE memberships',
      'TRUNCATE users CASCADE', "CREATE ROLE forbidden", `SET ROLE ${roles.migration}`, `SET ROLE ${roles.admin}`,
      "INSERT INTO approved_emails VALUES ('forbidden@example.test')", 'DELETE FROM approved_emails',
      "INSERT INTO departments VALUES (gen_random_uuid(),'forbidden',NULL)",
      "INSERT INTO memberships VALUES (gen_random_uuid(),gen_random_uuid(),'career-lead',NULL)",
      "UPDATE memberships SET role='career-lead'", 'DELETE FROM memberships',
      'UPDATE schema_migrations SET version=99',
      "UPDATE focus_progress_notes SET body='x'", 'DELETE FROM focus_progress_notes',
      'DELETE FROM focus_progress_statuses',
      'UPDATE focus_progress_statuses SET focus_id=gen_random_uuid()',
      'UPDATE focus_progress_statuses SET section_index=0',
    ]) await assert.rejects(runtime.query(sql), { code: '42501' }, sql);
    await assert.rejects(migrate(runtime), { code: '42501' });
    await assert.rejects(admin.query('ALTER TABLE users ADD COLUMN forbidden text'), { code: '42501' });
    await migration.query('CREATE TABLE future_private(id integer)');
    await assert.rejects(runtime.query('SELECT * FROM future_private'), { code: '42501' });
    await migration.query('CREATE FUNCTION future_private_function() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$');
    await assert.rejects(runtime.query('SELECT future_private_function()'), { code: '42501' });
  } finally { await fixture.close(); }
});

test('runtime enrollment only adds approved ordinary members and cannot restore, transfer or promote them', async () => {
  const fixture = await privilegeFixture();
  const { migration, runtime, admin, roles } = fixture;
  try {
    await migrate(migration); await grantApplicationPrivileges(migration, roles);
    const { setupDepartment, addMember, membership, removeMember } = await import('./membership.js');
    const { registerSession } = await import('./accounts.js');
    const ids: string[] = [];
    for (const name of ['lead', 'member', 'other']) {
      await approveEmail(admin, `${name}@example.test`);
      assert.equal(await registerSession(runtime, {sub:name,email:`${name}@example.test`,name}, name, undefined), true);
      ids.push((await admin.query('SELECT id FROM users WHERE google_sub=$1', [name])).rows[0].id);
    }
    const [lead, member, other] = ids as [string,string,string];
    await setupDepartment(admin, 'Synthetic team', 'lead@example.test');
    await assert.rejects(addMember(runtime, other, member), {status:403});
    await Promise.all([addMember(runtime, lead, member), addMember(runtime, lead, member)]);
    assert.equal((await membership(runtime, member))?.role, 'member');
    await assert.rejects(runtime.query("UPDATE memberships SET role='career-lead' WHERE user_id=$1", [member]), {code:'42501'});
    await removeMember(admin, member);
    await assert.rejects(addMember(runtime, lead, member), {status:409});
    assert.equal(await membership(runtime, member), undefined);
    await admin.query('DELETE FROM approved_emails WHERE email=$1', ['other@example.test']);
    await assert.rejects(addMember(runtime, lead, other), {status:403});
    await assert.rejects(addMember(runtime, lead, 'not-a-user'), {status:400});
  } finally { await fixture.close(); }
});

test('privileged commands reject a wrong database, schema, role or elevated login before doing work', async () => {
  const fixture = await privilegeFixture();
  try {
    const { assertDatabaseTarget } = await import('./database-privileges.js');
    const expected = { database: fixture.databaseName, schema: 'lantern', role: fixture.roles.migration };
    await assertDatabaseTarget(fixture.migration, expected);
    await assert.rejects(assertDatabaseTarget(fixture.migration, {...expected, database:'wrong'}));
    await assert.rejects(assertDatabaseTarget(fixture.migration, {...expected, schema:'public'}));
    await assert.rejects(assertDatabaseTarget(fixture.runtime, expected));
    await assert.rejects(assertDatabaseTarget(fixture.bootstrap, {...expected, role:'career_lead'}));
  } finally { await fixture.close(); }
});

test('runtime readiness refuses elevated or administrative connections', async () => {
  const fixture = await privilegeFixture();
  try {
    const { assertRuntimePrivileges } = await import('./database-privileges.js');
    await migrate(fixture.migration, fixture.roles);
    await assertRuntimePrivileges(fixture.runtime);
    await assert.rejects(assertRuntimePrivileges(fixture.admin));
    await assert.rejects(assertRuntimePrivileges(fixture.migration));
    await assert.rejects(assertRuntimePrivileges(fixture.bootstrap));
  } finally { await fixture.close(); }
});

test('reapplying the grant allowlist removes stray column grants as well as table grants', async () => {
  const fixture = await privilegeFixture();
  try {
    await migrate(fixture.migration, fixture.roles);
    await fixture.migration.query(`GRANT UPDATE (role) ON memberships TO "${fixture.roles.runtime}"`);
    await migrate(fixture.migration, fixture.roles);
    await assert.rejects(fixture.runtime.query("UPDATE memberships SET role='career-lead'"), {code:'42501'});
  } finally { await fixture.close(); }
});

test('bootstrap rejects a wrong target or existing role without modifying the existing setup', async () => {
  const fixture = await privilegeFixture();
  try {
    const { bootstrapDatabaseRoles } = await import('./database-privileges.js');
    const config = {...fixture.roles, expectedDatabase:fixture.databaseName, schema:'lantern'};
    await assert.rejects(bootstrapDatabaseRoles(fixture.bootstrap, {...config, expectedDatabase:'wrong_target'}));
    await assert.rejects(bootstrapDatabaseRoles(fixture.bootstrap, config));
    await migrate(fixture.migration, fixture.roles);
    await approveEmail(fixture.admin, 'still-working@example.test');
    assert.deepEqual(await approvedEmails(fixture.runtime), ['still-working@example.test']);
  } finally { await fixture.close(); }
});

test('migration refuses elevated target roles and rolls back schema work', async () => {
  const fixture = await privilegeFixture();
  try {
    await fixture.bootstrap.query(`ALTER ROLE "${fixture.roles.runtime}" CREATEDB`);
    await assert.rejects(migrate(fixture.migration, fixture.roles));
    assert.equal((await fixture.migration.query("SELECT to_regclass('schema_migrations') AS relation")).rows[0].relation, null);
  } finally { await fixture.close(); }
});

test('daily audit maintenance can expire old receipts using an execute-only login', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { randomUUID } = await import('node:crypto');
  const f = await privilegeFixture();
  const role = 'expiry_' + randomUUID().replaceAll('-', '');
  const password = randomUUID();
  try {
    await migrate(f.migration, f.roles);
    await f.bootstrap.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}'`);
    await f.bootstrap.query(`GRANT CONNECT ON DATABASE "${f.databaseName}" TO "${role}";
      GRANT USAGE ON SCHEMA lantern TO "${role}";
      GRANT EXECUTE ON FUNCTION lantern.expire_owner_receipts() TO "${role}"`);
    const url = new URL((f.admin.options as { connectionString: string }).connectionString);
    url.username = role;
    url.password = password;
    await f.migration.query(`INSERT INTO owner_audit(request_ref,occurred_at,adapter,action,outcome)
      VALUES(gen_random_uuid(), now()-interval '91 days','rest','list','success'),
      (gen_random_uuid(), now()-interval '89 days','rest','list','success')`);
    const run = () =>
      promisify(execFile)(process.execPath, ['--import', 'tsx', 'server/expire-owner-audit.ts'], {
        env: { ...process.env, OWNER_AUDIT_MAINTENANCE_URL: url.href },
      });
    for (const grant of [`CREATE ON DATABASE "${f.databaseName}"`, 'MAINTAIN ON lantern.departments', 'UPDATE ON ALL SEQUENCES IN SCHEMA lantern']) {
      await f.bootstrap.query(`GRANT ${grant} TO "${role}"`);
      await assert.rejects(run(), { code: 1 });
      assert.equal((await f.admin.query('SELECT 1 FROM owner_audit')).rowCount, 2);
      await f.bootstrap.query(`REVOKE ${grant} FROM "${role}"`);
    }
    const { stdout } = await run();
    assert.match(stdout, /expiry completed/);
    assert.equal((await f.admin.query('SELECT 1 FROM owner_audit')).rowCount, 1);
    await f.bootstrap.query(`GRANT SELECT ON lantern.departments TO "${role}"`);
    await assert.rejects(run(), { code: 1 });
  } finally {
    await f.bootstrap.query(`DROP OWNED BY "${role}"; DROP ROLE "${role}"`);
    await f.close();
  }
});

test('runtime verification rejects missing lifecycle privileges and excess access to lifecycle records', async t => {
  const f = await privilegeFixture();
  t.after(f.close);
  await migrate(f.migration, f.roles);
  const config = { ...f.roles, expectedDatabase: f.databaseName, schema: 'lantern' };
  const { verifyDatabase } = await import('./database-verification.js');
  const verify = () => verifyDatabase(f.runtime, config, 'runtime');
  await verify();
  for (const [table, required, forbidden] of [
    ['focus_read_grants', ['INSERT (account_id)', 'INSERT (granted_by)', 'UPDATE (revoked_at)', 'UPDATE (revoked_by)'],
      ['UPDATE (account_id)', 'UPDATE (granted_by)', 'INSERT (revoked_by)', 'DELETE', 'TRUNCATE']],
    ['guide_read_grants', ['INSERT (account_id)', 'INSERT (granted_by)', 'UPDATE (revoked_at)', 'UPDATE (revoked_by)'],
      ['UPDATE (account_id)', 'UPDATE (granted_by)', 'INSERT (revoked_by)', 'DELETE', 'TRUNCATE']],
    ['focus_write_grants', ['INSERT (account_id)', 'INSERT (granted_by)', 'UPDATE (revoked_at)', 'UPDATE (revoked_by)'],
      ['UPDATE (account_id)', 'UPDATE (granted_by)', 'INSERT (revoked_by)', 'DELETE', 'TRUNCATE']],
    ['review_request_grants', ['INSERT (account_id)', 'INSERT (granted_by)', 'UPDATE (revoked_at)', 'UPDATE (revoked_by)'],
      ['UPDATE (account_id)', 'UPDATE (granted_by)', 'INSERT (revoked_by)', 'DELETE', 'TRUNCATE']],
    ['lead_read_grants', ['INSERT (account_id)', 'INSERT (granted_by)', 'UPDATE (revoked_at)', 'UPDATE (revoked_by)'],
      ['UPDATE (account_id)', 'UPDATE (granted_by)', 'INSERT (revoked_by)', 'DELETE', 'TRUNCATE']],
    ['review_discussion_grants', ['INSERT (account_id)', 'INSERT (granted_by)', 'UPDATE (revoked_at)', 'UPDATE (revoked_by)'],
      ['UPDATE (account_id)', 'UPDATE (granted_by)', 'INSERT (revoked_by)', 'DELETE', 'TRUNCATE']],
    ['focus_review_notes', ['SELECT', 'INSERT', 'UPDATE (deleted_at)'],
      ['UPDATE (idempotency_key)', 'UPDATE (author_id)', 'UPDATE (body)', 'DELETE', 'TRUNCATE']],
    ['owner_rate_limits', ['SELECT', 'INSERT', 'UPDATE'], ['DELETE', 'TRUNCATE']],
    ['draft_removal_previews', ['SELECT', 'INSERT', 'UPDATE (version)', 'UPDATE (preview_id)'], ['UPDATE (focus_id)', 'DELETE', 'TRUNCATE']],
    ['draft_creation_keys', ['SELECT', 'INSERT'], ['UPDATE (input_hash)', 'DELETE', 'TRUNCATE']],
    ['department_creation_keys', ['SELECT', 'INSERT'], ['UPDATE (name_hash)', 'DELETE', 'TRUNCATE']],
    ['mcp_tool_usage', ['INSERT (account_id)', 'INSERT (tool_name)', 'INSERT (outcome)', 'INSERT (duration_ms)'],
      ['SELECT (account_id)', 'INSERT (occurred_at)', 'UPDATE (outcome)', 'DELETE', 'TRUNCATE']],
    ['owner_audit', ['INSERT'], ['SELECT (actor_id)', 'UPDATE (outcome)', 'DELETE', 'TRUNCATE']],
  ] as const) {
    for (const privilege of required) {
      await f.migration.query(`REVOKE ${privilege} ON ${table} FROM ${f.roles.runtime}`);
      await assert.rejects(verify(), /permission/, `missing ${privilege} on ${table}`);
      await f.migration.query(`GRANT ${privilege} ON ${table} TO ${f.roles.runtime}`);
    }
    for (const privilege of forbidden) {
      await f.migration.query(`GRANT ${privilege} ON ${table} TO ${f.roles.runtime}`);
      await assert.rejects(verify(), /permission/, `unexpected ${privilege} on ${table}`);
      await f.migration.query(`REVOKE ${privilege} ON ${table} FROM ${f.roles.runtime}`);
    }
  }
  await verify();
});

test('operator verification requires read-only MCP usage access', async t => {
  const f = await privilegeFixture();
  t.after(f.close);
  await migrate(f.migration, f.roles);
  const config = { ...f.roles, expectedDatabase: f.databaseName, schema: 'lantern' };
  const { verifyDatabase } = await import('./database-verification.js');
  const verify = () => verifyDatabase(f.admin, config, 'admin');
  await verify();
  await f.migration.query(`REVOKE SELECT ON mcp_tool_usage FROM ${f.roles.admin}`);
  await assert.rejects(verify(), /permission/);
  await f.migration.query(`GRANT SELECT, UPDATE (outcome) ON mcp_tool_usage TO ${f.roles.admin}`);
  await assert.rejects(verify(), /permission/);
});
