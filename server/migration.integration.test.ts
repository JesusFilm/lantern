import { privilegeFixture } from './privilege-test-support.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import express from 'express';
import { createApp } from './app.js';
import { accessRoutes } from './access.js';
import { createDatabase } from './database.js';
import { migrate, assertSchemaReady } from './schema.js';
import { approveEmail } from './admission.js';
test('empty schema is unready; concurrent and repeated migrations preserve operator configuration', async () => {
  const admin = createDatabase(process.env.DATABASE_URL!);
  const schema = `migration_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set('options', `-c search_path=${schema}`);
  const db = createDatabase(url.href);
  try {
    await assert.rejects(assertSchemaReady(db));
    await Promise.all([migrate(db), migrate(db), migrate(db)]);
    await approveEmail(db, 'person@example.test');
    await migrate(db);
    await assertSchemaReady(db);
    // Migration/operator storage boundary: verify existing rows, not just successful DDL.
    assert.deepEqual((await db.query('SELECT email FROM approved_emails')).rows, [{ email: 'person@example.test' }]);
    await db.query('ALTER TABLE users RENAME TO unavailable_users');
    await assert.rejects(assertSchemaReady(db));
  } finally { await db.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); }
});

// Replay the original catalogue migrations to reconstruct a pre-retirement database.
async function restoreChangelog(db: ReturnType<typeof createDatabase>) {
  await db.query('DELETE FROM schema_migrations WHERE version IN (19,20,22,24)');
  await migrate(db);
  await db.query('ALTER TABLE focus_review_notes DROP COLUMN idempotency_key; DROP TABLE IF EXISTS mcp_tool_usage,review_discussion_grants,lead_read_grants,review_request_grants; DELETE FROM schema_migrations WHERE version IN (32,33,34,35,36)');
}

test('schema 22 and Slack schema 23 installations upgrade without retaining the changelog',async()=>{
 const admin=createDatabase(process.env.DATABASE_URL!);
 const schema=`migration_${randomUUID().replaceAll('-','')}`;
 await admin.query(`CREATE SCHEMA ${schema}`);
 const url=new URL(process.env.DATABASE_URL!);url.searchParams.set('options',`-c search_path=${schema}`);
 const db=createDatabase(url.href);
 try {
  await migrate(db);
  await db.query('DROP TABLE weekly_goal_assessments,slack_update_forms,slack_deliveries,slack_accounts,slack_bot_settings,slack_preferences');
  await restoreChangelog(db);
  await db.query('ALTER TABLE changelog_entries DROP COLUMN change_type');
  await db.query('DELETE FROM schema_migrations WHERE version IN (23,24,25)');
  await approveEmail(db,'preserved@example.test');
  await assert.rejects(assertSchemaReady(db));
  await Promise.all([migrate(db),migrate(db)]);
  await assertSchemaReady(db);
  assert.equal((await db.query('SELECT version FROM schema_migrations WHERE version IN (22,23)')).rowCount,2);
  assert.deepEqual((await db.query('SELECT email FROM approved_emails')).rows,[{email:'preserved@example.test'}]);
  assert.equal((await db.query("SELECT to_regclass('changelog_entries') AS entries")).rows[0].entries,null);
  await db.query('SELECT id,update_id FROM slack_update_forms LIMIT 0');
  // Reconstruct deployed Slack schema 23, then retry the upgrade concurrently.
  await restoreChangelog(db);
  await db.query('ALTER TABLE changelog_entries DROP COLUMN change_type');
  await db.query('DELETE FROM schema_migrations WHERE version=24');
  await assert.rejects(assertSchemaReady(db));
  await Promise.all([migrate(db),migrate(db)]);
  await assertSchemaReady(db);
  assert.deepEqual((await db.query('SELECT version FROM schema_migrations WHERE version >= 23 ORDER BY version')).rows,[{version:23},{version:24},{version:25},{version:26},{version:27},{version:28},{version:29},{version:30},{version:31},{version:32},{version:33},{version:34},{version:35},{version:36}]);
  assert.equal((await db.query("SELECT to_regclass('changelog_products') AS products")).rows[0].products,null);
  await db.query('SELECT id,update_id FROM slack_update_forms LIMIT 0');
 } finally {await db.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();}
});

test('failed migration rolls back partial DDL and a blocked migrator fails within the database timeout', { timeout: 15000 }, async () => {
  const admin = createDatabase(process.env.DATABASE_URL!);
  const schema = `migration_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set('options', `-c search_path=${schema}`);
  const db = createDatabase(url.href);
  try {
    // A legacy incompatible relation forces a failure part-way through baseline adoption.
    await db.query('CREATE TABLE memberships (invalid text)');
    await assert.rejects(migrate(db));
    assert.equal((await db.query("SELECT to_regclass('schema_migrations') AS table_name")).rows[0].table_name, null);
    await db.query('DROP TABLE memberships');
    const blocker = await db.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT pg_advisory_xact_lock(hashtext(current_database()), hashtext(current_schema()))');
      await assert.rejects(migrate(db));
    } finally { await blocker.query('ROLLBACK'); blocker.release(); }
    await migrate(db);
    await assertSchemaReady(db);
  } finally { await db.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); }
});


test('upgrading the hosted baseline preserves existing accounts and requires the approval migration', async () => {
  const admin = createDatabase(process.env.DATABASE_URL!);
  const schema = `migration_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set('options', `-c search_path=${schema}`);
  const db = createDatabase(url.href);
  try {
    await migrate(db);
    // Reconstruct migration 1's deployed shape without destroying its legacy account.
    await db.query(`DROP FUNCTION guard_suspended_membership() CASCADE;
      DROP FUNCTION owner_set_suspension(uuid,boolean), owner_set_lead(uuid,uuid,uuid), owner_approve_email(text);
      ALTER TABLE owner_audit DROP COLUMN incoming_account_id,DROP COLUMN outgoing_account_id;
      ALTER TABLE users DROP COLUMN suspended_at,DROP COLUMN access_revision;
      DELETE FROM schema_migrations WHERE version=27;
      DROP TABLE approved_emails`);
    await db.query('DELETE FROM schema_migrations WHERE version IN (2,3,5,6)');
    await db.query('ALTER TABLE users ADD COLUMN hosted_domain text NOT NULL; CREATE TABLE allowed_domains(domain text PRIMARY KEY); DROP FUNCTION enroll_member(uuid,text)');
    const userId = randomUUID();
    await db.query("INSERT INTO users(id,google_sub,email,name,hosted_domain) VALUES($1,'legacy-sub','legacy@example.test','Legacy person','example.test')", [userId]);
    await assert.rejects(assertSchemaReady(db));
    await Promise.all([migrate(db), migrate(db)]);
    await assertSchemaReady(db);
    assert.deepEqual((await db.query('SELECT id,name FROM users')).rows, [{id:userId,name:'Legacy person'}]);
    assert.deepEqual((await db.query('SELECT email FROM approved_emails')).rows, []);
    await db.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,'personal-sub','personal@gmail.com','Personal')", [randomUUID()]);
    await migrate(db);
    assert.equal((await db.query('SELECT count(*) FROM users')).rows[0].count, '2');
  } finally { await db.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); }
});

test('identity enrollment migration preserves legacy duplicates and membership history while refusing new ambiguous assignments', async () => {
  const admin = createDatabase(process.env.DATABASE_URL!);
  const schema = `identity_migration_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set('options', `-c search_path=${schema}`);
  const db = createDatabase(url.href);
  try {
    await migrate(db);
    await db.query('DROP FUNCTION guard_membership_identity() CASCADE; DROP TABLE auth_identity_candidates; DELETE FROM schema_migrations WHERE version=11');
    const lead = randomUUID(), duplicate = randomUUID(), department = randomUUID();
    await db.query("INSERT INTO users VALUES($1,'legacy','lead@example.test','Original'),($2,'jesusfilm:new','lead@example.test','Duplicate')", [lead, duplicate]);
    await db.query("INSERT INTO departments(id,name) VALUES($1,'Preserved')", [department]);
    await db.query("INSERT INTO memberships VALUES($1,$2,'career-lead',NULL)", [lead, department]);
    const before = (await db.query('SELECT * FROM memberships')).rows;
    await assert.rejects(assertSchemaReady(db));
    await migrate(db); await migrate(db); await assertSchemaReady(db);
    assert.deepEqual((await db.query('SELECT * FROM memberships')).rows, before);
    assert.equal((await db.query('SELECT id FROM users')).rowCount, 2);
    await assert.rejects(db.query("INSERT INTO memberships VALUES($1,$2,'member',NULL)", [duplicate, department]), { code: 'P0409' });
    await db.query('ALTER TABLE memberships DISABLE TRIGGER guard_membership_identity');
    await assert.rejects(assertSchemaReady(db), /identity guard/);
  } finally { await db.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); }
});

test('review migration rejects old-writer confirmation without a current request and preserves existing baselines', async () => {
  const {privilegeFixture}=await import('./privilege-test-support.js');
  const f=await privilegeFixture();
  const server=createServer();
  try {
    await migrate(f.migration,f.roles);
    // Reconstruct the deployed schema-11 guard before upgrading real saved data.
    await f.migration.query(`DELETE FROM schema_migrations WHERE version=12;
      CREATE OR REPLACE FUNCTION guard_focus_review() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $guard$
      DECLARE requested integer;
      BEGIN
        IF NEW.status='confirmed' AND OLD.status='draft' THEN
          SELECT version INTO requested FROM focus_review_requests WHERE focus_id=OLD.id ORDER BY version DESC LIMIT 1;
          IF requested IS NOT NULL AND requested<>OLD.version THEN
            RAISE EXCEPTION 'Latest saved draft must be sent for review before confirmation.' USING ERRCODE='P0409';
          END IF;
          DELETE FROM coach_checkpoints WHERE focus_id=OLD.id;
        END IF;
        RETURN NEW;
      END $guard$;`);
    const lead=randomUUID(),department=randomUUID(),legacy=randomUUID(),pending=randomUUID();
    await f.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1::uuid,$1::text,'lead@example.test','Lead')",[lead]);
    await f.admin.query("INSERT INTO departments(id,name) VALUES($1,'Team')",[department]);
    await f.admin.query("INSERT INTO memberships VALUES($1,$2,'career-lead',NULL)",[lead,department]);
    for(const id of [legacy,pending]) await f.runtime.query(`INSERT INTO position_focuses(id,user_id,department_id,title,period_start,period_end,sections)
      VALUES($1,$2,$3,'Existing focus','2026-01-01','2026-12-31','[{"kind":"normal","objective":"Support onboarding","goals":["Publish by June"]}]')`,[id,lead,department]);
    const oldConfirm=(id:string)=>f.runtime.query("UPDATE position_focuses SET status='confirmed',confirmed_at=now(),confirmed_by=$2,version=version+1 WHERE id=$1 RETURNING *",[id,lead]);
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const address=server.address();
    assert.ok(address && typeof address!=='string');
    const origin=`http://127.0.0.1:${address.port}`;
    const app=express();
    // Preserve only schema 11's no-request SQL write. Reuse accessRoutes' actual
    // terminal error middleware, unchanged from 2cd0baf, so a real PostgreSQL
    // rejection crosses the same HTTP serializer. The stack lookup is confined
    // to this compatibility fixture; it does not rehearse legacy authorization.
    const legacyErrorHandler=accessRoutes(f.runtime,{origin}).stack.at(-1)?.handle;
    assert.equal(legacyErrorHandler?.length,4,'accessRoutes must end with its error middleware.');
    app.post('/schema-11/focuses/:id/confirm',async(req,res)=>{
      res.json((await oldConfirm(String(req.params.id))).rows[0]);
    });
    app.use(legacyErrorHandler);
    app.use(createApp(f.runtime,{origin,localUserId:lead}));
    server.on('request',app);
    const confirmOverHttp=(path:string)=>fetch(origin+path,{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({version:1}),
    });
    const oldPath=`/schema-11/focuses/${pending}/confirm`;
    const legacyResponse=await confirmOverHttp(`/schema-11/focuses/${legacy}/confirm`);
    assert.equal(legacyResponse.status,200);
    assert.equal((await legacyResponse.json() as {status:string}).status,'confirmed');
    const baseline=(await f.runtime.query('SELECT * FROM position_focuses WHERE id=$1',[legacy])).rows[0];
    await f.runtime.query("INSERT INTO coach_checkpoints VALUES($1,$2)",[pending,JSON.stringify({work:"Private writing"})]);
    const readPending=async()=>{
      const response=await fetch(`${origin}/api/coach/focuses/${pending}`);
      assert.equal(response.status,200);
      return response.json();
    };
    const pendingBefore=await readPending();
    await Promise.all([migrate(f.migration,f.roles),migrate(f.migration,f.roles)]);
    await migrate(f.migration,f.roles);
    const oldResponse=await confirmOverHttp(oldPath);
    assert.equal(oldResponse.status,503,'The schema-11 HTTP handler does not translate the guard error into a conflict.');
    assert.deepEqual(await oldResponse.json(),{error:'The service is temporarily unavailable. Please try again.'});
    assert.deepEqual(await readPending(),pendingBefore);
    const currentResponse=await confirmOverHttp(`/api/department/members/${lead}/focuses/${pending}/confirm`);
    assert.equal(currentResponse.status,409);
    assert.deepEqual(await currentResponse.json(),{error:'Send the latest saved version for review before confirming.'});
    assert.deepEqual(await readPending(),pendingBefore);
    await assert.rejects(oldConfirm(pending),{code:'P0409'});
    assert.deepEqual((await f.runtime.query('SELECT * FROM position_focuses WHERE id=$1',[legacy])).rows[0],baseline);
    assert.equal((await f.runtime.query('SELECT document FROM coach_checkpoints WHERE focus_id=$1',[pending])).rowCount,1);
    assert.equal((await f.runtime.query('SELECT status,version FROM position_focuses WHERE id=$1',[pending])).rows[0].status,'draft');
    await f.runtime.query("INSERT INTO focus_review_requests(id,focus_id,version,document) VALUES($1,$2,1,'{}')",[randomUUID(),pending]);
    await f.runtime.query('UPDATE position_focuses SET version=2 WHERE id=$1',[pending]);
    await assert.rejects(oldConfirm(pending),{code:'P0409'});
    await f.runtime.query("INSERT INTO focus_review_requests(id,focus_id,version,document) VALUES($1,$2,2,'{}')",[randomUUID(),pending]);
    const requestedResponse=await confirmOverHttp(oldPath);
    assert.equal(requestedResponse.status,200);
    const confirmed=await requestedResponse.json() as {status:string;version:number};
    assert.equal(confirmed.status,'confirmed');
    assert.equal(confirmed.version,3);
    assert.equal((await f.runtime.query('SELECT document FROM coach_checkpoints WHERE focus_id=$1',[pending])).rowCount,0);
    // A confirmed row without request history remains valid on subsequent updates.
    await f.runtime.query('UPDATE position_focuses SET updated_at=updated_at WHERE id=$1',[legacy]);
    assert.deepEqual((await f.runtime.query('SELECT * FROM position_focuses WHERE id=$1',[legacy])).rows[0],baseline);
  } finally {
    server.closeAllConnections();
    if(server.listening) await new Promise<void>(resolve=>server.close(()=>resolve()));
    await f.close();
  }
});

test('schema 24 upgrades remove published changelog data, preserve Slack receipts and add empty private assessments without backfill',async()=>{
 const admin=createDatabase(process.env.DATABASE_URL!);
 const schema=`migration_${randomUUID().replaceAll('-','')}`;
 await admin.query(`CREATE SCHEMA ${schema}`);
 const url=new URL(process.env.DATABASE_URL!);url.searchParams.set('options',`-c search_path=${schema}`);
 const db=createDatabase(url.href);
 try {
  await migrate(db);
  await restoreChangelog(db);
  await db.query('DROP TABLE weekly_goal_assessments');
  await db.query('DELETE FROM schema_migrations WHERE version=25');
  const department=randomUUID(),author=randomUUID(),product=randomUUID();
  await db.query("INSERT INTO departments(id,name) VALUES($1,'Synthetic')",[department]);
  await db.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,$2,'author@example.test','Author')",[author,author]);
  await db.query("INSERT INTO changelog_products(id,department_id,name) VALUES($1,$2,'Synthetic')",[product,department]);
  await db.query("INSERT INTO changelog_entries(id,department_id,author_id,product_id,week,title,changed,benefit,links,change_type) VALUES($1,$2,$3,$4,'2026-11-30','Preserved change','Readable captions','Easier viewing','[\"https://example.test/change\"]','Improvement')",[randomUUID(),department,author,product]);
  await db.query("INSERT INTO slack_deliveries(job_key,department_id,status) VALUES('goal-assessment:preserved',$1,'sent')",[department]);
  await assert.rejects(assertSchemaReady(db));
  await migrate(db);await migrate(db);await assertSchemaReady(db);
  assert.deepEqual((await db.query('SELECT job_key,status FROM slack_deliveries')).rows,[{job_key:'goal-assessment:preserved',status:'sent'}]);
  assert.equal((await db.query('SELECT * FROM weekly_goal_assessments')).rowCount,0);
  assert.deepEqual((await db.query("SELECT to_regclass('changelog_entries') AS entries, to_regclass('changelog_products') AS products")).rows,[{entries:null,products:null}]);
 } finally {await db.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();}
});

test('schema 26 preflights conflicting active names on upgrade and retains archived names', async () => {
  const admin = createDatabase(process.env.DATABASE_URL!);
  const schema = 'department_upgrade_' + randomUUID().replaceAll('-', '');
  await admin.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set('options', `-c search_path=${schema}`);
  const db = createDatabase(url.href);
  try {
    await migrate(db);
    await db.query(`DROP FUNCTION expire_owner_receipts(),create_owner_department(uuid,text),change_owner_department(uuid,integer,text,text);
      DROP TABLE owner_audit,owner_rate_limits,department_creation_keys;
      DROP INDEX department_active_name; ALTER TABLE departments DROP COLUMN revision;
      DELETE FROM schema_migrations WHERE version=26`);
    const first = randomUUID(),
      second = randomUUID();
    await db.query("INSERT INTO departments(id,name) VALUES($1,'Example'),($2,' example ')", [first, second]);
    await assert.rejects(migrate(db), /duplicate active department names/);
    assert.equal((await db.query('SELECT version FROM schema_migrations WHERE version=26')).rowCount, 0);
    await db.query('UPDATE departments SET deleted_at=now() WHERE id=$1', [second]);
    await migrate(db);
    assert.deepEqual((await db.query('SELECT revision FROM departments ORDER BY id')).rows, [
      { revision: 1 },
      { revision: 1 },
    ]);
    await assertSchemaReady(db);
  } finally {
    await db.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});

test('schema readiness detects an unavailable department lifecycle store', async () => {
  const f = await privilegeFixture();
  try {
    await migrate(f.migration, f.roles);
    await assertSchemaReady(f.runtime);
    await f.migration.query('ALTER TABLE owner_audit RENAME TO synthetic_unavailable_receipts');
    await assert.rejects(assertSchemaReady(f.runtime));
  } finally {
    await f.close();
  }
});

test('upgrading schema 28 retains focus grants without granting Guide access', async t => {
  const f = await privilegeFixture();
  t.after(f.close);
  await migrate(f.migration, f.roles);
  await f.migration.query('DROP TABLE guide_read_grants; DELETE FROM schema_migrations WHERE version=29');
  const id = randomUUID();
  await f.admin.query("INSERT INTO users(id,google_sub,name,email) VALUES ($1,'jesusfilm:reader','Reader','reader@example.test')", [id]);
  await f.runtime.query('INSERT INTO focus_read_grants(account_id,granted_by) VALUES($1,$1)', [id]);
  await assert.rejects(assertSchemaReady(f.runtime), /migration is missing/);
  await migrate(f.migration, f.roles);
  await migrate(f.migration, f.roles);
  await assertSchemaReady(f.runtime);
  assert.deepEqual((await f.runtime.query('SELECT account_id FROM focus_read_grants WHERE revoked_at IS NULL')).rows, [{ account_id: id }]);
  assert.deepEqual((await f.runtime.query('SELECT account_id FROM guide_read_grants')).rows, []);
});

test('schema 30 preserves focus and Guide grants without enabling draft writes', async t => {
  const f = await privilegeFixture();
  t.after(f.close);
  await migrate(f.migration, f.roles);
  await f.migration.query('DROP TABLE focus_write_grants,draft_creation_keys,draft_removal_previews; DELETE FROM schema_migrations WHERE version=30');
  const id = randomUUID();
  await f.admin.query("INSERT INTO users(id,google_sub,name,email) VALUES ($1,'jesusfilm:reader','Reader','reader@example.test')", [id]);
  await f.runtime.query('INSERT INTO focus_read_grants(account_id,granted_by) VALUES($1,$1)', [id]);
  await f.runtime.query('INSERT INTO guide_read_grants(account_id,granted_by) VALUES($1,$1)', [id]);
  await assert.rejects(assertSchemaReady(f.runtime), /migration is missing/);
  await migrate(f.migration, f.roles);
  await migrate(f.migration, f.roles);
  await assertSchemaReady(f.runtime);
  assert.deepEqual((await f.runtime.query('SELECT account_id FROM focus_read_grants WHERE revoked_at IS NULL')).rows, [{account_id:id}]);
  assert.deepEqual((await f.runtime.query('SELECT account_id FROM guide_read_grants WHERE revoked_at IS NULL')).rows, [{account_id:id}]);
  assert.deepEqual((await f.runtime.query('SELECT account_id FROM focus_write_grants')).rows, []);
});

test('schema 32 retires changelog after availability without losing its data or grants', async t => {
  const f = await privilegeFixture();
  t.after(() => f.close());
  await migrate(f.migration, f.roles);
  const db = f.migration;
  await restoreChangelog(db);
  const department = randomUUID(), author = randomUUID(), product = randomUUID(), token = randomUUID();
  await db.query("INSERT INTO departments(id,name) VALUES($1,'Example')", [department]);
  await db.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,$2,'user@example.test','Member')", [author,author]);
  await db.query("INSERT INTO changelog_products(id,department_id,name) VALUES($1,$2,'Example')", [product,department]);
  await db.query(`INSERT INTO changelog_entries(id,department_id,author_id,product_id,week,title,changed,benefit,links)
    VALUES($1,$2,$3,$4,'2026-11-30','Change','Captions','Access','["https://example.test/change"]')`,
    [randomUUID(),department,author,product]);
  await f.runtime.query(`INSERT INTO availability_tokens(id,user_id,department_id,name,token_hash,expires_at)
    VALUES($1,$2,$3,'Collector',repeat('a',64),now()+interval '1 day')`, [token,author,department]);
  assert.equal((await db.query('SELECT max(version) AS version FROM schema_migrations')).rows[0].version, 31);
  await assert.rejects(assertSchemaReady(f.runtime), /Required migration is missing/);

  // A dependency must prevent deletion and leave the compatibility schema usable.
  await db.query('CREATE VIEW migration_dependency AS SELECT id FROM changelog_entries');
  await assert.rejects(migrate(db, f.roles), {code:'2BP01'});
  assert.equal((await db.query('SELECT id FROM changelog_entries')).rowCount, 1);
  assert.equal((await db.query('SELECT version FROM schema_migrations WHERE version=32')).rowCount, 0);
  await db.query('DROP VIEW migration_dependency');

  await Promise.all([migrate(db, f.roles), migrate(db, f.roles)]);
  await assertSchemaReady(f.runtime);
  assert.deepEqual((await db.query(`SELECT to_regclass('changelog_entries') AS entries,
    to_regclass('changelog_products') AS products`)).rows, [{entries:null, products:null}]);
  assert.deepEqual((await db.query('SELECT version FROM schema_migrations WHERE version >= 31 ORDER BY version')).rows,
    [{version:31},{version:32},{version:33},{version:34},{version:35},{version:36}]);
  assert.deepEqual((await f.runtime.query('SELECT id FROM availability_tokens')).rows, [{id:token}]);
  assert.equal((await f.runtime.query('UPDATE availability_tokens SET revoked_at=now() WHERE id=$1', [token])).rowCount, 1);
  await assert.rejects(f.runtime.query('DELETE FROM availability_tokens'), {code:'42501'});
});

test('schema 33 keeps availability and existing grants, and starts with no delegated review access', async t => {
  const f = await privilegeFixture();
  t.after(f.close);
  const db = f.migration;
  await migrate(db, f.roles);
  await db.query('ALTER TABLE focus_review_notes DROP COLUMN idempotency_key; DROP TABLE IF EXISTS mcp_tool_usage,review_discussion_grants,lead_read_grants,review_request_grants; DELETE FROM schema_migrations WHERE version IN (33,34,35,36)');
  assert.equal((await db.query('SELECT max(version) AS version FROM schema_migrations')).rows[0].version, 32);
  const department = randomUUID(), account = randomUUID();
  await f.admin.query("INSERT INTO departments(id,name) VALUES($1,'Availability')", [department]);
  await f.admin.query("INSERT INTO users(id,google_sub,name,email) VALUES($1,'jesusfilm:writer','Writer','writer@example.test')", [account]);
  await f.admin.query("INSERT INTO memberships(user_id,department_id,role) VALUES($1,$2,'member')", [account,department]);
  for (const table of ['focus_read_grants','guide_read_grants','focus_write_grants']) {
    await f.runtime.query(`INSERT INTO ${table}(account_id,granted_by) VALUES($1,$1)`, [account]);
  }
  await f.runtime.query('UPDATE guide_read_grants SET revoked_by=$1,revoked_at=now() WHERE account_id=$1', [account]);
  await f.runtime.query(`INSERT INTO availability_tokens(id,user_id,department_id,name,token_hash,expires_at)
    VALUES(gen_random_uuid(),$1,$2,'Collector',repeat('a',64),now()+interval '1 day')`, [account,department]);
  await f.runtime.query(`INSERT INTO availability_mappings(department_id,source,external_person_id,user_id)
    VALUES($1,'ipayroll','worker',$2)`, [department,account]);
  await f.runtime.query(`INSERT INTO availability_imports(id,department_id,source,observed_at,coverage_start,coverage_end,records,content_hash,imported_by)
    VALUES(gen_random_uuid(),$1,'ipayroll',now(),current_date,current_date,'[{"externalPersonId":"worker","kind":"leave"}]',repeat('b',64),$2)`, [department,account]);
  const existing = async () => (await f.runtime.query(`SELECT
    (SELECT to_jsonb(r) FROM focus_read_grants r) AS reads,
    (SELECT to_jsonb(g) FROM guide_read_grants g) AS guide,
    (SELECT to_jsonb(w) FROM focus_write_grants w) AS writes,
    (SELECT to_jsonb(t) FROM availability_tokens t) AS token,
    (SELECT to_jsonb(m) FROM availability_mappings m) AS mapping,
    (SELECT to_jsonb(i) FROM availability_imports i) AS import`)).rows;
  const before = await existing();
  await assert.rejects(assertSchemaReady(f.runtime), /Required migration is missing/);

  // Force a failure after table creation. Schema 32 must still be usable.
  await db.query('CREATE TABLE active_review_request_grant(id integer)');
  await assert.rejects(migrate(db, f.roles), {code:'42P07'});
  assert.equal((await db.query("SELECT to_regclass('review_request_grants') AS grants")).rows[0].grants, null);
  assert.equal((await db.query('SELECT version FROM schema_migrations WHERE version=33')).rowCount, 0);
  assert.deepEqual(await existing(), before);
  await db.query('DROP TABLE active_review_request_grant');

  await Promise.all([migrate(db, f.roles), migrate(db, f.roles)]);
  await assertSchemaReady(f.runtime);
  assert.deepEqual(await existing(), before);
  assert.equal((await f.runtime.query('SELECT account_id FROM review_request_grants')).rowCount, 0);
  assert.equal((await f.runtime.query('UPDATE availability_tokens SET revoked_at=now() WHERE user_id=$1', [account])).rowCount, 1);
  await assert.rejects(f.runtime.query('DELETE FROM availability_imports'), {code:'42501'});
  await assert.rejects(f.runtime.query('UPDATE availability_mappings SET external_person_id=$1', ['other']), {code:'42501'});
  await assert.rejects(f.runtime.query('UPDATE availability_tokens SET token_hash=repeat(\'c\',64)'), {code:'42501'});
});

test('schema 34 adds no implicit lead access and preserves Send across a failed migration and retry', async t => {
  const f = await privilegeFixture();
  t.after(f.close);
  const db = f.migration;
  await migrate(db, f.roles);
  await db.query('ALTER TABLE focus_review_notes DROP COLUMN idempotency_key; DROP TABLE IF EXISTS mcp_tool_usage,review_discussion_grants,lead_read_grants; DELETE FROM schema_migrations WHERE version IN (34,35,36)');
  const account = randomUUID();
  await f.admin.query("INSERT INTO users(id,google_sub,name,email) VALUES($1,'jesusfilm:lead','Lead','lead@example.test')", [account]);
  await f.runtime.query('INSERT INTO review_request_grants(account_id,granted_by) VALUES($1,$1)', [account]);
  const grants = async () => (await f.runtime.query('SELECT * FROM review_request_grants')).rows;
  const before = await grants();
  await assert.rejects(assertSchemaReady(f.runtime), /Required migration is missing/);
  await db.query('CREATE TABLE active_lead_read_grant(id integer)');
  await assert.rejects(migrate(db, f.roles), {code:'42P07'});
  assert.equal((await db.query("SELECT to_regclass('lead_read_grants') AS grants")).rows[0].grants, null);
  assert.equal((await db.query('SELECT max(version) AS version FROM schema_migrations')).rows[0].version, 33);
  assert.deepEqual(await grants(), before);
  await db.query('DROP TABLE active_lead_read_grant');
  await Promise.all([migrate(db, f.roles), migrate(db, f.roles)]);
  await assertSchemaReady(f.runtime);
  assert.deepEqual(await grants(), before);
  assert.equal((await f.runtime.query('SELECT * FROM lead_read_grants')).rowCount, 0);
  const grant = () => f.runtime.query('INSERT INTO lead_read_grants(account_id,granted_by) VALUES($1,$1)', [account]);
  await grant();
  await assert.rejects(grant(), {code:'23505'});
  await f.runtime.query('UPDATE lead_read_grants SET revoked_by=$1,revoked_at=now() WHERE account_id=$1', [account]);
  await grant();
  assert.equal((await f.runtime.query('SELECT * FROM lead_read_grants')).rowCount, 2);
});

test('schema 35 preserves Lead grants and creates no discussion access on upgrade or retry', async t => {
  const f = await privilegeFixture();
  t.after(f.close);
  const db = f.migration;
  await migrate(db, f.roles);
  await db.query('ALTER TABLE focus_review_notes DROP COLUMN idempotency_key; DROP TABLE IF EXISTS mcp_tool_usage,review_discussion_grants; DELETE FROM schema_migrations WHERE version IN (35,36)');
  const account = randomUUID();
  await f.admin.query("INSERT INTO users(id,google_sub,name,email) VALUES($1,'jesusfilm:lead','Lead','lead@example.test')", [account]);
  await f.runtime.query('INSERT INTO lead_read_grants(account_id,granted_by) VALUES($1,$1)', [account]);
  const grants = async () => (await f.runtime.query('SELECT * FROM lead_read_grants')).rows;
  const before = await grants();
  await assert.rejects(assertSchemaReady(f.runtime), /Required migration is missing/);
  // Fail at the last DDL statement. Neither the grant table nor the new column can survive.
  await db.query('CREATE TABLE review_note_retry_key(id integer)');
  await assert.rejects(migrate(db, f.roles), {code:'42P07'});
  assert.equal((await db.query("SELECT to_regclass('review_discussion_grants') AS grants")).rows[0].grants, null);
  assert.equal((await db.query('SELECT max(version) AS version FROM schema_migrations')).rows[0].version, 34);
  assert.deepEqual(await grants(), before);
  await assert.rejects(db.query('SELECT idempotency_key FROM focus_review_notes'), {code:'42703'});
  await db.query('DROP TABLE review_note_retry_key');
  await Promise.all([migrate(db, f.roles), migrate(db, f.roles)]);
  await assertSchemaReady(f.runtime);
  assert.deepEqual(await grants(), before);
  assert.equal((await f.runtime.query('SELECT * FROM review_discussion_grants')).rowCount, 0);
  const grant = () => f.runtime.query('INSERT INTO review_discussion_grants(account_id,granted_by) VALUES($1,$1)', [account]);
  await grant();
  await assert.rejects(grant(), {code:'23505'});
  await f.runtime.query('UPDATE review_discussion_grants SET revoked_by=$1,revoked_at=now() WHERE account_id=$1', [account]);
  await grant();
  assert.equal((await f.runtime.query('SELECT * FROM review_discussion_grants')).rowCount, 2);
});

test('schema 35 preserves existing notes and reserves retry keys by author even after soft deletion', async t => {
  const f = await privilegeFixture();
  t.after(f.close);
  await migrate(f.migration, f.roles);
  await f.migration.query(`ALTER TABLE focus_review_notes DROP COLUMN IF EXISTS idempotency_key;
    DROP TABLE mcp_tool_usage,review_discussion_grants; DELETE FROM schema_migrations WHERE version IN (35,36)`);
  const author = randomUUID(), other = randomUUID(), department = randomUUID(), focus = randomUUID(), request = randomUUID();
  await f.admin.query(`INSERT INTO users(id,google_sub,email,name) VALUES
    ($1,'jesusfilm:member','member@example.test','Member'),($2,'jesusfilm:lead','lead@example.test','Lead')`, [author,other]);
  await f.admin.query("INSERT INTO departments(id,name) VALUES($1,'Support')", [department]);
  await f.runtime.query(`INSERT INTO position_focuses(id,user_id,department_id,title,period_start,period_end)
    VALUES($1,$2,$3,'Existing focus','2026-01-01','2026-12-31')`, [focus,author,department]);
  await f.runtime.query("INSERT INTO focus_review_requests(id,focus_id,version,document) VALUES($1,$2,1,'{}')", [request,focus]);
  const oldWriter = () => f.runtime.query("INSERT INTO focus_review_notes(id,request_id,author_id,body) VALUES($1,$2,$3,'Browser')",
    [randomUUID(),request,author]);
  await oldWriter();
  await migrate(f.migration, f.roles);
  await oldWriter();
  assert.equal((await f.runtime.query("SELECT id FROM focus_review_notes WHERE body='Browser' AND idempotency_key IS NULL")).rowCount, 2);
  const key = randomUUID();
  const insert = (id: string) => f.runtime.query(`INSERT INTO focus_review_notes(id,request_id,author_id,body,idempotency_key)
    VALUES($1,$2,$3,'Agent',$4) RETURNING id`, [randomUUID(),request,id,key]);
  const note = (await insert(author)).rows[0].id;
  await assert.rejects(insert(author), {code:'23505'});
  await f.runtime.query('UPDATE focus_review_notes SET deleted_at=now() WHERE id=$1', [note]);
  await assert.rejects(insert(author), {code:'23505'});
  await insert(other);
  await assert.rejects(f.runtime.query('UPDATE focus_review_notes SET idempotency_key=NULL'), {code:'42501'});
});

test('schema 36 upgrades without backfill and limits usage to append-only runtime and read-only operators', async t => {
  const f = await privilegeFixture();
  t.after(f.close);
  const { migration, runtime, admin, roles } = f;
  await migrate(migration, roles);
  await migration.query('DROP TABLE IF EXISTS mcp_tool_usage; DELETE FROM schema_migrations WHERE version=36');
  const account = randomUUID();
  await admin.query("INSERT INTO users(id,google_sub,name,email) VALUES($1,'synthetic','Member','member@example.test')", [account]);
  await assert.rejects(assertSchemaReady(runtime), /Required migration is missing/);
  await Promise.all([migrate(migration, roles), migrate(migration, roles)]);
  await assertSchemaReady(runtime);
  await runtime.query("SELECT 'mcp_tool_usage_account_time'::regclass");
  const events = () => admin.query('SELECT * FROM mcp_tool_usage');
  assert.equal((await events()).rowCount, 0);
  const append = (outcome: string, duration: number) => runtime.query(
    "INSERT INTO mcp_tool_usage(account_id,tool_name,outcome,duration_ms) VALUES($1,'focuses.list',$2,$3)",
    [account, outcome, duration],
  );
  await assert.rejects(append('invalid', 1), { code: '23514' });
  await assert.rejects(append('success', -1), { code: '23514' });
  await append('success', 0);
  await migrate(migration, roles);
  assert.equal((await events()).rowCount, 1);
  await assert.rejects(runtime.query('SELECT account_id FROM mcp_tool_usage'), { code: '42501' });
  await assert.rejects(admin.query('INSERT INTO mcp_tool_usage DEFAULT VALUES'), { code: '42501' });
  for (const role of [runtime, admin]) {
    for (const sql of ["UPDATE mcp_tool_usage SET outcome='failure'", 'DELETE FROM mcp_tool_usage', 'TRUNCATE mcp_tool_usage'])
      await assert.rejects(role.query(sql), { code: '42501' });
  }
  await admin.query('DELETE FROM users WHERE id=$1', [account]);
  assert.equal((await events()).rowCount, 0);
  await migration.query('DROP TABLE mcp_tool_usage');
  await assert.rejects(assertSchemaReady(runtime));
});
