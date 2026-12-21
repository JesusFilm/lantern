import { migrateOwnerPeople } from './owner-people-migration.js';
import { installDepartmentChange, migrateDepartmentLifecycle } from './department-migration.js';
import type { Pool, PoolClient } from 'pg';
import { grantApplicationPrivileges, type DatabaseRoles } from './database-privileges.js';
import { migrateEnrollment, migrateEmailEnrollment } from './enrollment-migration.js';

export type MigrationPhase = 'connect' | 'begin' | 'lock' | 'schema' | 'grants' | 'commit';

export async function migrate(database: Pool, roles?: DatabaseRoles, onPhase?: (phase: MigrationPhase) => void) {
  onPhase?.('connect');
  const client = await database.connect();
  let committing = false;
  let discard = false;
  // pg both rejects the pending query and emits an error on the checked-out
  // client. Let the query rejection reach the runner instead of crashing Node.
  const disconnected = () => { discard = true; };
  client.on('error', disconnected);
  try {
    onPhase?.('begin');
    await client.query('BEGIN');
    onPhase?.('lock');
    // Transaction-scoped lock, shared by every migration runner in this schema.
    await client.query("SELECT pg_advisory_xact_lock(hashtext(current_database()), hashtext(current_schema()))");
    onPhase?.('schema');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const applied = await client.query('SELECT version FROM schema_migrations WHERE version = 1');
    if (!applied.rowCount) {
      await client.query(`
    CREATE TABLE IF NOT EXISTS allowed_domains (domain text PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS users (
      id uuid PRIMARY KEY, google_sub text UNIQUE NOT NULL, email text NOT NULL,
      name text NOT NULL, hosted_domain text NOT NULL
    );
    CREATE TABLE IF NOT EXISTS departments (
      id uuid PRIMARY KEY, name text NOT NULL, deleted_at timestamptz
    );
    CREATE TABLE IF NOT EXISTS memberships (
      user_id uuid PRIMARY KEY REFERENCES users(id), department_id uuid NOT NULL REFERENCES departments(id),
      role text NOT NULL CHECK (role IN ('member', 'career-lead')), deleted_at timestamptz
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_career_lead ON memberships(department_id)
      WHERE role = 'career-lead' AND deleted_at IS NULL;
    CREATE TABLE IF NOT EXISTS position_focuses (
      id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id),
      department_id uuid NOT NULL REFERENCES departments(id), title text NOT NULL,
      period_start date NOT NULL, period_end date NOT NULL CHECK(period_end >= period_start),
      sections jsonb NOT NULL DEFAULT '[]', version integer NOT NULL DEFAULT 1,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS focus_owner_department ON position_focuses(user_id,department_id);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), expires_at timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS login_attempts (
      state_hash text PRIMARY KEY, nonce text NOT NULL, verifier text NOT NULL, expires_at timestamptz NOT NULL
    );
      `);
      await client.query('INSERT INTO schema_migrations(version) VALUES (1)');
    }
    const approvals = await client.query('SELECT version FROM schema_migrations WHERE version = 2');
    if (!approvals.rowCount) {
      await client.query(`
        CREATE TABLE IF NOT EXISTS approved_emails (
          email text PRIMARY KEY CHECK (email = lower(btrim(email)) AND email <> '')
        );
        ALTER TABLE users ALTER COLUMN hosted_domain DROP NOT NULL;
      `);
      await client.query('INSERT INTO schema_migrations(version) VALUES (2)');
    }
    const enrollment = await client.query('SELECT version FROM schema_migrations WHERE version = 3');
    if (!enrollment.rowCount) {
      await migrateEnrollment(client);
      await client.query('INSERT INTO schema_migrations(version) VALUES (3)');
    }
    const confirmation = await client.query('SELECT version FROM schema_migrations WHERE version = 4');
    if (!confirmation.rowCount) {
      await client.query(`ALTER TABLE position_focuses
        ADD COLUMN status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','confirmed')),
        ADD COLUMN confirmed_at timestamptz,
        ADD COLUMN confirmed_by uuid REFERENCES users(id),
        ADD CONSTRAINT focus_confirmation_metadata CHECK (
          (status='draft' AND confirmed_at IS NULL AND confirmed_by IS NULL) OR
          (status='confirmed' AND confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL)
        )`);
      await client.query('INSERT INTO schema_migrations(version) VALUES (4)');
    }
    const emailOnly = await client.query('SELECT version FROM schema_migrations WHERE version = 5');
    if (!emailOnly.rowCount) {
      await migrateEmailEnrollment(client);
      await client.query('INSERT INTO schema_migrations(version) VALUES (5)');
    }
    const domainRemoval = await client.query('SELECT version FROM schema_migrations WHERE version = 6');
    if (!domainRemoval.rowCount) {
      // Deploy the schema-5 compatibility app before this destructive migration.
      // No CASCADE: an unexpected dependency must abort the whole transaction.
      await client.query(`DROP FUNCTION enroll_member(uuid,text,boolean);
        ALTER TABLE users DROP COLUMN hosted_domain;
        DROP TABLE allowed_domains`);
      await client.query('INSERT INTO schema_migrations(version) VALUES (6)');
    }
    const direction = await client.query('SELECT version FROM schema_migrations WHERE version = 7');
    if (!direction.rowCount) {
      await client.query(`CREATE TABLE department_direction (
        department_id uuid PRIMARY KEY REFERENCES departments(id),
        mission text NOT NULL DEFAULT '' CHECK (length(mission) <= 1000),
        initiatives jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(initiatives)='array'),
        version integer NOT NULL DEFAULT 1 CHECK (version > 0)
      )`);
      await client.query('INSERT INTO schema_migrations(version) VALUES (7)');
    }
    const missionImage = await client.query('SELECT version FROM schema_migrations WHERE version = 8');
    if (!missionImage.rowCount) {
      await client.query(`ALTER TABLE department_direction ADD COLUMN mission_image text DEFAULT '/mission-jesus-geometric.png'
        CHECK (mission_image IS NULL OR octet_length(mission_image) <= 699092)`);
      await client.query('INSERT INTO schema_migrations(version) VALUES (8)');
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=9')).rowCount) {
      await client.query(`
        CREATE TABLE coach_checkpoints (
          focus_id uuid PRIMARY KEY REFERENCES position_focuses(id) ON DELETE CASCADE,
          document jsonb NOT NULL CHECK (jsonb_typeof(document)='object')
        );
        CREATE TABLE focus_review_requests (
          id uuid PRIMARY KEY, focus_id uuid NOT NULL REFERENCES position_focuses(id) ON DELETE CASCADE,
          version integer NOT NULL CHECK(version>0), document jsonb NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(focus_id,version)
        );
        CREATE TABLE focus_review_notes (
          id uuid PRIMARY KEY, request_id uuid NOT NULL REFERENCES focus_review_requests(id) ON DELETE CASCADE,
          author_id uuid NOT NULL REFERENCES users(id), body text NOT NULL CHECK(length(body) BETWEEN 1 AND 4000),
          created_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
        );
        CREATE TABLE focus_note_reads (
          note_id uuid NOT NULL REFERENCES focus_review_notes(id) ON DELETE CASCADE,
          user_id uuid NOT NULL REFERENCES users(id), PRIMARY KEY(note_id,user_id)
        );
        CREATE INDEX review_notes_request ON focus_review_notes(request_id,created_at);
        CREATE FUNCTION guard_focus_review() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $guard$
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
        END $guard$;
        CREATE TRIGGER guard_focus_review BEFORE UPDATE ON position_focuses FOR EACH ROW EXECUTE FUNCTION guard_focus_review();
        INSERT INTO schema_migrations(version) VALUES(9);
      `);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=10')).rowCount) {
      await client.query(`CREATE TABLE focus_progress_notes (
        id uuid PRIMARY KEY, ordinal bigserial UNIQUE NOT NULL, focus_id uuid NOT NULL REFERENCES position_focuses(id) ON DELETE CASCADE,
        section_index integer NOT NULL CHECK (section_index >= 0), goal_index integer CHECK (goal_index >= 0),
        author_id uuid NOT NULL REFERENCES users(id), body text NOT NULL CHECK (length(body) BETWEEN 0 AND 4000),
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE focus_progress_statuses (
        focus_id uuid NOT NULL REFERENCES position_focuses(id) ON DELETE CASCADE,
        section_index integer NOT NULL CHECK (section_index >= 0), goal_index integer NOT NULL CHECK (goal_index >= -1),
        status text CHECK (status IN ('in-progress','achieved','needs-attention')),
        revision uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(focus_id,section_index,goal_index)
      );
      CREATE INDEX focus_progress_notes_focus ON focus_progress_notes(focus_id,section_index,goal_index,ordinal DESC);
      INSERT INTO schema_migrations(version) VALUES(10);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=11')).rowCount) {
      // Additive guard: existing memberships/history survive, including legacy duplicates.
      // The database function and administrative inserts share this protection.
      await client.query(`CREATE TABLE auth_identity_candidates (
          subject text PRIMARY KEY CHECK (subject LIKE 'jesusfilm:%'),
          email text NOT NULL CHECK (email=lower(btrim(email))), verified_at timestamptz NOT NULL
        );
        CREATE FUNCTION guard_membership_identity() RETURNS trigger
        LANGUAGE plpgsql SET search_path FROM CURRENT AS $guard$
        BEGIN
          PERFORM pg_advisory_xact_lock(603106);
          IF EXISTS (SELECT 1 FROM users target JOIN users other
            ON lower(btrim(other.email))=lower(btrim(target.email)) AND other.id<>target.id
            WHERE target.id=NEW.user_id) THEN
            RAISE EXCEPTION 'This account needs an identity repair before it can be added.' USING ERRCODE='P0409';
          END IF;
          RETURN NEW;
        END $guard$;
        CREATE TRIGGER guard_membership_identity BEFORE INSERT ON memberships
          FOR EACH ROW EXECUTE FUNCTION guard_membership_identity();
        INSERT INTO schema_migrations(version) VALUES(11);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=12')).rowCount) {
      // Protect draft transitions from older application instances during replacement.
      // Existing confirmed baselines are not revalidated or rewritten.
      await client.query(`CREATE OR REPLACE FUNCTION guard_focus_review() RETURNS trigger
        LANGUAGE plpgsql SET search_path FROM CURRENT AS $guard$
        DECLARE requested integer;
        BEGIN
          IF NEW.status='confirmed' AND OLD.status='draft' THEN
            SELECT version INTO requested FROM focus_review_requests WHERE focus_id=OLD.id ORDER BY version DESC LIMIT 1;
            IF requested IS DISTINCT FROM OLD.version THEN
              RAISE EXCEPTION 'Send the latest saved version for review before confirming.' USING ERRCODE='P0409';
            END IF;
            DELETE FROM coach_checkpoints WHERE focus_id=OLD.id;
          END IF;
          RETURN NEW;
        END $guard$;
        INSERT INTO schema_migrations(version) VALUES(12);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=13')).rowCount) {
      await client.query(`
        CREATE TABLE weekly_plans (
          user_id uuid NOT NULL REFERENCES users(id), department_id uuid NOT NULL REFERENCES departments(id),
          week_start date NOT NULL CHECK(extract(isodow FROM week_start)=1),
          version integer NOT NULL CHECK(version>0), goals jsonb NOT NULL CHECK(jsonb_typeof(goals)='array'),
          created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,department_id,week_start,version)
        );
        CREATE TABLE daily_updates (
          id uuid PRIMARY KEY, user_id uuid NOT NULL, department_id uuid NOT NULL, week_start date NOT NULL,
          plan_version integer NOT NULL, update_date date NOT NULL CHECK(update_date>=week_start AND update_date<week_start+7),
          body text NOT NULL CHECK(length(body) BETWEEN 1 AND 4000), created_at timestamptz NOT NULL DEFAULT now(),
          FOREIGN KEY(user_id,department_id,week_start,plan_version) REFERENCES weekly_plans(user_id,department_id,week_start,version)
        );
        CREATE INDEX daily_update_owner_week ON daily_updates(user_id,department_id,week_start);
        INSERT INTO schema_migrations(version) VALUES(13);
      `);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=14')).rowCount) {
      await client.query(`ALTER TABLE users ADD COLUMN github_username text
        CHECK (github_username IS NULL OR github_username ~ '^[a-zA-Z0-9]([a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$');
        INSERT INTO schema_migrations(version) VALUES(14);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=15')).rowCount) {
      await client.query(`ALTER TABLE daily_updates ADD COLUMN goal_statuses jsonb NOT NULL DEFAULT '[]'
        CHECK (jsonb_typeof(goal_statuses)='array');
        INSERT INTO schema_migrations(version) VALUES(15);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=16')).rowCount) {
      await client.query(`ALTER TABLE daily_updates DROP CONSTRAINT daily_updates_body_check;
        ALTER TABLE daily_updates ADD CONSTRAINT daily_updates_body_check CHECK(length(body) BETWEEN 0 AND 4000);
        INSERT INTO schema_migrations(version) VALUES(16);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=17')).rowCount) {
      await client.query(`CREATE TABLE team_api_tokens (
        id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id),
        department_id uuid NOT NULL REFERENCES departments(id),
        name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
        token_hash text UNIQUE NOT NULL CHECK(token_hash ~ '^[0-9a-f]{64}$'),
        created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
        revoked_at timestamptz
      );
      CREATE INDEX team_api_token_owner ON team_api_tokens(user_id,department_id);
      INSERT INTO schema_migrations(version) VALUES(17);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=18')).rowCount) {
      await client.query(`CREATE TABLE focus_request_reads (
        request_id uuid NOT NULL REFERENCES focus_review_requests(id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES users(id),
        PRIMARY KEY(request_id,user_id)
      );
      INSERT INTO schema_migrations(version) VALUES(18);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=19')).rowCount) {
      await client.query(`CREATE TABLE changelog_products (
        id uuid PRIMARY KEY, department_id uuid NOT NULL REFERENCES departments(id),
        name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 100),
        UNIQUE(department_id,id)
      );
      CREATE UNIQUE INDEX changelog_product_name ON changelog_products(department_id,lower(name));
      CREATE TABLE changelog_entries (
        id uuid PRIMARY KEY, department_id uuid NOT NULL REFERENCES departments(id),
        author_id uuid NOT NULL REFERENCES users(id), product_id uuid NOT NULL,
        week date NOT NULL CHECK(extract(isodow FROM week)=1), title text NOT NULL,
        changed text NOT NULL, benefit text NOT NULL, links jsonb NOT NULL CHECK(jsonb_typeof(links)='array' AND jsonb_array_length(links)>0),
        created_at timestamptz NOT NULL DEFAULT now(),
        FOREIGN KEY(department_id,product_id) REFERENCES changelog_products(department_id,id)
      );
      CREATE INDEX changelog_department_week ON changelog_entries(department_id,week);
      INSERT INTO schema_migrations(version) VALUES(19);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=20')).rowCount) {
      await client.query(`ALTER TABLE changelog_entries
        ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
        ADD COLUMN publication_key uuid,
        ADD COLUMN publication_hash text,
        ADD UNIQUE (department_id, author_id, publication_key);
        INSERT INTO schema_migrations(version) VALUES(20);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=21')).rowCount) {
      await client.query(`CREATE TABLE daily_update_drafts (
        id uuid PRIMARY KEY, user_id uuid NOT NULL, department_id uuid NOT NULL, week_start date NOT NULL,
        plan_version integer NOT NULL, update_date date NOT NULL CHECK(update_date>=week_start AND update_date<week_start+7),
        body text NOT NULL CHECK(length(body)<=4000), goal_statuses jsonb NOT NULL CHECK(jsonb_typeof(goal_statuses)='array'),
        created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        FOREIGN KEY(user_id,department_id,week_start,plan_version) REFERENCES weekly_plans(user_id,department_id,week_start,version)
      );
      CREATE INDEX daily_update_draft_owner ON daily_update_drafts(user_id,department_id,week_start,update_date,created_at DESC);
      CREATE TABLE daily_update_points (
        user_id uuid NOT NULL REFERENCES users(id), department_id uuid NOT NULL REFERENCES departments(id),
        update_date date NOT NULL, rank integer NOT NULL CHECK(rank>0),
        points integer NOT NULL CHECK(points=CASE rank WHEN 1 THEN 5 WHEN 2 THEN 3 WHEN 3 THEN 2 ELSE 1 END),
        posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        PRIMARY KEY(user_id,department_id,update_date), UNIQUE(department_id,update_date,rank)
      );
      INSERT INTO schema_migrations(version) VALUES(21);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=22')).rowCount) {
      await client.query(`ALTER TABLE changelog_entries
        ADD COLUMN goal_refs jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(goal_refs)='array');
        INSERT INTO schema_migrations(version) VALUES(22);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=23')).rowCount) {
      await client.query(`CREATE TABLE slack_preferences (
        user_id uuid NOT NULL REFERENCES users(id), department_id uuid NOT NULL REFERENCES departments(id),
        timezone text NOT NULL CHECK(length(timezone) BETWEEN 1 AND 100),
        workdays jsonb NOT NULL CHECK(jsonb_typeof(workdays)='array' AND jsonb_array_length(workdays)<=7),
        notifications_enabled boolean NOT NULL DEFAULT true,
        PRIMARY KEY(user_id,department_id)
      );
      CREATE TABLE slack_bot_settings (
        department_id uuid PRIMARY KEY REFERENCES departments(id), mode text NOT NULL CHECK(mode IN ('off','engineer','team')),
        channel_id text NOT NULL, engineer_id uuid NOT NULL REFERENCES users(id),
        updated_by uuid NOT NULL REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE slack_accounts (
        user_id uuid PRIMARY KEY REFERENCES users(id), workspace_id text NOT NULL, slack_user_id text NOT NULL,
        matched_email text NOT NULL, source text NOT NULL CHECK(source IN ('email','owner')),
        UNIQUE(workspace_id,slack_user_id)
      );
      CREATE TABLE slack_deliveries (
        job_key text PRIMARY KEY, department_id uuid NOT NULL REFERENCES departments(id),
        status text NOT NULL CHECK(status IN ('sending','sent','uncertain','retry')),
        channel_id text, message_ts text, digest_cutoff timestamptz, retry_after timestamptz, created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE slack_update_forms (
        id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), department_id uuid NOT NULL REFERENCES departments(id),
        workspace_id text NOT NULL, slack_user_id text NOT NULL, update_date date NOT NULL, week_start date NOT NULL,
        plan_version integer NOT NULL, base_draft_id uuid, base_publication_id uuid, explicit_publishing boolean NOT NULL,
        expires_at timestamptz NOT NULL, submission_hash text, update_id uuid REFERENCES daily_updates(id),
        CHECK((submission_hash IS NULL)=(update_id IS NULL))
      ); INSERT INTO schema_migrations(version) VALUES(23);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=24')).rowCount) {
      await client.query(`ALTER TABLE changelog_entries ADD COLUMN change_type text
        CHECK (change_type IN ('Feature','Improvement','Fix'));
        INSERT INTO schema_migrations(version) VALUES(24);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=25')).rowCount) {
      await client.query(`CREATE TABLE weekly_goal_assessments (
        user_id uuid NOT NULL, department_id uuid NOT NULL, week_start date NOT NULL,
        plan_version integer NOT NULL, goal_id text NOT NULL,
        fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
        questions jsonb NOT NULL CHECK(jsonb_typeof(questions)='array' AND jsonb_array_length(questions)<=2),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(user_id,department_id,week_start,goal_id,fingerprint),
        FOREIGN KEY(user_id,department_id,week_start,plan_version)
          REFERENCES weekly_plans(user_id,department_id,week_start,version)
      ); INSERT INTO schema_migrations(version) VALUES(25);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=26')).rowCount) {
      await migrateDepartmentLifecycle(client);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=27')).rowCount) await migrateOwnerPeople(client);
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=28')).rowCount) {
      await client.query(`
        CREATE TABLE focus_read_grants (
          grant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          account_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          granted_by uuid NOT NULL, granted_at timestamptz NOT NULL DEFAULT now(),
          revoked_by uuid, revoked_at timestamptz,
          CHECK ((revoked_by IS NULL) = (revoked_at IS NULL))
        );
        CREATE UNIQUE INDEX active_focus_read_grant ON focus_read_grants(account_id) WHERE revoked_at IS NULL;
        INSERT INTO schema_migrations(version) VALUES (28)
      `);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=29')).rowCount) {
      await client.query(`
        CREATE TABLE guide_read_grants (
          grant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          account_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          granted_by uuid NOT NULL, granted_at timestamptz NOT NULL DEFAULT now(),
          revoked_by uuid, revoked_at timestamptz,
          CHECK ((revoked_by IS NULL) = (revoked_at IS NULL))
        );
        CREATE UNIQUE INDEX active_guide_read_grant ON guide_read_grants(account_id) WHERE revoked_at IS NULL;
        INSERT INTO schema_migrations(version) VALUES (29)
      `);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=30')).rowCount) {
      await client.query(`
        CREATE TABLE focus_write_grants (
          grant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          account_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          granted_by uuid NOT NULL, granted_at timestamptz NOT NULL DEFAULT now(),
          revoked_by uuid, revoked_at timestamptz,
          CHECK ((revoked_by IS NULL) = (revoked_at IS NULL))
        );
        CREATE UNIQUE INDEX active_focus_write_grant ON focus_write_grants(account_id) WHERE revoked_at IS NULL;
        CREATE TABLE draft_creation_keys (
          account_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, request_id uuid NOT NULL,
          department_id uuid NOT NULL, focus_id uuid NOT NULL REFERENCES position_focuses(id) ON DELETE CASCADE,
          input_hash text NOT NULL, PRIMARY KEY(account_id, request_id)
        );
        CREATE TABLE draft_removal_previews (
          focus_id uuid PRIMARY KEY REFERENCES position_focuses(id) ON DELETE CASCADE,
          version integer NOT NULL, preview_id uuid, change_hash text NOT NULL, expires_at timestamptz NOT NULL
        );
        INSERT INTO schema_migrations(version) VALUES (30)
      `);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=31')).rowCount) {
      await client.query(`CREATE TABLE availability_tokens (
        id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), department_id uuid NOT NULL REFERENCES departments(id),
        name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80), token_hash text UNIQUE NOT NULL CHECK(token_hash ~ '^[0-9a-f]{64}$'),
        created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, revoked_at timestamptz
      );
      CREATE TABLE availability_mappings (
        department_id uuid NOT NULL REFERENCES departments(id), source text NOT NULL CHECK(source IN ('ipayroll','slack','google-calendar')),
        external_person_id text NOT NULL CHECK(length(external_person_id) BETWEEN 1 AND 200), user_id uuid NOT NULL REFERENCES users(id),
        PRIMARY KEY(department_id,source,external_person_id), UNIQUE(department_id,source,user_id)
      );
      CREATE TABLE availability_imports (
        id uuid PRIMARY KEY, department_id uuid NOT NULL REFERENCES departments(id), source text NOT NULL CHECK(source IN ('ipayroll','slack','google-calendar')),
        observed_at timestamptz NOT NULL, imported_at timestamptz NOT NULL DEFAULT now(), coverage_start date NOT NULL, coverage_end date NOT NULL CHECK(coverage_end>=coverage_start),
        records jsonb NOT NULL CHECK(jsonb_typeof(records)='array'), content_hash text NOT NULL, imported_by uuid NOT NULL REFERENCES users(id),
        UNIQUE(department_id,source,observed_at)
      );
      INSERT INTO schema_migrations(version) VALUES(31);`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=32')).rowCount) {
      await installDepartmentChange(client);
      await client.query(`DROP TABLE changelog_entries, changelog_products;
        INSERT INTO schema_migrations(version) VALUES (32)`);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=33')).rowCount) {
      await client.query(`
        CREATE TABLE review_request_grants (
          grant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          account_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          granted_by uuid NOT NULL, granted_at timestamptz NOT NULL DEFAULT now(),
          revoked_by uuid, revoked_at timestamptz,
          CHECK ((revoked_by IS NULL) = (revoked_at IS NULL))
        );
        CREATE UNIQUE INDEX active_review_request_grant ON review_request_grants(account_id) WHERE revoked_at IS NULL;
        INSERT INTO schema_migrations(version) VALUES (33)
      `);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=34')).rowCount) {
      await client.query(`
        CREATE TABLE lead_read_grants (
          grant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          account_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          granted_by uuid NOT NULL, granted_at timestamptz NOT NULL DEFAULT now(),
          revoked_by uuid, revoked_at timestamptz,
          CHECK ((revoked_by IS NULL) = (revoked_at IS NULL))
        );
        CREATE UNIQUE INDEX active_lead_read_grant ON lead_read_grants(account_id) WHERE revoked_at IS NULL;
        INSERT INTO schema_migrations(version) VALUES (34)
      `);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=35')).rowCount) {
      await client.query(`
        CREATE TABLE review_discussion_grants (
          grant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          account_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          granted_by uuid NOT NULL, granted_at timestamptz NOT NULL DEFAULT now(),
          revoked_by uuid, revoked_at timestamptz,
          CHECK ((revoked_by IS NULL) = (revoked_at IS NULL))
        );
        CREATE UNIQUE INDEX active_review_discussion_grant ON review_discussion_grants(account_id) WHERE revoked_at IS NULL;
        ALTER TABLE focus_review_notes ADD COLUMN idempotency_key uuid;
        CREATE UNIQUE INDEX review_note_retry_key ON focus_review_notes(author_id,idempotency_key)
          WHERE idempotency_key IS NOT NULL;
        INSERT INTO schema_migrations(version) VALUES (35)
      `);
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=36')).rowCount) {
      await client.query(`
        CREATE TABLE mcp_tool_usage (
          occurred_at timestamptz NOT NULL DEFAULT now(),
          account_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          tool_name text NOT NULL CHECK (tool_name IN (
            'focuses.list','focuses.get','guide.get','focuses.createDraft','focuses.updateDraft',
            'focuses.cancelRemoval','focuses.requestReview','lead.findMembers','lead.listFocuses',
            'lead.getFocus','discussion.get','discussion.postNote'
          )),
          outcome text NOT NULL CHECK (outcome IN ('success','failure')),
          duration_ms integer NOT NULL CHECK (duration_ms >= 0)
        );
        CREATE INDEX mcp_tool_usage_time ON mcp_tool_usage(occurred_at);
        CREATE INDEX mcp_tool_usage_account_time ON mcp_tool_usage(account_id, occurred_at);
        INSERT INTO schema_migrations(version) VALUES (36)
      `);
    }
    if (roles) {
      onPhase?.('grants');
      await grantApplicationPrivileges(client, roles);
    }
    onPhase?.('commit');
    committing = true;
    await client.query('COMMIT');
  } catch (error) {
    // A lost COMMIT acknowledgement leaves the outcome unknown. A later ROLLBACK
    // cannot resolve it and can mask the original failure.
    discard ||= committing;
    if (!discard) {
      try { await client.query('ROLLBACK'); }
      catch { discard = true; }
    }
    throw error;
  } finally {
    client.off('error', disconnected);
    client.release(discard);
  }
}

export async function assertSchemaReady(database: Pool | PoolClient) {
  const result = await database.query('SELECT version FROM schema_migrations WHERE version IN (1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36)');
  if (result.rowCount !== 36) throw new Error('Required migration is missing.');
  await database.query('SELECT account_id,granted_by,granted_at,revoked_by,revoked_at FROM focus_read_grants LIMIT 0');
  await database.query('SELECT account_id,granted_by,granted_at,revoked_by,revoked_at FROM guide_read_grants LIMIT 0');
  await database.query('SELECT account_id,granted_by,granted_at,revoked_by,revoked_at FROM focus_write_grants LIMIT 0');
  await database.query('SELECT account_id,granted_by,granted_at,revoked_by,revoked_at FROM review_request_grants LIMIT 0');
  await database.query('SELECT account_id,granted_by,granted_at,revoked_by,revoked_at FROM lead_read_grants LIMIT 0');
  await database.query(`SELECT account_id,granted_by,granted_at,revoked_by,revoked_at,
    'active_review_discussion_grant'::regclass FROM review_discussion_grants LIMIT 0`);
  await database.query("SELECT idempotency_key,'review_note_retry_key'::regclass FROM focus_review_notes LIMIT 0");
  await database.query('SELECT focus_id, version, preview_id, change_hash, expires_at FROM draft_removal_previews LIMIT 0');
  await database.query('SELECT account_id, request_id, department_id, focus_id, input_hash FROM draft_creation_keys LIMIT 0');
  await database.query(`SELECT 'mcp_tool_usage'::regclass, 'owner_audit'::regclass, 'owner_rate_limits'::regclass, 'department_creation_keys'::regclass,
    'change_owner_department(uuid,integer,text,text)'::regprocedure, 'create_owner_department(uuid,text)'::regprocedure,
    'owner_approve_email(text)'::regprocedure, 'owner_set_lead(uuid,uuid,uuid)'::regprocedure,
    'owner_set_suspension(uuid,boolean)'::regprocedure, 'expire_owner_receipts()'::regprocedure, revision FROM departments LIMIT 0`);
  await database.query('SELECT goal_id,fingerprint,questions FROM weekly_goal_assessments LIMIT 0');
  await database.query('SELECT id,update_id FROM slack_update_forms LIMIT 0');
  await database.query('SELECT timezone,workdays,notifications_enabled FROM slack_preferences LIMIT 0');
  await database.query('SELECT a.slack_user_id,b.mode,d.status,d.retry_after FROM slack_accounts a,slack_bot_settings b,slack_deliveries d LIMIT 0');
  const reviewGuard = await database.query(`SELECT 1 FROM pg_trigger WHERE tgrelid='position_focuses'::regclass
    AND tgname='guard_focus_review' AND tgenabled='O' AND tgfoid='guard_focus_review()'::regprocedure`);
  if (!reviewGuard.rowCount) throw new Error('Focus review guard is missing.');
  const identityGuard = await database.query(`SELECT 1 FROM pg_trigger WHERE tgrelid='memberships'::regclass
    AND tgname='guard_membership_identity' AND tgenabled='O' AND tgfoid='guard_membership_identity()'::regprocedure`);
  if (!identityGuard.rowCount) throw new Error('Membership identity guard is missing.');
  await database.query('SELECT subject,email,verified_at FROM auth_identity_candidates LIMIT 0');
  await database.query('SELECT token_hash,revoked_at,expires_at FROM team_api_tokens LIMIT 0');
  await database.query('SELECT token_hash,revoked_at,expires_at FROM availability_tokens LIMIT 0');
  await database.query('SELECT department_id,source,external_person_id,user_id FROM availability_mappings LIMIT 0');
  await database.query('SELECT department_id,source,observed_at,records FROM availability_imports LIMIT 0');
  await database.query('SELECT request_id,user_id FROM focus_request_reads LIMIT 0');
  await database.query('SELECT id FROM daily_update_drafts LIMIT 0');
  await database.query('SELECT rank,points,posted_at FROM daily_update_points LIMIT 0');
  await database.query('SELECT github_username FROM users LIMIT 0');
  await database.query('SELECT p.goals,u.body,u.goal_statuses FROM weekly_plans p,daily_updates u LIMIT 0');
  await database.query('SELECT department_id,mission,mission_image,initiatives,version FROM department_direction LIMIT 0');
  await database.query('SELECT c.document,r.version,n.body,x.user_id FROM coach_checkpoints c,focus_review_requests r,focus_review_notes n,focus_note_reads x LIMIT 0');
  await database.query('SELECT focus_id,section_index,goal_index,author_id,body,created_at,ordinal FROM focus_progress_notes LIMIT 0');
  await database.query('SELECT focus_id,section_index,goal_index,status,revision,updated_at FROM focus_progress_statuses LIMIT 0');
  const legacy = await database.query(`SELECT to_regclass('allowed_domains') IS NOT NULL
    OR to_regprocedure('enroll_member(uuid,text,boolean)') IS NOT NULL
    OR EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema=current_schema() AND table_name='users' AND column_name='hosted_domain') AS present`);
  if (legacy.rows[0].present) throw new Error('Legacy domain storage must be removed.');
  await database.query(`SELECT u.id, d.id, m.user_id, f.id, f.status, f.confirmed_at, f.confirmed_by, s.token_hash, l.state_hash, e.email,
    e.approval_id, u.suspended_at, u.access_revision FROM users u, departments d, memberships m, position_focuses f, sessions s, login_attempts l, approved_emails e LIMIT 0`);
}
