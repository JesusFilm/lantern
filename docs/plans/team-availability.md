# Team availability and birthdays

Status: Implementation authorized; separate import credential agreed in
[ADR 0030](../adrs/0030-local-availability-import.md). Source inspection remains
open. No import or schedule is active.

Tracked in [#380](https://github.com/JesusFilm/lantern/issues/380). The local
application, source normalizers and secure publisher are implemented behind
`team-availability`; live source collection and scheduling still need the
prerequisites below.

## Requested behavior

Show a notice on a member's My team card while they are away, including the
approved leave date range. Also recognize availability notices in Slack #ds-nz,
such as working from home and an explicit offline interval. Keep the existing
weekly update and goals visible. Working from home does not imply being away.

Each member can also inspect their own imported availability and its source in
a My availability view. Supported provenance is iPayroll, Slack and Google
Calendar, shown as small icons linking to original records when available.
The personal view omits source-status boxes and checked timestamps. Google Calendar
uses the work-account JF Solutions Team calendar, including explicitly named
all-day Out entries and birthdays. Preserve all-day dates and convert Google's
exclusive end to an inclusive final date. Birthdays have their own notice and
retain only the occurrence date, without age or birth year. An ordinary busy
appointment is not automatically leave. This extends the owner's
request in the 14 December chat. Reading another member's private import view
is not granted to a career lead by this feature.

The example Slack message would produce “Working from home today” and
“Offline 10:30 am–1 pm”, without reproducing the personal explanation. Use the
message's date in Pacific/Auckland when resolving “today”; never reinterpret
an old message against the import date. Preserve a link to the original notice.

Approved leave and Slack notices remain distinct sources. Slack cannot approve,
cancel or overwrite iPayroll leave. Expose dates and availability, not payroll
amounts, leave reasons or medical details. Show the leave range rather than
guessing a return-to-work date from its final day; work patterns and public
holidays may affect the return date. Represent partial-day leave only when the
source supplies enough information.

## Proposed implementation

Keep collection on this machine, separate from Lantern's web process. Read the
team iPayroll account from Secret Service using application=lantern,
service=ipayroll, account=team and schema org.lantern.iPayroll. Credentials stay
on this machine. The personal account is not used by the team importer. Never
change requests or approvals in iPayroll.

Import normalized records through a narrow versioned Lantern HTTP operation.
Resolve the department from the credential, never from submitted ownership.
Validate each source identity against an explicit mapping to an active Lantern
member in that department; do not match by display name. Reject unknown or
ambiguous mappings without silently assigning records to somebody else.

The recommended credential is a separate revocable, expiring availability-import
token issued by the department's career lead. Store only its digest in Lantern;
keep the full token in the local keyring. Check approval, active membership,
career-lead role and the original department on every import. The existing
read-only Team API token keeps its current authority. This adds a new trust
boundary and requires an agreed ADR before implementation.

Store source identity, mapped member, effective dates/times, source record ID,
source link when available, observation time and import-run provenance in
department-scoped tables. Keep import history for corrections and cancellation.
Use stable source IDs and atomic, source-specific reconciliation to make retries
idempotent. A failed, partial or unvalidated scrape must not clear previous data.
Only a complete snapshot within its declared coverage may reconcile missing
records. Reject older snapshots that arrive after newer ones.

Read notices through a shared operation enforcing active department membership,
then display them on team cards behind a new `team-availability` flag. Compute
current notices in Pacific/Auckland independently of the weekly update's date.
Do not put today's notice on historical-week cards. Expire notices by their
effective interval; show stale source status when successful collection is
overdue so old imported data is not presented as freshly verified.

Prefer one daily payroll collection before work and hourly Slack checks during
work hours. Final timing depends on verified sign-in, collection coverage and
the local scheduler. Test one complete import before activating recurrence.

## Verification

Follow repository TDD at the HTTP and browser boundaries already specified in
AGENTS.md. Use isolated real PostgreSQL schemas. Check authorized import and
reload persistence, revoked/expired/read-only credential denial, cross-department
denial, explicit identity mapping, retries, failed and partial collections,
cancellations, out-of-order runs, date boundaries, partial-day intervals and
flag-on/flag-off behavior. Use synthetic source fixtures; no live payroll data
belongs in tests, screenshots, the repository or PR evidence.

Inspect desktop and phone card layouts, update the product requirements and
operation inventory, and regenerate the QA manual. Run typecheck, build and the
full local suite. Schema changes follow the manual release procedure.

## Open prerequisites

- Inspect a signed-in team iPayroll approved-leave view: record identifiers,
  statuses, date/time semantics, pagination, export availability and coverage.
- Verify staff-to-Lantern mappings and Slack-to-Lantern mappings.
- Confirm handling of ambiguous Slack messages and corrections against real
  examples before enabling automatic imports. Do not turn guesses into notices.
- Build the durable collector around the verified local login path: Secret
  Service credentials, the normal HTTPS login form and a generated authenticator
  code. Team sign-in and leave-calendar access were verified on 15 December;
  the interactive browser tool is not needed to transfer credentials.
- Select and test scheduling, overlap prevention and failure reporting after
  one end-to-end import works. No reminder suppression is part of this request.

### Current-source verification, 15 December

The team account's default request filter is Pending. The observed request
filter also offers Current, Approved and Closed; all rows are rendered into a
client-side table. Current and Approved were empty at inspection. Closed
contained 86 historical requests with stable employee/request links, first/last
dates and requested/processed hours or days. Read-only request details retain the
original dates. Verify how Closed relates to processed approval before using it
as approved evidence. Do not publish an empty payroll snapshot merely because
the Approved filter is empty: the leave calendar contains processed absences.
Partial quantities still need an accurate representation before the collection
can be complete. No live source data has been published.
