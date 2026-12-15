import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import pg from "pg";
import { assertDatabaseTarget } from "../../server/database-privileges.js";
// Shared target validation is maintained as a JavaScript module.
// @ts-expect-error The release module has no TypeScript declaration.
import { validateHostedMigrationTarget } from "../release/settings.mjs";
import { QaWeekMismatch, qaStageOptions, resetQaDepartment } from "./qa-fixture.js";

const env = process.env;
try {
  assert.equal(env.GITHUB_REPOSITORY, "JesusFilm/lantern");
  assert.equal(env.GITHUB_REF, "refs/heads/main");
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(env.RELEASE_TARGET, "stage");
  assert.equal(env.RAILWAY_PROJECT, "9a445065-bde0-4184-bdb8-4161b033cc8f");
  assert.equal(env.RAILWAY_ENVIRONMENT, "8e19675b-08a2-4bfb-9762-fd6d8561fcfd");
  assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), env.GITHUB_SHA);
  const options = qaStageOptions(env);
  // The stage labels and connection settings can otherwise all agree while
  // pointing somewhere else. Pin the endpoint also excluded by production setup.
  assert.equal(env.LANTERN_DB_EXPECTED_ENDPOINT, "ballast.proxy.rlwy.net:56588");
  const { url } = validateHostedMigrationTarget(env, "stage", env.MIGRATION_DATABASE_CA);
  // Match the release tooling's configured Railway CA and verify-ca semantics.
  const db = new pg.Pool({ connectionString: url.href, ssl: { ca: env.MIGRATION_DATABASE_CA, rejectUnauthorized: true, checkServerIdentity: () => undefined }, options: "-c search_path=lantern" });
  try {
    await assertDatabaseTarget(db, { database: env.LANTERN_DB_NAME!, schema: "lantern", role: "lantern_stage_migration" });
    const result = await resetQaDepartment(db, options);
    if (options.action === "restore")
      console.log(`QA fixture restored. Registered: ${result.registered}; awaiting first sign-in: ${result.missing}.`);
    else console.log("Selected QA reset completed.");
  } finally { await db.end(); }
} catch (error) {
  if (error instanceof QaWeekMismatch) console.error(error.message);
  else console.error("QA provisioning failed safely. Check action, lead selection, staging target, private participant configuration, registration and fixture ownership.");
  process.exitCode = 1;
}
