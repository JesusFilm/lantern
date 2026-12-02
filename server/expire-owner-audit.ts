// Scheduled maintenance-job entry point. The dedicated login can execute the fixed
// expiry function and has no direct access to audit rows or application data.
import { assertRuntimePrivileges } from './database-privileges.js';
import { createDatabase } from './database.js';

async function expire() {
  const url = process.env.OWNER_AUDIT_MAINTENANCE_URL;
  if (!url) throw new Error();
  const db = createDatabase(url);
  try {
    await assertRuntimePrivileges(db);
    const {
      rows: [role],
    } = await db.query(`SELECT NOT EXISTS(SELECT FROM pg_class WHERE relnamespace=current_schema()::regnamespace
        AND relkind IN ('r','v','m','f','p') AND (has_any_column_privilege(oid,'SELECT,INSERT,UPDATE,REFERENCES')
        OR has_table_privilege(oid,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')))
      AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace=current_schema()::regnamespace
        AND CASE WHEN relkind='S' THEN has_sequence_privilege(oid,'SELECT,UPDATE,USAGE') ELSE false END)
      AND NOT EXISTS(SELECT FROM pg_proc WHERE pronamespace=current_schema()::regnamespace
        AND oid<>'expire_owner_receipts()'::regprocedure AND has_function_privilege(oid,'EXECUTE'))
      AS restricted`);
    if (!role?.restricted) throw new Error();
    await db.query('SELECT expire_owner_receipts()');
  } finally {
    await db.end();
  }
}
try {
  await expire();
  console.log('Owner audit expiry completed.');
} catch {
  console.error('Owner audit expiry failed. Check the maintenance connection, role and schema.');
  process.exitCode = 1;
}
