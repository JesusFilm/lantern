// Daily maintenance-job entry point. The dedicated login can execute the fixed
// expiry function and has no direct access to audit rows or application data.
import { createDatabase } from './database.js';

async function expire() {
  const url = process.env.OWNER_AUDIT_MAINTENANCE_URL;
  if (!url) throw new Error();
  const db = createDatabase(url);
  try {
    const {
      rows: [role],
    } = await db.query(`SELECT current_user=session_user
      AND NOT(r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolbypassrls OR r.rolreplication)
      AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid)
      AND NOT has_schema_privilege(current_schema(),'CREATE')
      AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace=current_schema()::regnamespace
        AND relkind IN ('r','v','p') AND (has_any_column_privilege(oid,'SELECT,INSERT,UPDATE')
        OR has_table_privilege(oid,'DELETE,TRUNCATE,TRIGGER')))
      AND NOT EXISTS(SELECT FROM pg_proc WHERE pronamespace=current_schema()::regnamespace
        AND oid<>'expire_owner_receipts()'::regprocedure AND has_function_privilege(oid,'EXECUTE'))
      AS restricted FROM pg_roles r WHERE rolname=current_user`);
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
