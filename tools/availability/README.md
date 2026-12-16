# Local availability imports

Work in progress, tracked in [#380](https://github.com/JesusFilm/lantern/issues/380).
The application is behind `team-availability` and needs schema 31. Collection
schedules and activation are environment-specific; verify the installed release
and successful read-back. This workday extension uses the existing JSON snapshot
storage and needs no schema change. See the
[contract](../../docs/api/availability.md), [rules](../../docs/rules/availability.md)
and [implementation plan](../../docs/plans/team-availability.md).

## Publish payroll leave through connected Calendar

The morning worker saves only its latest **verified** normalized snapshot to
`~/.cache/lantern-availability/verified-payroll.json` with mode 0600, after
Lantern publication and dated read-back. It collects once to seed a missing export,
even if today's server import is already current. Failed reads/publication or
verification preserve the previous export. Same-day retries reuse a matching
export rather than scraping again.

The existing hourly Codex task **Refresh Lantern availability** uses the owner's
connected work Google Calendar to publish everyone's approved leave to
**JF Solutions Team**. No Google credential is installed in the local caller. Keep the
existing morning systemd timer. Calendar publishing needs the desktop app and
scheduled task to run; the payroll worker itself remains independent.

The task's versioned [caller template](calendar-caller-automation.md) runs
`calendar_caller.ts`, which owns the helper session in the same process across
connector calls. It serializes bounded and all-date searches, pagination, source
checks, event rereads, per-action authorization and final verification. The caller
makes no network calls; the automation relays its requests through the existing
connected tools. See [installation and migration](#caller-installation-and-migration).

The low-level helper protocol used by the caller is also available for diagnosis:

```sh
node tools/availability/team_calendar.ts session
```

The first stdout JSON line returns calendar ID, source observation, date coverage,
exact Auckland query bounds, desired count, identity keys and a unique `sessionId`.
Keep this process alive across collection, planning, connected writes and read-back.
It holds the existing `run-payroll.lock`, preventing the cooperating morning worker
from collecting/publishing a replacement snapshot until the session ends. If the
lock is busy, stop and retry later. A caller idle for five minutes is terminated;
stop writing immediately if the session exits or becomes unavailable.

Check the production payroll source is fresh and has the returned observation
**after the session opens**. Send one JSON object per stdin line and await each
stdout response. Every `plan`, `authorize` and `verify` request must carry
`sessionId` and `checkedObservedAt` from that actual source check. The helper
requires exact observation agreement and unchanged snapshot/mappings, including
content changes retaining the same timestamp. It rechecks freshness on each request.
Send `{"command":"plan","sessionId":"...","checkedObservedAt":"...","collection":{...}}`.
The `collection` contains
`complete`, `coverageStart`, `coverageEnd` and `events` from the connector, retaining
`id`, `etag`, `status`, `summary`, `description`, `start_date`, `end_date` and
`transparency`; retain `recurrence`, `recurring_event_id`, `locked`,
`end_time_unspecified` and timed `start`/`end` bounds if present. Declare completeness
only after every page succeeds and every result has been fetched by ID. Search
previews can hide descriptions containing managed markers; use fetched details
for both bounded and all-date results. A failed fetch, mismatched ID or omitted
description fails the collection (explicit null/empty descriptions are allowed
for manual events). Use the returned bounds without a text filter.
Never infer missing calendar fields. Standalone `prepare` is read-only inspection;
standalone `plan`/`verify` fail closed and cannot replace the held session.

Preparation also returns `identityKeys`. For each desired key absent from the
bounded collection, search the same calendar for `Lantern payroll key: <key>`
without date bounds and collect every page. Supply
`identityLookups: {"<key>": {"complete": true, "events": [...]}}` alongside the
bounded events, preserving the same connector fields. Only exact description
markers match. A completed empty lookup permits creation; missing, failed or
paginated lookups withhold the plan. Repeat these lookups for identities still
missing during read-back. These lookups resolve updates outside the window;
they do not expand cancellation coverage.

The planner reads payroll/member mappings and names from the existing private
`verified-mappings.json` and `production-setup.json`, joined by member ID. It
rejects missing mappings/schedules, duplicate managed identities, newer calendar
observations, incomplete pages and payroll older than 36 hours. It emits only
explicit create/update/delete operations; it makes no network calls. Apply them
using the connected work account and the fixed team calendar, quietly, without
Meet links or invitations to other people. Before **each** write, send
`{"command":"authorize","sessionId":"...","checkedObservedAt":"...","action":{...},"event":{...}}`
with the exact next planned action. For update/delete, first reread the event and
include it as `event`; the helper revalidates eligibility and known bounds, then
compares the expected marker/version/fields, even if the ETag is absent.
For creates, omit `event`. Only a successful `authorized` response from the still
running session permits that one write. Perform it immediately, then authorize
the next action. The helper enforces planned order (creates/updates before
cancellations). Stop after any conflict, helper exit or tool failure; send
`{"command":"abort"}` to release the lock and restart with fresh collection.
Never apply saved actions after ending a session. The connector cannot make a
Calendar version comparison atomic with a remote write.

Events show names/dates and known partial durations, with free transparency.
Missing read-side transparency forces an explicit update requesting free, whose
write response must acknowledge `transparent`. Read-back verifies every observable
managed field and still rejects a returned busy setting. If reads omit free/busy,
the final result and private receipt report `unverifiedFields: ["transparency"]`;
they do not establish that setting independently of the write response. Such
events are quietly refreshed on subsequent runs instead of assuming they are free.
Do not invent clock times or publish leave categories/reasons. Stable description
markers let retries find a create whose response was lost. Only marked events
fully inside complete payroll coverage can be cancelled; manual entries and
uncovered history are preserved. Separate manually entered absences can coexist
with payroll entries; the task does not adopt those entries by name.

Fetch full details and preserve an explicit `description` (string or null) on
every confirmed Calendar event; missing descriptions fail normalization. The
normalizer and publisher share the exact managed-marker rule. A heading alone
is a manual lookalike and remains importable. The normalizer excludes payroll-published projections so a partial-day display cannot feed back
as a full-day calendar absence. After mutations, collect every page and required
identity lookup again and send a `verify` request with the same session authority
and fresh `collection`. A session permits one successful plan, then ordered single-use authorization.
Verification requires that plan and no remaining operations before it
writes the private sanitized `last-payroll-calendar-run.json` receipt and exits,
releasing the worker lock. Managed timed/missing/invalid bounds withhold planning
and success; only proven all-day bounds can establish cancellation coverage.
A successful tool response alone is insufficient. Keep raw collections
in memory or private temporary files and remove them after the run.

Install `team_calendar.ts` with the normalizer/publisher/collector/worker in a new
immutable release. Update the payroll service's pinned path and the existing
Codex task together. Verify a full collection/export and a connected-calendar
round trip before calling activation complete. The installed task must adopt this
session protocol and identity lookups together with the helper; old task commands
fail closed. The local review checkout does not update any installed task.

### Caller installation and migration

These are operator rollout instructions; preparing the files does not install
them or change an automation. Use a single compatible immutable release for
`calendar_caller.ts`, `team_calendar.ts`, `scheduled_payroll.ts`, `normalize.ts`,
`ipayroll.ts` and `publish.ts`, plus their sibling `runtime.ts`, `stdio.ts`
and `keyring.ts` modules. Copy all runtime `.ts` modules together, excluding
`*.test.ts`. Keep the private configuration/export and approved observation read
in the same operator environment. The tools are strict TypeScript ES modules. The supported Node version runs
them directly with native type stripping, without a loader or compilation step.
Include this directory’s `package.json` (`type: module`) in the release.
The Linux host must provide `flock` and `secret-tool`, with an unlocked Secret
Service keyring. Calendar publishing needs no new OAuth setup.

1. Run the synthetic Node suites below. Verify the target host provides the Node
   version supported by `package.json`, Linux `flock` and `secret-tool`. No packages
   are installed by these scripts. The PTY test uses the existing `script` utility.
   All fixtures use temporary directories and synthetic responses. Do not treat
   these checks as production verification.
2. When rollout is authorized, pause the existing automation and wait for its
   current connected phase and payroll worker to finish. Preserve its prior
   configuration privately for recovery. Install the compatible release by the
   existing immutable-release process; do not overwrite a running release.
3. Bind the four placeholders in [the template](calendar-caller-automation.md)
   privately. Verify the approved work connection, helper destination and actual
   existing payroll source-read handler. The reader must select the iPayroll
   source row from Lantern, returning real observedAt/stale values; it must not
   echo the export or manufacture a matching value. Keep credentials in the
   existing private mechanism, outside the template and command arguments.
4. Replace the existing automation's **whole old payroll-to-calendar phase** with
   the template's automation phase. Preserve its other source imports, outer run
   lock, schedule, model, notifications and completion policy. Keep Calendar
   collection descriptions and the retained marker-aware normalizer path intact.
   Set the service command to `node <IMMUTABLE_RELEASE_DIRECTORY>/scheduled_payroll.ts`
   and privately bind `LANTERN_TEAM_API_TOKEN_FILE` to the absolute path of the
   existing Team API token file. The source contains no host-specific token path.
   Use the normal rollout process; no new timer or worker is introduced. A clean installation
   must explicitly create/configure this phase from the versioned template;
   cloning the repository alone does not create a Codex automation.
5. Remove old standalone prepare/plan/verify commands. Inspect the saved task
   instructions for the caller invocation, serial relay mapping, source read,
   process liveness, complete result forwarding and error/exit handling. The
   caller, rather than the model prompt, owns pagination, exact-marker lookups,
   authorization order, cancellation coverage and required read-back. If the host
   lacks the template's required platform tools, leave publishing paused.
6. After separately authorized activation, verify the real connector response
   shapes, permissions and a complete connected round trip before calling rollout
   complete. That check is not performed by synthetic tests. Resume only after
   the configured task/helper combination is verified. A failure after a possible
   write requires fresh collection on a new run, not replay of stored requests.

Rollback must pause publishing, end the caller process and follow the reader
compatibility procedure below. Keep Calendar imports on the retained marker-aware
reader. Restoring an obsolete caller alongside the new helper fails closed; using
the old standalone publishing flow reintroduces the reviewed gaps. Keep publishing
paused until a compatible caller/helper pair is selected and verified.

### Rollback compatibility

Pause calendar publishing and end any held session before restoring earlier
worker paths. Keep the marker-aware `normalize.ts` from this release at its
immutable path for Calendar imports, even when rolling back the payroll collector
or task. Do not restore the task wholesale: its Calendar collection must continue
to preserve `description` and invoke that retained reader. Preserve calendar
markers and the private export; retaining markers alone does not protect an old
reader that ignores them.

Before resuming imports, run this release's synthetic compatibility probe against
the **exact reader path selected by the rollback task**:

```sh
node tools/availability/team_calendar.ts check-reader --reader /path/to/retained-release/normalize.ts
```

The probe uses synthetic stdin, performs no publication, and requires both
projection exclusion and preservation of independent manual absence evidence.
An incompatible reader must not resume Calendar imports. If compatibility cannot
be retained, keep that import paused; removing projections is a separate operator
recovery action. If the old reader already imported projections, run a complete
Calendar-source reconciliation through the retained reader over all affected
dates and verify the corrected Calendar evidence in Lantern. Never substitute an
empty snapshot for a failed collection. Restoring the reader alone does not
remove already imported evidence; other source history must remain intact.

## Credential setup

Use Linux Secret Service through `secret-tool`. The desktop keyring must be
available and unlocked; missing adapter software or a locked keyring fails the
run. Validate access during authorized activation. No credential is migrated to
a plaintext file, and credentials are never command arguments.

There is no availability import settings screen. An authorized database operator
can provision the import token for an approved active member and connect verified
source identities without browser sign-in (see the contract's
[operator mapping procedure](../../docs/api/availability.md#explicit-identities)).
That procedure verifies the active sponsor, original department and source/person
pairings under the membership transaction lock, rejects cross-department or
reassigned identities, and reads every mapping back before committing. Career leads can
also use the internal authenticated API for setup.
The import token itself cannot read or change mappings. Automated setup is not
yet implemented. Once issued, store the Lantern origin and token in the encrypted
keyring:

```sh
node tools/availability/publish.ts configure
node tools/availability/publish.ts check
```

Input is interactive and the token is hidden. Configuration is stored under
schema `org.lantern.AvailabilityImporter`, application `lantern`, service
`availability-import`. It is separate from the iPayroll team/personal secrets
under `org.lantern.iPayroll`. No payroll credential is sent to Lantern. The
publisher reads the import token in memory, rejects redirects, uses bounded
requests and never prints credentials or raw server responses. `check` confirms
local configuration availability only; it does not test source or server login.
`--config-fd 3` is an alternative private pipe for a parent process or integration
test; never pass a credential in a command argument.

## Normalize a complete source collection

`normalize.ts` reads JSON on stdin and writes a normalized snapshot on stdout.
It does not contact Google, Slack or iPayroll. A caller must first collect every
page in a declared coverage window and explicitly assert `complete: true`.
Paginated/incomplete input, unknown date semantics or ambiguous availability
messages fail without producing a snapshot. No absence duration is guessed.

Google Calendar input contains `source: "google-calendar"`, `observedAt`,
`coverageStart`, `coverageEnd`, `complete`, `subjects` and `events`. A subject has
an `externalPersonId` and explicitly verified `aliases`. Event fields follow the
connected Calendar tools: `id`, `summary`, `status`, `start_date`/`end_date` for
all-day events or offset-bearing `start`/`end` for timed events, required
authoritative `description` (string or null), and optional
`display_url`/`url`. Only confirmed named “Out”, “Out on …” and “Birthday - …”
events matching a configured alias are collected. Office days and closures do
not identify an individual's absence. Do not use the shared calendar organizer
as the absent person. All-day end dates are exclusive in Google and converted to
inclusive dates without timezone shifts. Timed events use Pacific/Auckland.
Only the occurrence date is retained for birthdays, never a birth year or age.

Slack input contains `source: "slack"`, `channelId: "C02KWLU5DRT"`, the same
coverage/completeness fields, `subjects` with verified Slack user IDs in
`externalPersonId`, and `messages` with `ts`, `user` and `text`. The conservative
normalizer supports explicit first-person WFH/working-from-home today/tomorrow,
offline clock ranges with am/pm, and explicit “next N hours”. Resolve dates from
the original message timestamp in New Zealand, not the run date. Bots and quoted
messages are excluded. Unclear messages withhold that source snapshot for review
rather than clearing old records or inventing an end time. This parser is not a
general natural-language availability classifier.

The approved Calendar source is the owner's work-account **JF Solutions Team**.
It includes ordinary/free all-day “Out” entries and recurring birthdays. Verify
aliases and Lantern membership before importing any real person.

## Collect iPayroll

The collector signs in through iPayroll's ordinary HTTPS forms and authenticator
challenge. It reads processed leave from the team calendar, explicitly approved
requests, and the personal account's processed history and every request page.
It does not change requests or approvals. Public holidays are excluded. The two
accounts must cover disjoint identities; an overlap withholds the snapshot.

```sh
node tools/availability/ipayroll.ts --start 2026-12-01 --end 2027-01-31 --inspect
# After verifying every source identity against the Lantern department:
node tools/availability/ipayroll.ts --start 2026-12-01 --end 2027-01-31 |
  node tools/availability/publish.ts publish
```

Use `set -o pipefail` for the publication pipeline. `--inspect` outputs source
identities and counts rather than an import payload. `--account team` and
`--account personal` support isolated source diagnosis; ordinary publication uses
both accounts so one cannot clear the other's data. Keep inspection output local.

The team calendar's hidden dates repeat its first month across month boundaries.
The collector verifies the echoed filter and complete visible month/day headings
before assigning dates. It resolves the calculation identity through an observed
source request or the employee-specific read-only leave-projection form, verifying
the selected employee path and form action, then reads iPayroll's working-hours calculation. A quantity below
that person's schedule becomes `partialDuration`; no clock times or standard day
length are invented. Unknown quantities, schedules, approval states, incomplete
pages or inconsistent date headings withhold the complete payroll snapshot.
Only sign-in, authenticator verification and the read-only calendar filter permit
POST. Other source writes and cross-origin redirects are rejected. Credentials
and cookies stay in memory. A local lock prevents overlapping payroll runs.

Approved request quantities support the source's single-total form (`2 hr(s)` or
`0.5 day(s)`) and processed/total form (`0 of 2 hr(s)`). Normalize source whitespace
before parsing; require explicit units and retain the existing schedule check.
Unknown formats still withhold the complete snapshot.

## Publish

Once the complete collection is reviewed, pipe it through normalization and
publication. With Bash, enable `pipefail` so collection failures stop the run:

```sh
set -o pipefail
# Feed a complete source collection as JSON on stdin:
node tools/availability/normalize.ts |
  node tools/availability/publish.ts publish
```

In practice, a collection process supplies the normalizer's stdin. Do not store
real source payloads in the repository or test fixtures. If temporary files are
needed, use private files, remove them after processing and never attach them to
GitHub evidence. An empty **complete** snapshot reconciles cancellations within
its coverage; a failed source read must never be converted into an empty snapshot.
Retries reuse the observation time and payload. A 409 requires reconciliation,
not a new timestamp invented to force an old snapshot through.

## Activation prerequisites

Verify source access, person mappings and one complete end-to-end import before
scheduling. Payroll collection should run daily before work; Slack and Calendar
need more frequent refreshes to keep same-day notices current. Only one instance
may collect/publish a given source at a time. Record source-specific failures and
leave other sources independent; do not claim an entire run succeeded when a
source failed. Never log passwords, authenticator keys, tokens or raw HR data.

Payroll collection verifies request lists before and after reading processed leave.
If requests change during collection, it withholds the snapshot and retains the
previous successful import.

## Workday sync and rollout

Ordinary iPayroll collection now also resolves each roster member's hours/days
for every date in the declared window, even without leave. Both team and personal
accounts supply `work-schedule` records. The source calculation's identity must be
verified; missing identities, unknown quantities, inconsistent zero days and source
failures withhold the snapshot. Nothing substitutes zero for a failed lookup.
Verify every roster identity against configured Lantern mappings before publication.
Contractors without a payroll setting keep their manually saved Account weekdays.

Deploy the compatible application before installing this collector release. Older
applications reject the new record kind. Preserve the local keyring and install a
new immutable collector release; update the scheduled worker's release path only
after staging verification. Ensure coverage includes the whole current Auckland
week, and size the worker timeout for one date calculation per person per day.
Verify both account scopes and the full window before calling it complete.

`scheduled_payroll.ts` is the versioned daily worker. Install it beside `ipayroll.ts`,
`normalize.ts` and `publish.ts` in the immutable release and have the user service
run that pinned path. It uses the existing private Team API token and verified
mapping files plus the collector/publisher keyrings. Allow a 2,400-second service
timeout: collection is bounded at 1,800 seconds, followed by publication and dated
read-back. Keep the existing daily 07:00 Pacific/Auckland timer.

The worker skips a same-day collection only when every configured payroll member
also has fresh, known workdays from that same observation. A fresh leave-only
import does not qualify. Before publication it checks mapped schedule coverage;
after publication it checks every schedule date by stable member ID, hours,
status and observation, independently of leave evidence. Its private run receipt
and journal expose only status, timestamps and counts. Source failures retain the
last successful import.

Read back `workdays` from the Team API for a known zero-hour day and a positive-hour
day, and verify a contractor's manual selection and an unconfigured member's
unknown state. Check each workday's source freshness independently of the notice
snapshot. Schedule records must not appear in `notices`. Any local read-back loop
that currently assumes every payroll record has leave evidence must branch on
`kind`: verify `work-schedule` against `workdays` by stable member ID/date/hours,
and leave against `notices[].evidence`. Do not publish synthetic records to live
production or modify source schedules to make a read-back pass.

Payroll ownership is retained across older leave-only refreshes. Verify source
removal before an operator removes a payroll mapping. A failed scrape never
means the payroll setting disappeared. Roll back the application and collector
together: an older application can misinterpret the new record kind as a notice.
Keep the updated reader while restoring a previous collector; leave history and
manual fallback selections intact.

## TypeScript verification

```sh
npm run availability:typecheck
node --test tools/availability/*.test.ts
node --test server/availability-collector.test.ts server/availability-ipayroll.test.ts server/availability-scheduled-payroll.test.ts server/availability-team-calendar.test.ts
```

Run the repository's real HTTP/PostgreSQL publisher regression separately with
`node --env-file=.env.example --import tsx --test server/availability.integration.test.ts`.
That suite needs the normal isolated test database and application dependencies.
All availability tools and their tests are TypeScript with strict checking; there is no secondary
language runtime or compatibility wrapper. The tests preserve marker identities,
projection exclusion, bounded cancellation, held authority and fail-closed behavior.
