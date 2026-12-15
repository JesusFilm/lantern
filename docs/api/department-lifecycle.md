# Owner department lifecycle

Use [owner onboarding](owner-onboarding.md) to connect a REST client and an MCP client to the same environment. Each call resolves a linked owner from a JFP One token scoped to `lantern:admin`. The environment owner controls the `owner-api` flag and allowlist. Schema 26 exposes these operations together.

| Action | REST | MCP tool and arguments |
| --- | --- | --- |
| List | GET `/api/v1/departments`, optional `?status=archived` | `departments.list` with optional `status` |
| Create | POST to the collection with `name` and `idempotencyKey` | `departments.create` with the same fields |
| Get | GET `/api/v1/departments/{id}` | `departments.get` with `id` |
| Rename | PATCH the item with `name` and `revision` | `departments.rename` with `id`, `name`, `revision` |
| Archive or restore | PATCH the item with `status` and `revision` | `departments.archive` or `departments.restore` with `id`, `revision` |
| Purge | DELETE the item with JSON body containing `revision` | `departments.delete` with `id`, `revision` |

Send JSON bodies with `Content-Type: application/json`. List returns the existing collection of IDs and names, active by default. Create returns HTTP 201 with `id`, `name`, `status` and integer `revision`. Get and edit return the same fields. A new department starts active at revision 1 without a lead. Names are trimmed and limited to 160 characters. Active names are unique ignoring case and surrounding spaces. Use a fresh UUID as the creation key. A retry with the same key and name returns the original creation response even if the department subsequently changed. Read the ID for its current state. Reusing a key with different input returns `idempotency_conflict`.

Read the department and pass its revision with each update or purge. A stale revision returns `stale_revision`. Archive suspends access, including team integration reads and scheduled Slack deliveries. If a Slack send is in flight, REST returns HTTP 409 and MCP returns a tool error with code `department_delivery_in_progress`. The audit receipt records the conflict with the request reference and department ID. Retry archive shortly with the same revision. If another owner changes the department meanwhile, read its current revision before retrying. Restore resumes access for still-eligible accounts and memberships. Resolve a `department_name_taken` conflict on restore by renaming the archived department. Purging an active department returns `department_active`, even when empty. These conflicts map to HTTP 409. Purging an archived department returns HTTP 204 or an MCP success with its ID. Later reads return `department_not_found`.

Purge removes departmental memberships, focuses and their reviews, plans, updates, team access tokens, departmental Slack state and direction from live storage. [What’s New](../rules/whats-new.md) replaces the Changelog for product updates and remains independent of departmental purges. People, shared account mappings and other departments remain. Audit receipts retain the target ID until the [monthly expiry job](#monthly-retention) removes them. Opaque creation-key records preserve retry semantics. Existing backups follow the backup operator’s retention schedule and may still contain earlier data. Confirm the environment’s backup expiry with the operator for an erasure request.

Both interfaces share PostgreSQL per-minute limits. Environment defaults are 60 attempts per owner and 240 overall. Set `LANTERN_OWNER_REQUESTS_PER_MINUTE` and `LANTERN_OWNER_GLOBAL_REQUESTS_PER_MINUTE` to positive integers to override. REST returns HTTP 429 with `Retry-After`. MCP tool errors carry `isError`, a stable code, message and retry delay where applicable.

## Verify on staging and production

Use a fresh empty synthetic department per adapter, on the selected staging revision first. Require functional results, cleanup, non-owner denial and the audit check to pass. Follow the [manual schema release](../operations/releasing.md#manual-release-and-schema-changes) before repeating both journeys on production. In production the authorized human owner uses the Mac client and trusted database access. Use returned IDs for cleanup on an interrupted run.

1. Generate a private evidence template. From a checkout with dependencies installed run `node tools/database/verify-owner-audit.mjs --template` and save the JSON to a private file. Each environment gets its own file. Record linked owner and linked non-owner Lantern account UUIDs and the signed OAuth client ID for each identity, or null when the token provides none. Obtain these values privately through trusted operator access.
2. Record a separate private time window for each adapter. Set `startedAt` immediately before sending its first create and `finishedAt` immediately after receiving its final denial. Use UTC timestamps with a trailing `Z` and up to six fractional digits. To use the receipt clock, read each boundary through the trusted database connection with `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`. Run the 22 calls serially in template order. Record each response’s `X-Lantern-Request-Ref` in its matching slot. MCP tool results also expose `_meta.requestRef`. Keep any extra diagnostic references separate. Use the linked owner account until the final denial check.
3. Create, replay the same create, list active, get, rename and get. Verify the returned ID and name. Attempt delete with the current revision while active, expect `department_active`, then get and verify unchanged state. Stop on an unexpected deletion.
4. Archive, get, list active, list archived. Restore, get, list active, list archived. Check the expected ID, status and list membership after each change. Archive again and purge. Get by ID must report missing. Verify absence from the active and archived lists.
5. Switch to the separate linked non-owner profile. For REST request the default list. For MCP the owner conducting verification must initiate connection setup (`initialize`) in the recorded call and capture that refusal’s request reference. Lantern denies access before MCP dispatch and records `authenticate`. The receipt proves that Lantern refused owner access at that point. The operator’s observed setup attempt establishes which method the client requested. Expect HTTP 403 with `owner_required` and use its `requestRef` as the final entry.
6. Set `OWNER_AUDIT_DATABASE_URL` privately to the environment’s trusted verification connection with its normal transport security and application schema search path. The verifier needs SELECT on departments and owner_audit. Run the command below after both departments are purged. Its read-only transaction requires each receipt to fall inside its adapter’s recorded window and the verifier’s 90-day evidence window, with strictly increasing receipt times in manifest order. Missing, repeated or mismatched evidence yields a nonzero exit. Jaco runs this command personally in production.

```sh
node tools/database/verify-owner-audit.mjs /path/to/private-manifest.json
```

Record the release revision, schema, environment, adapter and sanitized pass/fail results. Keep the manifest, account identifiers, credentials and raw receipts private. Populated history, former memberships, rollback and races are exercised in isolated PostgreSQL.

## Monthly retention

Provision a dedicated login for the monthly maintenance job through the trusted database operator. Grant CONNECT on the intended database, USAGE on the application schema and EXECUTE on `expire_owner_receipts()` only. Configure its search path for that schema. The login has no role memberships, table privileges, schema-creation permission or elevated attributes. Keep the connection in the scheduled job’s private `OWNER_AUDIT_MAINTENANCE_URL` setting.

Schedule the deployed image command `node dist/server/expire-owner-audit.js` in staging and production at 03:00 UTC on the second day of each month (`0 3 2 * *`). Run it once after provisioning. For both the manual run and the first scheduled run, confirm the terminal status and the application log line `Owner audit expiry completed.` for that execution. Record the execution ID, deployment ID, times and numeric exit code when available. A reported nonzero exit is a failure. If Railway omits the code, record it as unavailable. When the scheduler omits trigger metadata, corroborate the scheduled run using the expected UTC time, the scheduler’s last-run result and the completion log for the same deployment and replica.

Verify the first scheduled staging run before provisioning production expiry. In production, verify the job targets the intended database with the restricted login, confirm the effective schedule and next run time, and run the command manually. The owner can sign off production retention once those checks pass. Record the first automatic production execution separately when it occurs. Investigate if it fails or never appears.

The function removes receipts older than 90 days according to database time. A receipt that crosses the cutoff just after a run remains until the next successful run, so receipts may remain for about 121 days on the monthly schedule. A missed or failed run extends retention. Investigate and retry it. The web runtime has no permission to read, change or remove existing audit receipts.
