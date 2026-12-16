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
**JF Solutions Team**. No Google credential is installed in Python. Keep the
existing morning systemd timer. Calendar publishing needs the desktop app and
scheduled task to run; the payroll worker itself remains independent.

The task uses the pinned release's helper:

```sh
/usr/bin/python3 -B tools/availability/team_calendar.py prepare
# Pipe the complete, bounded Calendar collection as JSON on stdin:
/usr/bin/python3 -B tools/availability/team_calendar.py plan
# After applying the planned connected-tool operations, collect all pages again:
/usr/bin/python3 -B tools/availability/team_calendar.py verify
```

`prepare` returns calendar ID, source observation, date coverage, exact Auckland
query bounds and desired count. Check the production payroll source is fresh and
has that exact observation before planning. `plan`/`verify` read stdin containing
`complete`, `coverageStart`, `coverageEnd` and `events` from the connector, retaining
`id`, `etag`, `status`, `summary`, `description`, `start_date`, `end_date` and
`transparency`. Declare completeness only after every page succeeds. Use the
prepare bounds, without a text filter. Never infer missing calendar fields.

The planner reads payroll/member mappings and names from the existing private
`verified-mappings.json` and `production-setup.json`, joined by member ID. It
rejects missing mappings/schedules, duplicate managed identities, newer calendar
observations, incomplete pages and payroll older than 36 hours. It emits only
explicit create/update/delete operations; it makes no network calls. Apply them
using the connected work account and the fixed team calendar, quietly, without
Meet links or invitations to other people. Before an update/delete, reread the
event and compare the expected marker/version/fields; stop on conflict. Apply
creates/updates before cancellations and stop after any tool failure. The connector
cannot make that comparison atomic with a write.

Events show names/dates and known partial durations, with free transparency.
Do not invent clock times or publish leave categories/reasons. Stable description
markers let retries find a create whose response was lost. Only marked events
fully inside complete payroll coverage can be cancelled; manual entries and
uncovered history are preserved. Separate manually entered absences can coexist
with payroll entries; the task does not adopt those entries by name.

Preserve `description` when collecting Calendar into Lantern. The normalizer
excludes payroll-published projections so a partial-day display cannot feed back
as a full-day calendar absence. After mutations, `verify` must see no remaining
operations before it writes the private sanitized `last-payroll-calendar-run.json`
receipt. A successful tool response alone is insufficient. Keep raw collections
in memory or private temporary files and remove them after the run.

Install `team_calendar.py` with the normalizer/publisher/collector/worker in a new
immutable release. Update the payroll service's pinned path and the existing
Codex task together. Verify a full collection/export and a connected-calendar
round trip before calling activation complete. Rollback can restore the earlier
worker/task paths; preserve calendar markers and the private export for recovery.

## Credential setup

Use the system Python with PyGObject and Secret Service bindings. The current
Linux host already provides these. The desktop keyring must be available and
unlocked to run unattended; a locked keyring is a failed run, not empty data.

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
/usr/bin/python3 tools/availability/publish.py configure
/usr/bin/python3 tools/availability/publish.py check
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

`normalize.py` reads JSON on stdin and writes a normalized snapshot on stdout.
It does not contact Google, Slack or iPayroll. A caller must first collect every
page in a declared coverage window and explicitly assert `complete: true`.
Paginated/incomplete input, unknown date semantics or ambiguous availability
messages fail without producing a snapshot. No absence duration is guessed.

Google Calendar input contains `source: "google-calendar"`, `observedAt`,
`coverageStart`, `coverageEnd`, `complete`, `subjects` and `events`. A subject has
an `externalPersonId` and explicitly verified `aliases`. Event fields follow the
connected Calendar tools: `id`, `summary`, `status`, `start_date`/`end_date` for
all-day events or offset-bearing `start`/`end` for timed events, and optional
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
/usr/bin/python3 -B tools/availability/ipayroll.py --start 2026-12-01 --end 2027-01-31 --inspect
# After verifying every source identity against the Lantern department:
/usr/bin/python3 -B tools/availability/ipayroll.py --start 2026-12-01 --end 2027-01-31 |
  /usr/bin/python3 tools/availability/publish.py publish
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
/usr/bin/python3 tools/availability/normalize.py |
  /usr/bin/python3 tools/availability/publish.py publish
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

`scheduled_payroll.py` is the versioned daily worker. Install it beside `ipayroll.py`,
`normalize.py` and `publish.py` in the immutable release and have the user service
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
