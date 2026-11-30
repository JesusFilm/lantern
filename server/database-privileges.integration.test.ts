import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
      "UPDATE weekly_goal_carryovers SET target_goal_id='changed'", 'DELETE FROM weekly_goal_carryovers',
      'TRUNCATE weekly_goal_carryovers', 'DELETE FROM weekly_plans',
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

test('carry-over receipts reserve each source and target within a member’s department and week until admin removes their plan', async () => {
  const fixture = await privilegeFixture();
  const { migration, runtime, admin, roles } = fixture;
  try {
    await migrate(migration, roles);
    const member = randomUUID(), peer = randomUUID(), team = randomUUID(), otherTeam = randomUUID();
    await admin.query(`INSERT INTO users(id,google_sub,email,name) VALUES
      ($1,'member','member@example.test','Member'), ($2,'peer','peer@example.test','Peer')`, [member, peer]);
    await admin.query("INSERT INTO departments(id,name) VALUES($1,'Team'),($2,'Other team')", [team, otherTeam]);
    const scope = [member, team, '2026-11-30'];
    const otherScopes = [[peer, team, '2026-11-30'], [member, otherTeam, '2026-11-30'], [member, team, '2026-12-07']];
    const savePlan = (keys: string[], version: number) => runtime.query(
      "INSERT INTO weekly_plans(user_id,department_id,week_start,version,goals) VALUES($1,$2,$3,$4,'[]')", [...keys, version]);
    const record = (keys: string[], version: number, source: string, target: string) => runtime.query(
      `INSERT INTO weekly_goal_carryovers(user_id,department_id,week_start,plan_version,source_goal_id,target_goal_id)
       VALUES($1,$2,$3,$4,$5,$6)`, [...keys, version, source, target]);
    for (const keys of [scope, ...otherScopes]) {
      await savePlan(keys, 1);
      await record(keys, 1, 'source', 'target');
    }
    await savePlan(scope, 2);
    await assert.rejects(record(scope, 2, 'source', 'different-target'), {code:'23505'});
    await assert.rejects(record(scope, 2, 'different-source', 'target'), {code:'23505'});
    for (const keys of otherScopes) {
      await assert.rejects(record(keys, 2, 'new-source', 'new-target'), {code:'23503'});
    }
    await record(scope, 2, 'new-source', 'new-target');
    await admin.query('DELETE FROM weekly_plans WHERE user_id=$1 AND department_id=$2 AND week_start=$3 AND version=1', scope);
    assert.deepEqual((await runtime.query(`SELECT target_goal_id FROM weekly_goal_carryovers
      WHERE user_id=$1 AND department_id=$2 AND week_start=$3`, scope)).rows, [{target_goal_id:'new-target'}]);
    assert.equal((await runtime.query("SELECT * FROM weekly_goal_carryovers WHERE target_goal_id='target'")).rowCount, 3);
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
