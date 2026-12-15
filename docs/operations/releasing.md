# Releasing Lantern

Read before merging, releasing, changing schema/delivery switches or recovering a release. Follow [change review](review-gate.md) for inspection and merge authority. [Testing](../development/testing.md) explains what the checks do. [README setup](../../README.md#delivery) covers first provisioning and credentials.

The [product release notes guide](release-notes.md) describes the separate post-deployment preview, initial backfill and publication workflow.

## Normal automatic release

```text
PR: typecheck + PostgreSQL/browser tests + production/Docker build
main push: same checks → configuration → migrate → deploy staging → readiness
  → authenticated journeys + cleanup → exact run/attempt evidence
  → automatic admission → production configuration/migrate/deploy → readiness
```

Repository Actions variables `STAGE_DELIVERY_ENABLED`, `STAGE_ACCEPTANCE_ENABLED` and `AUTO_PRODUCTION_ENABLED` control the stages; `STAGE_APP_ORIGIN` identifies the accepted staging target. Read current values when operating.

Staging also waits for the QA manual freshness and release-content checks. The manual release workflow runs on every main push; an unverifiable edition or unavailable GitHub release state blocks staging until the manual issue is resolved. See [QA manual releases](../development/manual.md#releases).

Automatic promotion requires a successful trusted main push run and its exact SHA/run/attempt evidence, passing acceptance **and cleanup**, latest-main freshness, the accepted staging deployment still live, and matching advertised staging/production schema versions. Production verifies again under its lock and immediately before migrations. Configured environment reviewers still apply. A newer main revision supersedes a queued automatic candidate.

Implementation: [CI](../../.github/workflows/ci.yml), [production workflow](../../.github/workflows/promote.yml), [verifier](../../tools/release/verify-promotion.mjs). Use these for exact step order and current configuration.

New behavior can reach production hidden behind a feature flag. Making it visible is a separate step the owner takes in the webapp's Railway variables after the release; see [feature flags](../development/feature-flags.md).

### SMART goal target dates

The `smart-goal-target-date` flag enables dated goal writes. Dates live in the existing focus section JSONB. No schema migration or backfill is required. In environments where old and new instances may serve traffic together, keep the flag explicitly `off` until every instance can read and preserve dates on whole-document saves. Staging and local environments otherwise enable registered flags by default.

Before enabling explicit null choices, the owner verifies the effective production flag setting, including preview accounts. If structured dates are already live, stage a reader/preserver-compatible revision before enabling the new writers, or disable the flag through the deployment. Every serving instance must preserve null choices as well as real dates. Once a null choice exists, the rollback floor is a null-compatible revision.

Once a date has been saved, roll back only to a revision that preserves `goalTargetDates` during editing, review and confirmation. Once any deadline falls outside its focus period, all writers must also accept dates outside that period. This includes a goal left outside the period by shortening the focus, even if date editing is off.

Replace older instances before allowing out-of-period saves or period edits that would leave deadlines outside the focus. During a mixed-version rollout, route writes to compatible instances only. Older writers may reject subsequent edits. If incompatible records already exist, fix forward or deploy a compatible build. Turning off the flag hides date editing but leaves saved dates in place.

## Owner access administration (schema 27)

Use the manual schema-change release and the [staging agent journey and rollback restrictions](../api/owner-people.md#manual-staging-acceptance). Complete application replacement before suspending accounts. Keep suspension-aware enforcement in service for as long as any account is suspended.

## Member focus reads and Guide (schema 29)

1. Release [Forge Auth #3671](https://github.com/JesusFilm/forge/pull/3671) through main and verify the Auth deployment first. Confirm owner authorization and independent inspection of the final schema expectation in CI. Confirm the production owner has kept `member-focus-mcp` off. Both member reads and both grant tool sets use this flag.
2. Hold automatic promotion before merging Lantern for this OAuth change. Check for pending admissions as described below. Staging defaults to on. Migration 29 adds an empty `guide_read_grants` table and partial unique index with the same narrow runtime privileges as focus grants. There is no backfill. The schema 28 application keeps using its own table during replacement. Retain the new table if rolling back.
3. Verify staging readiness shows schema 29 and acceptance and cleanup pass. Complete real JFP One staging sign-in before manual promotion. The automated journey uses supplied sessions and cannot establish this. Track the owner’s separate [Guide consent and access walkthrough](../api/member-focus-reads.md#prepare-my-draft) with synthetic accounts and record any remaining manual steps.
4. Use the manual release below for that SHA. Verify production evidence and schema 29, keep the member flag off and restore the authorized automatic promotion setting. Jaco owns activation and subsequent testing.

## Draft authoring (schema 30)

1. Obtain explicit owner approval and independent inspection of the final head, including the CI schema expectation. After approval, release [Forge Auth #3698](https://github.com/JesusFilm/forge/pull/3698) first. Verify the Auth revision and seed. Hold automatic promotion before merge for this OAuth and schema change. Check pending admissions below.
2. Keep production `member-draft-mcp` off and preserve the existing read rollout. Migration 30 adds empty `focus_write_grants`, `draft_creation_keys` and `draft_removal_previews` tables. It grants no account access. The schema 29 app ignores them. Retain them on rollback.
3. Verify staging revision, schema 30, acceptance and cleanup. Complete real JFP One staging sign-in before manual promotion. Use synthetic accounts for [Prepare my draft](../api/member-focus-reads.md#prepare-my-draft) with both member flags enabled and `owner-api` for grant administration. Record the owner’s outstanding tests separately.
4. Follow the manual release procedure for that SHA and verify production evidence, schema 30 and unchanged read behavior. Restore automatic promotion only as authorized. Activation and hosted grant changes remain the owner’s decision.

## Review requests (schema 31)

1. Obtain explicit owner approval for both changes and independent inspection of the exact final heads, including the protected CI schema and readiness checks. Release [Forge Auth #3725](https://github.com/JesusFilm/forge/pull/3725) first. Verify the revision, health and scope seed. Older dynamic registrations retain their scope lists. Use [fresh registration and consent](../api/mcp-access.md#add-send-to-an-existing-login).
2. Hold automatic production promotion before merging Lantern for this OAuth and schema change. Check pending runs as described below. Keep `member-send-mcp` off in production. Preserve existing read and edit settings. The additive migration creates an empty `review_request_grants` table with one active grant per account. The schema 30 application ignores it.
3. Check staging revision, schema 31, acceptance and cleanup. Complete real JFP One staging sign-in and the synthetic [Send walkthrough](../api/member-focus-reads.md#send-for-review) with the intended lead. Automated sessions cannot verify consent. Confirm independent read-only behavior, retries, version selection and revocation before promotion.
4. Use the manual procedure below for that main SHA. Verify production evidence, schema 31 and existing tools. Restore automatic promotion only as authorized. The owner controls preview and grants. For withdrawal revoke the individual grant while enabled or disable `member-send-mcp` for everyone. Refresh discovery and check reads and Draft. Retain the new table, requests and notes on rollback. Disabling the tool cannot undo a send or prevent browser confirmation.

## Manual release and schema changes

1. Review compatibility with the application still serving: migrations run **before** app replacement. Check expected schema settings in both workflows when adding a migration. Destructive changes may need a compatibility release first and a production backup; for installations still before schema 6, use the [legacy domain-removal procedure](remove-hosted-domain.md). Staging cannot prove a production backfill is safe.
2. Select the full 40-character main SHA with successful type/test/build checks and staging configuration, migrations, deployment and readiness. Normally require acceptance/cleanup too; manual dispatch permits an intentional override of those two failures only. It also supports historical main SHAs with trusted readiness evidence.
3. With production release authorization, use GitHub **Actions → Deploy production → Run workflow**, branch `main`, and the selected SHA, or:

   ```sh
   gh workflow run promote.yml --repo JesusFilm/lantern --ref main -f sha=<full-main-sha>
   ```

4. Follow the new run through configuration, migrations, deployment and readiness. Wait for its completed success; a submitted deployment is not completion.
5. Download `production-evidence-<sha>` (reruns append `-attempt-<number>`) and check `sha`, `readiness: passed`, deployment ID and schema version against live `/health` headers `X-Lantern-Revision`, `X-Lantern-Deployment` and `X-Lantern-Schema`. The workflow controller's head SHA can differ from the selected app SHA. Report the selected SHA and run link.

Automatic admission blocks differing advertised schemas. A successful manual schema release brings production to the new version, allowing subsequent qualifying merges to promote automatically if the switch remains enabled. Health advertises the application's expected schema, not the full migration ledger; a failed manual migration needs operator recovery before automatic delivery resumes.

## Evidence and failure handling

| Where | Evidence to inspect |
| --- | --- |
| Staging readiness | `stage-readiness-<sha>-<run-id>-<attempt>` contains `release-evidence.json`, preserved before acceptance. |
| Staging acceptance | `stage-acceptance-<sha>-<run-id>-<attempt>` contains matching SHA/deployment/schema/run/attempt, twelve checkpoint names, the enabled/disabled coaching mode and `acceptance: passed`, `cleanup: passed`. |
| Failed staging run | Actions summary separates journey checkpoint/outcome and cleanup outcome, including unknown/not reached; no passing artifact is manufactured. |
| Production | `production-evidence-<sha>` binds readiness to the deployment. Reruns append `-attempt-<number>` to retain earlier evidence. Automatic evidence also records the source staging run, attempt and `releaseMode`. |

For staging failure, inspect the failed step and safe checkpoint, distinguish product/infrastructure/cleanup failure, and fix the cause before rerunning. Fixture cleanup must keep its ownership boundary; investigate unexpected relationships through authorized access rather than broadening deletion. No cookies, traces, raw errors or personnel data belong in diagnostics.

A production smoke failure happens **after deployment**; a migration may already have committed. Inspect before retrying, assess the serving app/schema, and choose compatible fix-forward or manual recovery. There is no automatic rollback or persistent failure stop. To stop further releases, set repository `AUTO_PRODUCTION_ENABLED=false` and separately cancel already admitted/queued production runs. Keep staging acceptance enabled for evidence. Engineers own recovery and their built-in GitHub Actions notification preferences.

For auth/OAuth/admission-policy changes, disable automatic promotion before the merge and cancel pending admissions. Complete real Jesus Film sign-in on staging before releasing that SHA. Restore automatic promotion with release authorization; rerun the current-main push CI run if a fresh automatic event is needed (CI has no manual-dispatch trigger). First activation or a changed gate needs the [activation procedure](activating-delivery.md).

The [What’s New page](../api/whats-new.md#browser-page) changes browser sign-in and requires this hold. On staging, start signed out at `/whats-new` and complete real JFP One sign-in as an active member. Confirm the fixed return to `/whats-new`, then follow an entry link while signed in and refresh. Sign out and check ordinary sign-in still returns to `/`. Record the staging revision and results before promotion. Seeded acceptance sessions skip this handoff.

Schema 9 adds coaching checkpoints and review records. Follow [coaching provider setup and rollout](coaching.md) before enabling inference. Schema 12 strengthens the database guard for the current-version review-request requirement ([RC-01](../rules/review-and-confirmation.md#rc-01-confirmation-needs-a-request-for-the-current-saved-version) and [RC-02](../rules/review-and-confirmation.md#rc-02-saving-after-a-request-needs-a-new-request)): every draft-to-confirmed transition requires a review request for the current saved version, including the career lead's own focus. It preserves existing confirmed focuses without creating historical requests. After migration, while a schema-11 application is still serving or after an application rollback, attempting confirmation without a review request returns a generic HTTP 503: the old HTTP handler does not translate the database guard error. The transaction rolls back; the focus remains a draft and its private working notes remain intact. The new application returns HTTP 409 with instructions to send the latest saved version for review. Outdated requests remain conflicts in both application versions. This temporary response difference does not require a compatibility release because the database prevents confirmation in either case. Apply this migration through a manual schema release. Keep the guard on rollback; disabling model calls does not remove saved review data or permit bypassing review.


## Owner API slice 1

[#255](https://github.com/JesusFilm/lantern/issues/255) can use normal automatic
delivery if PR CI proves isolation. With both MCP flags off and owner configuration absent, the app must start. On the canonical host the owner REST, MCP and discovery endpoints must return 404 before verification or JFP One contact. For owner-only rollback while member reads are active, use the [flag-specific probe results](../api/owner-onboarding.md#production-activation-on-a-mac). The production alias redirect still runs first. Check browser sign-in,
origin validation, internal routes and team API
credentials. If authentication on a live route changes, apply the usual
auth/OAuth/admission-policy release hold. The normal delivery gates still apply,
including the manual release procedure for any pending schema upgrade.

The real two-account Mac journey on staging requires the Lantern revision and
[Forge #3345](https://github.com/JesusFilm/forge/pull/3345), authorized staging
configuration, and the [owner onboarding checks](../api/owner-onboarding.md).
Before merging the production-capable revision, the environment owner checks
privately that `owner-api` is off or unset. The earlier revision
ignored this flag in production. Registration in Forge and activation in
Lantern are separate changes. Follow the [production activation procedure](../api/owner-onboarding.md#production-activation-on-a-mac).

The original production list approval is recorded in [#270](https://github.com/JesusFilm/lantern/issues/270). [#256](https://github.com/JesusFilm/lantern/issues/256) extends the same flag to the department lifecycle. Schema 26 checks normalized active names before creating its unique index. If that preflight reports duplicates, resolve the affected names with the owner and retry. Existing roles keep their previous direct table permissions while scoped functions enable owner mutations.

Use the manual schema release procedure. Complete the [staging journey and audit verification](../api/department-lifecycle.md#verify-on-staging-and-production) before promotion. Provision and verify the [monthly audit expiry job](../api/department-lifecycle.md#monthly-retention) in each environment. After a successful scheduled staging run, verify the production schedule and manual execution for owner sign-off. Check the first automatic production run separately. Jaco repeats the REST and MCP journeys and runs the read-only production audit check after purge. Disabling `owner-api` hides the whole owner surface, including list.

## Jesus Film Auth cutover

Hold automatic promotion for this authentication change. Deploy Forge's reviewed
Lantern first-party registration through its normal main pipeline first. Set
staging `AUTH_CLIENT_ID=jfp_lantern_staging` without deploying an older revision,
then release and complete a real approved-user sign-in at
`/auth/jesusfilm`. Verify denial for unapproved accounts and access isolation.

Complete existing-account migration and duplicate recovery using the
[identity cutover procedure](identity-cutover.md). Schema 11 adds an enrollment
guard without rewriting existing accounts or memberships; deploy it before using
the recovery tooling. Production needs a manual schema release. Privately verify
trusted JFP identity mappings, review and apply the account plans, and perform
the coordinated session cutover. Finish the real approved-user journey in #142
before production release. Readiness and fixture sessions cannot prove it.

Remove retired Google client settings with the environment owner after the
cutover. Do not roll back the provider or remove schema 11's protection without
an explicit compatible recovery plan. See [ADR 0019](../adrs/0019-sign-in-collision-recovery.md).

## Weekly reporting and team API

Schemas 13–17 add weekly plans, daily updates, an optional GitHub username,
goal statuses, status-only updates and hashed read-only team API credentials.
These migrations are additive for the schema-12 application still serving.
Runtime may append weekly history and revoke its own tokens through the scoped
HTTP API; it cannot rewrite saved history or token scope. Apply through the
manual schema-release process, retain these migrations on rollback, and verify
health advertises schema 17.

My week and My team are available to all active members without feature flags.
Keep `team-api` hidden until the owner releases it. The separate TV controller
holds its department-scoped token privately and proxies updates and images;
production does not permit local
identity access. See [Team API](../development/team-api.md).

### Schema 18 and weekly privacy

Schema 18 adds per-user review-request read markers. The migration is additive and
compatible with the schema-17 application still serving. Apply it through the
manual schema-release process and verify health advertises schema 18. Keep the
new table on rollback; read markers can be retained without affecting older code.

Deploy compatible team, TV and focus-backlink readers before enabling
`weekly-goal-privacy` for any account. Once private goals exist, do not roll back
to an application that lacks visibility filtering: older readers expose all
weekly goals. Turn the choices off to stop new privacy changes while keeping
saved visibility enforced, or fix forward. `weekly-focus-links` and
`review-activity` also remain hidden in production until explicitly released.

### Schemas 19–20 and the department changelog

Schema 19 adds the department product catalogue and published changelog entries.
Schema 20 adds a revision (existing entries start at 1) and nullable publication
keys and request hashes. The unique key is scoped to the department and author.
Applications built for schemas 18 and 19 can keep serving during migration.
Use the manual schema-release procedure, verify schema 20 in health, and retain
the tables and columns on rollback. Retry and stale-edit protection require the
schema-20 app. The `changelog` flag controls visibility. Publication requires an
installation of the [changelog GitHub App](../adrs/0022-changelog-github-app.md).
For staging and production, install separate GitHub Apps on **All repositories**
in JesusFilm with read-only Pull requests, Issues and Metadata. Disable webhooks.
Approve Issues access for each installation to include linked issue context in
changelog drafts. Installations awaiting approval can still use PR descriptions.

1. On each environment's Railway web service, set `CHANGELOG_GITHUB_APP_ID` and
   `CHANGELOG_GITHUB_INSTALLATION_ID` for that environment's App.
2. Generate a separate private key for each App. On its web service, set
   `CHANGELOG_GITHUB_PRIVATE_KEY` to the multiline PEM and choose **Seal** in the
   variable's menu. Sealing keeps the key out of the release preflight's
   `railway variables --json` output and prevents Railway from copying the key
   into PR previews. Exclude all three App settings from previews.
   [Railway sealed variables](https://docs.railway.com/variables#sealed-variables)
3. Use the existing source-build pipeline. Railway's trusted builder can receive
   sealed values. Keep the key out of the Dockerfile, build commands, build
   context and image. The running server reads `CHANGELOG_GITHUB_PRIVATE_KEY`
   at startup.

Verify staging with two flagged members who have saved GitHub usernames and
known default-branch merges in the same week. Open both editors and check that
each member sees their own matches. Check the three-minute freshness window
against a new merge, then select a PR and publish to exercise fresh verification.
Without the connection, members can prepare entries and add products, and
publication waits for verification.

### Schema 21 and daily publishing

Schema 21 adds append-only private daily-update drafts and immutable daily point
awards. It is additive and compatible with the schema-20 application still
serving: existing published updates stay in `daily_updates`, and older readers
cannot see drafts. Apply through the manual schema-release process and verify
health advertises schema 21. Retain both tables and earned history on rollback.


Keep `weekly-publishing` hidden in production until the owner previews and
releases it. With the flag off, legacy daily autosave publishing remains
available and drafts remain private. Re-enabling the flag rejects a draft older
than the latest publication. Verify private draft reloads, explicit Post/Update,
5 / 3 / 2 / 1 awards, stable places after edits, and the bearer
`/api/v1/team-points` podium and daily/weekly counts. Daily boundaries use
Pacific/Auckland. No awards are backfilled for earlier published history.

### Schema 22 and changelog goal links

Schema 22 adds goal references to changelog entries. Existing entries and inserts
from the previous application default to an empty list. Keep the column on
rollback. Use the manual schema release and verify that staging advertises 22.
Production takes its expected schema from the selected staging evidence.

### Schema 23 and production Slack control

Schema 23 adds personal Slack preferences, department bot settings, verified
account mappings and delivery receipts. The migration is additive and compatible
with the schema-22 application still serving. Apply through the manual schema
release. Retain settings and receipts on
rollback. An ambiguous `sending` or `uncertain` digest requires reconciliation
with Slack before scheduling can resume; do not delete its receipt to retry.

Keep `slack-updates` hidden until production transports and signed input are
configured and staging journeys pass. The existing independent pilot remains
responsible for live delivery until the replacement is verified. Stop the pilot timer and wait until its service is inactive. Export and reconcile the final sent receipts only after the pilot has stopped. Use `npm run access:ops -- import-slack-pilot PRIVATE_JSON` to import verified account mappings (including the owner-confirmed alias), personal schedules and final sent receipts with their digest cutoff, then enable application delivery. Verify the engineer DM before selecting team delivery.
Never run both schedulers for the same department during cutover.

### Schema 24 and changelog drafting

Schema 24 adds an optional change type to changelog entries. Existing entries
retain their links and goals. Use the manual schema release and verify that
staging readiness advertises 24. Production uses the selected staging evidence.
The schema-23 app can continue serving during migration. Retain the column on rollback.

### Reconcile an ambiguous Slack delivery

Pause the affected department before inspecting a `sending` or `uncertain` row.
Use the scoped operator connection to read its department, job key, creation time,
channel/message receipt and saved `digest_cutoff`; keep this inventory private.
In Slack, inspect the intended bot DM or digest channel around that time and
verify the Lantern app attribution and message content. A missing local receipt
or a timeout does not prove that Slack rejected the post. Do not broaden the
bot's scopes to read channel history for this check.

If the exact message is confirmed, record its actual channel and Slack message
timestamp and mark that same row `sent` in one transaction, guarded by its
department, job key and previous status. Preserve its original `digest_cutoff`;
the later reconciliation time is not the source-window boundary.

Only when Slack confirms non-delivery may the operator move that same row to
`retry` and set `retry_after` to the approved retry time. Preserve the row and its
cutoff; never delete it to retry. HTTP 429 is a confirmed rejection and the
transport records a durable retry delay automatically. Unknown outcomes stay
paused until resolved. Recheck the final row and destination before restoring
engineer/team delivery. Keep tokens, personnel content and private identifiers
out of GitHub evidence.

### Schema 25 and private weekly guidance

Schema 25 adds append-only per-goal assessments linked to their weekly-plan
version. It is additive and compatible with the schema-24 application still
serving; no previous Slack delivery or personnel content is backfilled. Retain
the table on rollback. Apply through the manual schema-release process; staging
and production readiness advertise schema 25. The `weekly-goal-guidance` flag
controls UI/API access alongside `slack-updates` and the existing pilot allowlist.
New bot assessments persist questions even while the UI flag is off. Do not
reset delivery receipts to populate the UI or resend earlier messages.
