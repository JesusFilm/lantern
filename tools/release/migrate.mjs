import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {validateHostedMigrationTarget} from './settings.mjs';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

// Production runs this wrapper from protected main against a separate candidate.
// Reconstruct diagnostics from local labels only. Older candidates may emit none.
const phases = ['configuration', 'target', 'connect', 'begin', 'lock', 'schema', 'grants', 'commit'];
const reasons = [
 'invalid-settings', 'connection-timeout', 'connection', 'tls', 'authentication',
 'client-timeout', 'statement-timeout', 'cancelled', 'lock-unavailable',
 'permission-denied', 'database', 'unknown',
];

function runnerFailure(error) {
 if (error.code === 'ETIMEDOUT') return 'phase=runner reason=timeout';
 if (error.signal) return 'phase=runner reason=interrupted';
 const match = /^Migration failed \[phase=([a-z-]+) reason=([a-z-]+)\]\./.exec(error.stderr?.toString());
 const phase = phases.find(label => label === match?.[1]);
 const reason = reasons.find(label => label === match?.[2]);
 if (!phase || !reason) return 'phase=runner reason=unknown';
 return `phase=${phase} reason=${reason}` + (phase === 'commit' ? '. Commit outcome unknown' : '');
}

let diagnostic = 'phase=preflight reason=revision';
try {
 const env=process.env;
 const {RELEASE_SHA:sha,RELEASE_TARGET:target}=env;
 assert.match(sha??'',/^[a-f0-9]{40}$/);
 assert.equal(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',stdio:'pipe'}).trim(),sha);
 diagnostic = 'phase=preflight reason=credentials';
 for(const name of ['DATABASE_URL','ADMIN_DATABASE_URL','BOOTSTRAP_DATABASE_URL']) assert.ok(!env[name]);
 diagnostic = 'phase=preflight reason=target-settings';
 assert.ok(['stage','production'].includes(target));
 const {url,certificate:ca}=validateHostedMigrationTarget(env,target,env.MIGRATION_DATABASE_CA);
 diagnostic = 'phase=preflight reason=certificate-file';
 const directory=mkdtempSync(join(tmpdir(),'lantern-migration-ca-'));
 try {
  const certificate=join(directory,'ca.pem');
  writeFileSync(certificate,ca.toString(),{mode:0o600});
  // Railway's CA authenticates this database; its certificate names the private host.
  url.searchParams.set('sslmode','verify-ca');
  url.searchParams.set('uselibpqcompat','true');
  url.searchParams.set('sslrootcert',certificate);
  try {
   execFileSync(process.execPath,['dist/server/migrate.js'],{
    env:{...env,MIGRATION_DATABASE_URL:url.href}, stdio:['ignore','pipe','pipe'], timeout:10*60*1000,
   });
  } catch (error) {
   diagnostic = runnerFailure(error);
   throw error;
  }
  diagnostic = 'phase=cleanup reason=certificate-file';
 } finally {
  rmSync(directory,{recursive:true,force:true});
 }
 console.log('Exact-revision database migrations completed.');
} catch {
 console.error(`Database migration failed. ${diagnostic}. Application deployment blocked. Verify the ledger before retry or recovery.`);
 process.exitCode=1;
}
