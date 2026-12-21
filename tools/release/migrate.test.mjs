import {assertSchemaReady} from '../../dist/server/schema.js';
import {privilegeFixture} from '../../dist/server/privilege-test-support.js';
import {test} from 'node:test';
import {createRequire} from 'node:module';
const parserPath=createRequire(import.meta.url).resolve('pg-connection-string');
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,mkdirSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

function run(patch={},failure=false,child) {
 const cwd=mkdtempSync(join(tmpdir(),'lantern-migrate-test-'));
 try {
  execFileSync('git',['init','--quiet'],{cwd});
  execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.test','commit','--allow-empty','-qm','fixture'],{cwd});
  const sha=execFileSync('git',['rev-parse','HEAD'],{cwd,encoding:'utf8'}).trim();
  mkdirSync(join(cwd,'dist/server'),{recursive:true});
  writeFileSync(join(cwd,'dist/server/migrate.js'),child ?? `const assert=require('node:assert/strict');const fs=require('node:fs');const url=new URL(process.env.MIGRATION_DATABASE_URL);const ssl=require(${JSON.stringify(parserPath)})(url.href).ssl;assert.notEqual(ssl.rejectUnauthorized,false);assert.equal(ssl.ca,process.env.MIGRATION_DATABASE_CA);assert.equal(typeof ssl.checkServerIdentity,'function');assert.equal(fs.statSync(url.searchParams.get('sslrootcert')).mode&0o777,0o600);fs.writeFileSync('certificate-path',url.searchParams.get('sslrootcert'));fs.writeFileSync('ran',process.env.RELEASE_SHA);console.error('synthetic-private-value');process.exit(${failure?1:0});`);
  execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-keyout',join(cwd,'key.pem'),'-out',join(cwd,'ca.pem'),'-days','1','-subj','/CN=synthetic-test-ca','-addext','basicConstraints=critical,CA:TRUE'],{stdio:'pipe'});
  const env={MIGRATION_DATABASE_CA:readFileSync(join(cwd,'ca.pem'),'utf8'),PATH:process.env.PATH,RELEASE_SHA:sha,RELEASE_TARGET:'stage',MIGRATION_DATABASE_URL:'postgresql://lantern_stage_migration:synthetic-private-value@proxy.example.test:5432/railway',LANTERN_DB_EXPECTED_ENDPOINT:'proxy.example.test:5432',LANTERN_DB_NAME:'railway',LANTERN_DB_SCHEMA:'lantern',LANTERN_DB_RUNTIME_ROLE:'lantern_stage_runtime',LANTERN_DB_MIGRATION_ROLE:'lantern_stage_migration',LANTERN_DB_ADMIN_ROLE:'lantern_stage_admin',...patch};
  const result=spawnSync(process.execPath,[resolve('tools/release/migrate.mjs')],{cwd,env,encoding:'utf8'});
  return {...result,sha,certificateExists:existsSync(join(cwd,'certificate-path'))&&existsSync(readFileSync(join(cwd,'certificate-path'),'utf8')),ran:existsSync(join(cwd,'ran'))?readFileSync(join(cwd,'ran'),'utf8'):null};
 } finally {rmSync(cwd,{recursive:true,force:true});}
}
test('release migrates the exact checkout using dedicated credentials without exposing child output',()=>{
 const result=run();assert.equal(result.status,0,result.stderr);assert.equal(result.ran,result.sha);assert.equal(result.certificateExists,false);assert.doesNotMatch(result.stdout+result.stderr,/synthetic-private-value/);
});
test('release refuses wrong revisions, mixed credentials, wrong database targets and unverified TLS before connecting',()=>{
 for(const patch of [
  {MIGRATION_DATABASE_CA:'not a certificate'}, {MIGRATION_DATABASE_CA:''},
  {RELEASE_SHA:'b'.repeat(40)}, {RELEASE_TARGET:'other'}, {LANTERN_DB_EXPECTED_ENDPOINT:'other.example.test:5432'},
  {LANTERN_DB_NAME:'wrong'}, {LANTERN_DB_SCHEMA:'public'}, {LANTERN_DB_MIGRATION_ROLE:'postgres'},
  {LANTERN_DB_ADMIN_ROLE:'lantern_stage_runtime'}, {DATABASE_URL:'synthetic-private-value'}, {ADMIN_DATABASE_URL:'synthetic-private-value'},
  {BOOTSTRAP_DATABASE_URL:'synthetic-private-value'},
  ...['disable','prefer','require','verify-ca'].map(mode=>({MIGRATION_DATABASE_URL:`postgresql://lantern_stage_migration:synthetic-private-value@proxy.example.test:5432/railway?sslmode=${mode}`})),
  {MIGRATION_DATABASE_URL:'postgresql://postgres:synthetic-private-value@proxy.example.test:5432/railway'},
  {MIGRATION_DATABASE_URL:'postgresql://lantern_stage_migration:synthetic-private-value@proxy.example.test:5432/railway?options=-c%20search_path=public'},
 ]) {
  const result=run(patch);assert.equal(result.status,1,JSON.stringify(Object.keys(patch)));assert.equal(result.ran,null);assert.doesNotMatch(result.stdout+result.stderr,/synthetic-private-value/);
 }
});
test('a failed migration blocks delivery and suppresses database diagnostics',()=>{
 const result=run({},true);assert.equal(result.status,1);assert.equal(result.ran,result.sha);assert.equal(result.certificateExists,false);assert.doesNotMatch(result.stdout+result.stderr,/synthetic-private-value/);
});
test('production migrations require production roles',()=>{
 const result=run({RELEASE_TARGET:'production',LANTERN_DB_RUNTIME_ROLE:'lantern_production_runtime',LANTERN_DB_MIGRATION_ROLE:'lantern_production_migration',LANTERN_DB_ADMIN_ROLE:'lantern_production_admin',MIGRATION_DATABASE_URL:'postgresql://lantern_production_migration:synthetic-private-value@proxy.example.test:5432/railway'});
 assert.equal(result.status,0,result.stderr);assert.equal(result.ran,result.sha);
});

// The release fixture validates the hosted settings. Its child switches to disposable
// local roles before running the compiled CLI. Inject faults only at the pg boundary.
function runLocal(fixture, fault = '', {standalone = false} = {}) {
 const url = new URL(fixture.migration.options.connectionString);
 const env = {
  MIGRATION_DATABASE_URL: url.href, LANTERN_DB_EXPECTED_ENDPOINT: url.host,
  LANTERN_DB_NAME: fixture.databaseName, LANTERN_DB_SCHEMA: 'lantern',
  LANTERN_DB_RUNTIME_ROLE: fixture.roles.runtime, LANTERN_DB_ADMIN_ROLE: fixture.roles.admin,
  LANTERN_DB_MIGRATION_ROLE: fixture.roles.migration,
 };
 const child = `
  const pg = require(${JSON.stringify(createRequire(import.meta.url).resolve('pg'))});
  const query = pg.Client.prototype.query;
  pg.Client.prototype.query = function(sql, ...args) {
   ${fault}
   return query.call(this, sql, ...args);
  };
  import(${JSON.stringify(resolve('dist/server/migrate.js'))});
 `;
 if (standalone) return spawnSync(process.execPath, ['--eval', child], {encoding: 'utf8', env});
 return run({LOCAL_SETTINGS: JSON.stringify(env)}, false, `
  Object.assign(process.env, JSON.parse(process.env.LOCAL_SETTINGS));
  ${child}
 `);
}

test('a lost commit acknowledgement blocks delivery even when PostgreSQL applied the migration', async () => {
 const fixture = await privilegeFixture();
 try {
  const result = runLocal(fixture, `
    if (sql === 'COMMIT') return query.call(this, sql, ...args).then(() => { throw new Error('Query read timeout'); });
    if (sql === 'ROLLBACK') throw new Error('synthetic-private-value');
  `);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /phase=commit reason=client-timeout/);
  assert.match(result.stderr, /commit outcome unknown/i);
  assert.match(result.stderr, /verify the ledger/i);
  assert.doesNotMatch(result.stderr, /synthetic-private-value|Query read timeout|postgresql|COMMIT/);
  await assertSchemaReady(fixture.runtime);
 } finally { await fixture.close(); }
});

test('a grants failure reports the original category and rolls back schema changes', async () => {
 const fixture = await privilegeFixture();
 try {
  const result = runLocal(fixture, `
    if (/^GRANT /.test(sql)) return query.call(this, "CREATE TABLE public.synthetic_private_value (id integer)");
  `);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /phase=grants reason=permission-denied/);
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic_private_value|CREATE TABLE|commit outcome/i);
  assert.equal((await fixture.migration.query("SELECT to_regclass('schema_migrations') AS ledger")).rows[0].ledger, null);
 } finally { await fixture.close(); }
});

test('a blocked migration distinguishes advisory lock contention from schema execution', async () => {
 const fixture = await privilegeFixture();
 const blocker = await fixture.migration.connect();
 try {
  await fixture.bootstrap.query(`ALTER ROLE "${fixture.roles.migration}" SET lock_timeout = '100ms'`);
  await blocker.query('BEGIN');
  await blocker.query('SELECT pg_advisory_xact_lock(hashtext(current_database()), hashtext(current_schema()))');
  const result = runLocal(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /phase=lock reason=lock-unavailable/);
 } finally {
  await blocker.query('ROLLBACK');
  blocker.release();
  await fixture.close();
 }
});

test('only known failure labels reach Actions, even if rollback also fails', async () => {
 const fixture = await privilegeFixture();
 try {
  for (const [prefix, code, message, expected] of [
   ['SELECT current_database()', '28P01', 'private', 'phase=target reason=authentication'],
   ['SELECT current_database()', 'ETIMEDOUT', 'private', 'phase=target reason=connection-timeout'],
   ['SELECT current_database()', '', 'Connection terminated due to connection timeout', 'phase=target reason=connection-timeout'],
   ['SELECT current_database()', 'CERT_HAS_EXPIRED', 'private', 'phase=target reason=tls'],
   ['BEGIN', 'ECONNRESET', 'private', 'phase=begin reason=connection'],
   ['CREATE TABLE', '57014', 'canceling statement due to statement timeout', 'phase=schema reason=statement-timeout'],
   ['CREATE TABLE', '57014', 'private', 'phase=schema reason=cancelled'],
   ['CREATE TABLE', '42P01', 'private', 'phase=schema reason=database'],
   ['CREATE TABLE', 'private-code', 'private', 'phase=schema reason=unknown'],
  ]) {
   const result = runLocal(fixture, `
     if (sql.startsWith(${JSON.stringify(prefix)})) {
      const error = new Error(${JSON.stringify(message)});
      error.code = ${JSON.stringify(code)};
      error.detail = process.env.MIGRATION_DATABASE_URL;
      throw error;
     }
     if (sql === 'ROLLBACK') throw new Error('private rollback failure');
   `);
   assert.equal(result.status, 1);
   assert.equal(result.stdout, '');
   assert.equal(result.stderr, `Database migration failed. ${expected}. Application deployment blocked. Verify the ledger before retry or recovery.\n`);
  }
 } finally { await fixture.close(); }
});

test('a socket closing during commit reports an unknown outcome without dumping the connection error', async () => {
 const fixture = await privilegeFixture();
 try {
  const result = runLocal(fixture, `
    if (sql === 'COMMIT') this.connection.stream.destroy();
  `);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /phase=commit reason=connection\. Commit outcome unknown/);
  assert.doesNotMatch(result.stderr, /terminated|Error:|postgresql/);
 } finally { await fixture.close(); }
});

test('the standalone runner warns that commit is uncertain without revealing raw errors', async () => {
 const fixture = await privilegeFixture();
 try {
  const result = runLocal(fixture, `
   if (sql === 'COMMIT') throw new Error(process.env.MIGRATION_DATABASE_URL);
  `, {standalone: true});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /phase=commit reason=unknown\]\. Commit outcome unknown/);
  assert.doesNotMatch(result.stderr + result.stdout, /postgresql|Error:/);
 } finally { await fixture.close(); }
});

test('the wrapper reports the failed preflight check without reflecting its input', () => {
 for (const [patch, reason] of [
  [{RELEASE_SHA:'synthetic-private-value'}, 'revision'],
  [{DATABASE_URL:'synthetic-private-value'}, 'credentials'],
  [{MIGRATION_DATABASE_CA:'synthetic-private-value'}, 'target-settings'],
 ]) {
  const result = run(patch);
  assert.equal(result.status, 1);
  assert.equal(result.ran, null);
  assert.ok(result.stderr.includes(`phase=preflight reason=${reason}`), result.stderr);
  assert.doesNotMatch(result.stderr + result.stdout, /synthetic-private-value/);
 }
});

test('the wrapper fails closed on malformed, legacy or interrupted runner output', () => {
 for (const [child, reason] of [
  ["console.error('Migration failed [phase=commit reason=synthetic-private-value].');process.exit(1)", 'unknown'],
  ["console.error('synthetic-private-value');process.exit(1)", 'unknown'],
  ["console.log('synthetic-private-value');process.kill(process.pid,'SIGTERM')", 'interrupted'],
 ]) {
  const result = run({}, false, child);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, `Database migration failed. phase=runner reason=${reason}. Application deployment blocked. Verify the ledger before retry or recovery.\n`);
 }
});
