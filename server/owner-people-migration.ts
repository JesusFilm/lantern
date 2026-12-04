import type { PoolClient } from 'pg';
import { identifier } from './database-privileges.js';

export async function migrateOwnerPeople(client: PoolClient) {
  const schema = identifier((await client.query('SELECT current_schema() AS name')).rows[0].name);
  const definer = `SECURITY DEFINER SET search_path = pg_catalog, ${schema}, pg_temp`;
  await client.query(`
    ALTER TABLE approved_emails ADD COLUMN approval_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
    ALTER TABLE owner_audit ADD COLUMN incoming_account_id uuid, ADD COLUMN outgoing_account_id uuid;
    ALTER TABLE users ADD COLUMN suspended_at timestamptz, ADD COLUMN access_revision integer NOT NULL DEFAULT 1;
    CREATE FUNCTION guard_suspended_membership() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
    BEGIN
      PERFORM pg_advisory_xact_lock(603106);
      IF NEW.deleted_at IS NULL AND EXISTS(SELECT FROM users WHERE id=NEW.user_id AND suspended_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Reinstate this account before enrollment.' USING ERRCODE='P0403';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER guard_suspended_membership BEFORE INSERT OR UPDATE OF role,department_id,deleted_at ON memberships
      FOR EACH ROW EXECUTE FUNCTION guard_suspended_membership();
    CREATE FUNCTION owner_approve_email(address text) RETURNS void LANGUAGE sql ${definer} AS $$
      INSERT INTO approved_emails(email) VALUES(address) ON CONFLICT DO NOTHING
    $$;
    REVOKE ALL ON FUNCTION owner_approve_email(text) FROM PUBLIC;
    CREATE FUNCTION owner_set_lead(team uuid, outgoing uuid, incoming uuid) RETURNS boolean LANGUAGE plpgsql ${definer} AS $$
    BEGIN
      PERFORM pg_advisory_xact_lock(603106);
      IF NOT EXISTS(SELECT 1 FROM departments WHERE id=team AND (deleted_at IS NULL OR incoming IS NULL))
        OR (SELECT user_id FROM memberships WHERE department_id=team AND role='career-lead' AND deleted_at IS NULL)
            IS DISTINCT FROM outgoing THEN RETURN false; END IF;
      IF incoming IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM users u JOIN approved_emails a ON a.email=lower(btrim(u.email))
        LEFT JOIN memberships m ON m.user_id=u.id WHERE u.id=incoming
        AND u.suspended_at IS NULL AND (m.user_id IS NULL OR (m.department_id=team AND m.deleted_at IS NULL))
        AND NOT EXISTS(SELECT 1 FROM users dupe WHERE dupe.id<>u.id AND lower(btrim(dupe.email))=a.email)
        AND NOT EXISTS(SELECT 1 FROM auth_identity_candidates c WHERE c.email=a.email AND c.subject<>u.google_sub
          AND c.verified_at>now()-interval '1 day')
      ) THEN RETURN false; END IF;
      UPDATE memberships SET role='member' WHERE user_id=outgoing;
      IF incoming IS NOT NULL THEN
        INSERT INTO memberships(user_id,department_id,role) VALUES(incoming,team,'career-lead')
        ON CONFLICT(user_id) DO UPDATE SET role='career-lead';
      END IF;
      UPDATE departments SET revision=revision+1 WHERE id=team;
      RETURN true;
    END $$;
    REVOKE ALL ON FUNCTION owner_set_lead(uuid,uuid,uuid) FROM PUBLIC;
    CREATE FUNCTION owner_set_suspension(target uuid, paused boolean) RETURNS void LANGUAGE plpgsql ${definer} AS $$
    BEGIN
      PERFORM pg_advisory_xact_lock(603106);
      IF paused AND EXISTS(SELECT 1 FROM memberships WHERE user_id=target AND role='career-lead' AND deleted_at IS NULL) THEN
        RAISE EXCEPTION 'Demote or replace the active career lead first.' USING ERRCODE='P0403';
      END IF;
      UPDATE users SET access_revision=access_revision+1,suspended_at=CASE WHEN paused THEN clock_timestamp() END
        WHERE id=target AND (suspended_at IS NOT NULL)<>paused;
      IF FOUND THEN
        IF paused THEN
          UPDATE team_api_tokens SET revoked_at=now() WHERE user_id=target AND revoked_at IS NULL;
        ELSE
          DELETE FROM sessions WHERE user_id=target;
        END IF;
      END IF;
    END $$;
    REVOKE ALL ON FUNCTION owner_set_suspension(uuid,boolean) FROM PUBLIC;
    INSERT INTO schema_migrations(version) VALUES(27)
  `);
}
