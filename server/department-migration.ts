import type { PoolClient } from 'pg';
import { identifier } from './database-privileges.js';

export async function migrateDepartmentLifecycle(client: PoolClient) {
  const schema = identifier((await client.query('SELECT current_schema() AS name')).rows[0].name);
  const definer = `SECURITY DEFINER SET search_path = pg_catalog, ${schema}, pg_temp`;
  const normalizedName = "lower(regexp_replace(name, '^[[:space:]]+|[[:space:]]+$', '', 'g'))";
  const collisions = await client.query(`SELECT 1 FROM departments WHERE deleted_at IS NULL
    GROUP BY ${normalizedName} HAVING count(*)>1 LIMIT 1`);
  if (collisions.rowCount) throw new Error('Resolve duplicate active department names before migration.');
  await client.query(`ALTER TABLE departments ADD COLUMN revision integer NOT NULL DEFAULT 1;
    CREATE UNIQUE INDEX department_active_name ON departments(${normalizedName}) WHERE deleted_at IS NULL;
    CREATE TABLE owner_audit (
      request_ref uuid PRIMARY KEY, occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      adapter text NOT NULL, client_id text, actor_id uuid, action text NOT NULL, target_id uuid, outcome text NOT NULL
    );
    CREATE INDEX owner_audit_expiry ON owner_audit(occurred_at);
    CREATE INDEX owner_audit_target ON owner_audit(target_id);
    CREATE TABLE owner_rate_limits(bucket text PRIMARY KEY, minute timestamptz NOT NULL, attempts bigint NOT NULL);
    CREATE FUNCTION expire_owner_receipts() RETURNS void LANGUAGE sql ${definer} AS $$
      DELETE FROM owner_audit WHERE occurred_at < now()-interval '90 days'
    $$;
    REVOKE ALL ON FUNCTION expire_owner_receipts() FROM PUBLIC;
    CREATE TABLE department_creation_keys (
      actor_id uuid NOT NULL, key_hash text NOT NULL, name_hash text NOT NULL, department_id uuid NOT NULL,
      PRIMARY KEY (actor_id,key_hash)
    );
    CREATE FUNCTION create_owner_department(target uuid, label text) RETURNS void LANGUAGE sql ${definer} AS $$
      INSERT INTO departments(id,name) VALUES(target,label)
    $$;
    REVOKE ALL ON FUNCTION create_owner_department(uuid,text) FROM PUBLIC;
    INSERT INTO schema_migrations(version) VALUES(26)`);
  await installDepartmentChange(client);
}

export async function installDepartmentChange(client: PoolClient) {
  const schema = identifier((await client.query('SELECT current_schema() AS name')).rows[0].name);
  await client.query(`
    CREATE OR REPLACE FUNCTION change_owner_department(target uuid, expected integer, action text, label text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ${schema}, pg_temp AS $$
    DECLARE dept departments%ROWTYPE;
    BEGIN
      PERFORM pg_advisory_xact_lock(603106);
      SELECT * INTO dept FROM departments WHERE id=target FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0404'; END IF;
      IF dept.revision IS DISTINCT FROM expected THEN RAISE EXCEPTION USING ERRCODE='P0412'; END IF;
      CASE action
        WHEN 'rename' THEN UPDATE departments SET name=label, revision=revision+1 WHERE id=target;
        WHEN 'archive' THEN
          -- A claimed Slack send may already be crossing the network. Release
          -- the membership lock promptly so other departments can keep working.
          IF NOT pg_try_advisory_xact_lock(603107, hashtext(target::text)) THEN
            RAISE EXCEPTION 'Department delivery in progress. Retry archive.' USING ERRCODE='P0423';
          END IF;
          UPDATE departments SET deleted_at=now(), revision=revision+1 WHERE id=target AND deleted_at IS NULL;
        WHEN 'restore' THEN UPDATE departments SET deleted_at=NULL, revision=revision+1 WHERE id=target AND deleted_at IS NOT NULL;
        WHEN 'delete' THEN
          IF dept.deleted_at IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0409'; END IF;
          DELETE FROM slack_update_forms WHERE department_id=target;
          DELETE FROM slack_deliveries WHERE department_id=target;
          DELETE FROM slack_preferences WHERE department_id=target;
          DELETE FROM slack_bot_settings WHERE department_id=target;
          DELETE FROM weekly_goal_assessments WHERE department_id=target;
          DELETE FROM daily_update_points WHERE department_id=target;
          DELETE FROM daily_update_drafts WHERE department_id=target;
          DELETE FROM daily_updates WHERE department_id=target;
          DELETE FROM weekly_plans WHERE department_id=target;
          DELETE FROM team_api_tokens WHERE department_id=target;
          DELETE FROM position_focuses WHERE department_id=target;
          DELETE FROM department_direction WHERE department_id=target;
          DELETE FROM memberships WHERE department_id=target;
          DELETE FROM departments WHERE id=target;
      END CASE;
    END $$;
    REVOKE ALL ON FUNCTION change_owner_department(uuid,integer,text,text) FROM PUBLIC`);
}
