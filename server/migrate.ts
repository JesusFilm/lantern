import { assertOperatorEndpoint } from './operator-target.js';
import { createMigrationDatabase } from './database.js';
import { migrate, type MigrationPhase } from './schema.js';
import { assertDatabaseTarget, databaseRoleConfig } from './database-privileges.js';

type Phase = 'configuration' | 'target' | MigrationPhase;
let phase: Phase = 'configuration';
try {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error('Missing migration configuration.');
  assertOperatorEndpoint(url, process.env.LANTERN_DB_EXPECTED_ENDPOINT);
  const config = databaseRoleConfig();
  const database = createMigrationDatabase(url);
  try {
    phase = 'target';
    await assertDatabaseTarget(database, { database: config.expectedDatabase, schema: config.schema, role: config.migration });
    await migrate(database, { runtime: config.runtime, migration: config.migration, admin: config.admin }, next => { phase = next; });
  } finally { await database.end(); }
  console.log('Migrations and privilege grants complete.');
} catch (error) {
  reportFailure(phase, error);
  process.exitCode = 1;
}

function reportFailure(phase: Phase, error: unknown) {
  const reason = phase === 'configuration' ? 'invalid-settings' : failureReason(error);
  let hint = '';
  if (!process.env.MIGRATION_DATABASE_URL) hint = ' MIGRATION_DATABASE_URL is required.';
  if (phase === 'commit') hint = ' Commit outcome unknown.';
  console.error(`Migration failed [phase=${phase} reason=${reason}].${hint} Keep the application inactive and verify the ledger before recovery.`);
}

// Only fixed labels leave this process. pg has no code for a client read timeout.
function failureReason(error: unknown) {
  if (!(error instanceof Error)) return 'unknown';
  if (error.message === 'Query read timeout') return 'client-timeout';
  if (['Connection terminated due to connection timeout', 'timeout exceeded when trying to connect', 'timeout expired'].includes(error.message)) return 'connection-timeout';
  if (error.message === 'Connection terminated unexpectedly') return 'connection';
  const code = 'code' in error ? error.code : undefined;
  switch (code) {
    case '28P01': case '28000': return 'authentication';
    case '42501': return 'permission-denied';
    case '55P03': return 'lock-unavailable';
    case '57014': return error.message === 'canceling statement due to statement timeout' ? 'statement-timeout' : 'cancelled';
    case 'ETIMEDOUT': return 'connection-timeout';
    case 'CERT_HAS_EXPIRED': case 'SELF_SIGNED_CERT_IN_CHAIN': case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE': case 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY': return 'tls';
    case 'ECONNRESET': case 'ECONNREFUSED': case 'ENOTFOUND': case 'EPIPE': return 'connection';
    default: return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? 'database' : 'unknown';
  }
}
