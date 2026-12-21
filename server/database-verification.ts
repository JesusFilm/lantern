import type { Pool } from 'pg';
import { assertDatabaseTarget, assertRuntimePrivileges, identifier, type DatabaseRoles } from './database-privileges.js';
import { assertSchemaReady } from './schema.js';
const applicationTables = ['auth_identity_candidates','department_direction','approved_emails','departments','login_attempts','memberships','position_focuses','schema_migrations','sessions','users'];

export async function verifyDatabase(db: Pool, config: DatabaseRoles & {expectedDatabase:string;schema:string}, scope: keyof DatabaseRoles, expectEmpty = false) {
  const client = await db.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await assertDatabaseTarget(client,{database:config.expectedDatabase,schema:config.schema,role:config[scope]});
    await assertSchemaReady(client);
    const owners = await client.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname=$1 AND c.relname=ANY($2::text[]) AND pg_get_userbyid(c.relowner)=$3`,[config.schema,applicationTables,config.migration]);
    if (owners.rowCount !== applicationTables.length) throw new Error('Application table ownership differs from the migration role.');
    if (scope === 'runtime') {
      await assertRuntimePrivileges(client);
      const required = await client.query(`SELECT
        has_table_privilege('users','INSERT')
        AND has_table_privilege('sessions','INSERT') AND has_table_privilege('sessions','DELETE')
        AND has_table_privilege('login_attempts','INSERT') AND has_table_privilege('login_attempts','DELETE')
        AND has_table_privilege('position_focuses','INSERT')
        AND has_table_privilege('department_direction','SELECT')
        AND has_table_privilege('department_direction','INSERT')
        AND NOT has_any_column_privilege('mcp_tool_usage','SELECT,UPDATE')
        AND NOT EXISTS (
          SELECT FROM pg_attribute WHERE attrelid='mcp_tool_usage'::regclass AND attnum>0 AND NOT attisdropped
          AND has_column_privilege(attrelid,attnum,'INSERT') <> (attname IN ('account_id','tool_name','outcome','duration_ms'))
        )
        AND has_table_privilege('owner_audit','INSERT')
        AND NOT has_any_column_privilege('owner_audit','SELECT,UPDATE')
        AND has_table_privilege('owner_rate_limits','SELECT')
        AND has_table_privilege('owner_rate_limits','INSERT')
        AND has_table_privilege('owner_rate_limits','UPDATE')
        AND has_table_privilege('focus_read_grants','SELECT')
        AND has_table_privilege('guide_read_grants','SELECT')
        AND has_table_privilege('focus_write_grants','SELECT')
        AND has_table_privilege('lead_read_grants','SELECT')
        AND has_table_privilege('review_discussion_grants','SELECT')
        AND has_table_privilege('focus_review_notes','SELECT')
        AND has_table_privilege('focus_review_notes','INSERT')
        AND NOT EXISTS (
          SELECT FROM pg_attribute WHERE attrelid='focus_review_notes'::regclass AND attnum>0 AND NOT attisdropped
          AND has_column_privilege(attrelid,attnum,'UPDATE') <> (attname='deleted_at')
        )
        AND has_table_privilege('review_request_grants','SELECT')
        AND NOT EXISTS (
          SELECT FROM pg_attribute WHERE attrelid IN ('focus_read_grants'::regclass, 'guide_read_grants'::regclass, 'focus_write_grants'::regclass, 'review_request_grants'::regclass, 'lead_read_grants'::regclass, 'review_discussion_grants'::regclass) AND attnum>0 AND NOT attisdropped
          AND (has_column_privilege(attrelid,attnum,'INSERT') <> (attname IN ('account_id','granted_by'))
            OR has_column_privilege(attrelid,attnum,'UPDATE') <> (attname IN ('revoked_by','revoked_at')))
        )
        AND has_table_privilege('draft_removal_previews','SELECT')
        AND has_table_privilege('draft_removal_previews','INSERT')
        AND NOT EXISTS (
          SELECT FROM pg_attribute WHERE attrelid = 'draft_removal_previews'::regclass AND attnum>0 AND NOT attisdropped
          AND has_column_privilege(attrelid,attnum,'UPDATE') <> (attname IN ('version','preview_id','change_hash','expires_at'))
        )
        AND has_table_privilege('draft_creation_keys','SELECT')
        AND has_table_privilege('draft_creation_keys','INSERT')
        AND NOT has_any_column_privilege('draft_creation_keys','UPDATE')
        AND has_table_privilege('department_creation_keys','SELECT')
        AND has_table_privilege('department_creation_keys','INSERT')
        AND NOT has_any_column_privilege('department_creation_keys','UPDATE')
        AND NOT EXISTS (
          SELECT FROM unnest(ARRAY['mcp_tool_usage','owner_audit','owner_rate_limits','department_creation_keys','focus_read_grants','guide_read_grants','focus_write_grants','review_request_grants','lead_read_grants','review_discussion_grants','focus_review_notes','draft_creation_keys','draft_removal_previews']) AS t(name)
          WHERE has_table_privilege(name,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')
             OR has_any_column_privilege(name,'REFERENCES')
        )
        AND NOT has_function_privilege('expire_owner_receipts()','EXECUTE')
        AND has_function_privilege('create_owner_department(uuid,text)','EXECUTE')
        AND has_function_privilege('change_owner_department(uuid,integer,text,text)','EXECUTE')
        AND has_function_privilege('enroll_member(uuid,text)','EXECUTE')
        AND NOT EXISTS (
          SELECT 1 FROM (VALUES
            ('department_direction','mission'), ('department_direction','initiatives'), ('department_direction','version'),
            ('users','name'), ('users','email'),
            ('position_focuses','title'), ('position_focuses','period_start'),
            ('position_focuses','period_end'), ('position_focuses','sections'),
            ('position_focuses','version'), ('position_focuses','updated_at'),
            ('position_focuses','status'), ('position_focuses','confirmed_at'), ('position_focuses','confirmed_by')
          ) AS required(table_name,column_name)
          WHERE NOT has_column_privilege(table_name,column_name,'UPDATE')
        ) AS allowed`);
      if (!required.rows[0].allowed) throw new Error('A required runtime permission is missing or an unexpected permission is present.');
    }
    if (scope === 'admin') {
      const permissions = await client.query(`SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE has_schema_privilege(oid,'CREATE'))
        OR has_database_privilege(current_database(),'CREATE') OR has_database_privilege(current_database(),'TEMPORARY')
        OR has_any_column_privilege('schema_migrations','INSERT') OR has_any_column_privilege('schema_migrations','UPDATE')
        OR has_table_privilege('schema_migrations','DELETE') OR has_table_privilege('schema_migrations','TRUNCATE') AS elevated`);
      if (permissions.rows[0].elevated) throw new Error('Administrative credential has schema or ledger privileges.');
      const usage = await client.query(`SELECT has_table_privilege('mcp_tool_usage','SELECT')
        AND NOT has_any_column_privilege('mcp_tool_usage','INSERT,UPDATE,REFERENCES')
        AND NOT has_table_privilege('mcp_tool_usage','DELETE,TRUNCATE,TRIGGER,MAINTAIN') AS allowed`);
      if (!usage.rows[0].allowed) throw new Error('Administrative MCP usage permissions must be read-only.');
      for (const table of applicationTables.filter(name => name !== 'schema_migrations')) {
        for (const privilege of ['INSERT','UPDATE','DELETE']) {
          const result = await client.query('SELECT has_table_privilege($1,$2) AS allowed',[table,privilege]);
          if (!result.rows[0].allowed) throw new Error('Administrative data permission is missing.');
        }
      }
    }
    if (expectEmpty) for (const table of applicationTables.filter(name => name !== 'schema_migrations')) {
      const result = await client.query(`SELECT EXISTS(SELECT 1 FROM ${identifier(config.schema)}.${identifier(table)}) AS present`);
      if (result.rows[0].present) throw new Error('Expected an empty application database.');
    }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
