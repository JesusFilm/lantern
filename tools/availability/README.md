# Local availability imports

Work in progress, tracked in [#380](https://github.com/JesusFilm/lantern/issues/380).
No live collection schedule is active. The application is behind
`team-availability` and needs schema 31 and a manual release. See the
[contract](../../docs/api/availability.md), [rules](../../docs/rules/availability.md)
and [implementation plan](../../docs/plans/team-availability.md).

## Credential setup

Use the system Python with PyGObject and Secret Service bindings. The current
Linux host already provides these. The desktop keyring must be available and
unlocked to run unattended; a locked keyring is a failed run, not empty data.

There is no availability import settings screen. Agent setup must use the
internal authenticated API to connect verified source identities and create an
availability import token on behalf of an active career lead (see the contract).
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
aliases and Lantern membership before importing any real person. iPayroll
collection is not implemented: inspect the signed-in approved-leave view, its
identity fields, pagination, approval status and cancellation semantics first.
Team-account sign-in has now been verified using the stored Secret Service
credentials and a generated authenticator code through the site's normal HTTPS
form flow. The authenticated leave calendar is accessible. The local process
kept credentials and session cookies in memory; no credential was printed.
Full request ranges, partial-day semantics and complete collection still need
verification before an import can be treated as complete.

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
