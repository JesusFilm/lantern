# Availability imports

Behind `team-availability`. Collection activation and schedules are environment-specific; verify the installed collector release and read-back before enabling collection. [ADR 0030](../adrs/0030-local-availability-import.md) records
the credential boundary; [rules](../rules/availability.md) record owner intent.

## Import credential

Import setup has no product settings screen. An approved active career lead
can issue a named token through the internal API during agent setup. Internal
routes require the ordinary session and same-origin protections. `GET/POST /api/availability-tokens` list
metadata or issue a token; `DELETE /api/availability-tokens/:id` revokes one owned
by the caller in their department. The full token is returned only at creation,
expires after 90 days, and is stored only as a SHA-256 digest in Lantern. Losing
approval, active membership or the original department invalidates it.

An authorized database operator may instead provision the same credential for
an approved active member, without browser sign-in. Resolve the member's current
department from Lantern, generate 32 cryptographically random bytes with the
`lantern_availability_` prefix and base64url encoding, and insert only the lowercase
hexadecimal SHA-256 digest of the **full prefixed token**, with a named token, UUID
and 90-day expiry. Store the full secret directly
in the local encrypted importer keyring; never put it in command arguments or
logs. Verify the sponsor, approval and membership in the provisioning transaction.
This grants import authority only. Web issuance and mapping APIs still require a
career lead. See [ADR 0031](../adrs/0031-operator-provisioned-availability-token.md).

Member-sponsored tokens require operator revocation: members cannot use the web
management routes, and career leads can revoke only their own tokens. Using an
authorized database connection, resolve the token ID, sponsor and original
department, then run a parameterized update of that exact row:

```sql
UPDATE availability_tokens SET revoked_at=coalesce(revoked_at,now())
WHERE id=$1 AND user_id=$2 AND department_id=$3 RETURNING id;
```

Require exactly one returned row. Verify subsequent imports return 401, remove
the revoked secret from the local keyring, and provision a replacement if needed.
Do not delete token or import history, or wait for expiry after compromise.

Only `POST /api/v1/availability-imports` accepts this bearer token. The existing
Team API token cannot import. An import token cannot manage credentials or call
session routes. Server-to-server imports may omit Origin; a supplied Origin must
match Lantern's configured origin. Redirects are not part of the contract.

## Explicit identities

`GET /api/availability-settings` returns active team member IDs/names and current
source mappings to the career lead. `PUT /api/availability-mappings` accepts
only `{source, externalPersonId, memberId}`. The source is `ipayroll`, `slack` or
`google-calendar`; each source identity belongs to one active member in the
caller's department and each member has one identity per source. An existing
mapping cannot be silently reassigned. Unknown identities reject the complete
import. Calendar aliases are separately configured and verified by the operator;
the collector never guesses a Lantern member from their display name.

For browserless operator mapping, use an authorized database connection and one
transaction holding `SELECT pg_advisory_xact_lock(603106)`, the same lock used by
application membership writes. Resolve the sponsor's original department from
its current active membership, verify the sponsor is approved and unsuspended,
and require the department to be active. For each source identity:

1. Verify it against the actual source and the intended active, unsuspended
   Lantern member in that department. For Calendar, configure the verified,
   unambiguous aliases separately in the local collector.
2. Read `availability_mappings` for that department/source where either
   `external_person_id` or `user_id` matches. Reject any different existing pairing;
   never reassign it silently. Unknown members and cross-department matches fail.
3. Insert the verified `(department_id,source,external_person_id,user_id)` using
   parameterized SQL. An identical pairing is an idempotent no-op. The primary
   key and unique constraint preserve one-to-one mapping within the department.
4. Read back the exact pairings, commit only after all checks pass, and save the
   confirmed identities in the local collector configuration. On any failure,
   roll back the transaction; do not publish a partial source snapshot.

## Complete snapshot

```json
{
  "source": "ipayroll",
  "complete": true,
  "observedAt": "2026-12-14T00:00:00.000Z",
  "coverageStart": "2026-12-01",
  "coverageEnd": "2027-01-31",
  "records": [{
    "sourceId": "synthetic-leave-001",
    "externalPersonId": "synthetic-staff-001",
    "kind": "leave",
    "startDate": "2026-12-14",
    "endDate": "2026-12-18"
  }]
}
```

The source collection must be complete across every page and every configured
person within the declared coverage. At most 1,000 records and 367 inclusive
coverage dates are accepted in a 1 MB request. Dates are inclusive ISO calendar
dates. Optional `startTime`/`endTime` are 24-hour `HH:MM` in Pacific/Auckland;
an end time requires a start time, and the complete interval must be positive.
All-day dates retain their calendar meaning without timezone conversion.

Payroll records may include `partialDuration: { "amount": 0.5, "unit": "days" }`
(or `hours`) when the source confirms less leave than the person's scheduled
working period but supplies no clock times. Quantities must be positive finite
numbers within the stated date span. This field is exclusive to iPayroll and
cannot be combined with clock times. It is preserved in notices and evidence;
partial records stay separate from all-day calendar absences.
Convert Google's exclusive all-day end to the previous inclusive date.

Notice kinds: iPayroll accepts `leave` (the collector must verify approval); Slack
accepts `remote` and `offline`; Google Calendar accepts `out-of-office` and
single-day all-day `birthday`. Birthdays do not imply absence or include age.
Source URLs are optional and restricted to the selected Slack channel's message
links or Google Calendar event links. iPayroll links are omitted. Titles,
personal explanations, payroll amounts and ownership fields are rejected.

Snapshot history is append-only. A new complete source snapshot reconciles its
covered dates independently of other sources. The latest snapshot covering a
requested date is authoritative for that source. An identical retry of the latest
snapshot returns 200 without another write; a new snapshot returns 201. Older or
conflicting snapshots return 409. Invalid or partial requests fail atomically.
Do not post an empty snapshot after a failed scrape; an intentional complete
empty snapshot removes prior notices within its declared coverage.

## Dated work schedules

An iPayroll snapshot may also contain one `work-schedule` record per explicitly
mapped person. It uses the same append-only import history and credential:

```json
{
  "sourceId": "work-schedule:synthetic-staff-001",
  "externalPersonId": "synthetic-staff-001",
  "kind": "work-schedule",
  "startDate": "2026-12-14",
  "endDate": "2026-12-16",
  "days": [
    {"workingHours": 5, "workingDays": 1},
    {"workingHours": 5, "workingDays": 1},
    {"workingHours": 0, "workingDays": 0}
  ]
}
```

`days` has exactly one entry per inclusive date, in date order. Its range must
fit inside snapshot coverage. Hours are finite 0–24 and working days finite 0–1;
zero hours and zero days must agree. Missing, null, inconsistent, duplicated or
incomplete schedules reject the entire snapshot. Positive hours describe a
working day, including shorter days. No clock times, repeating pattern or
schedule effective-date history are inferred from these dated calculations.

Work schedules are separate from leave, remote/offline notices and birthdays.
They never appear in `notices` or approved-leave evidence. The most recently
verified schedule for each member remains authoritative until superseded or its
verified source mapping is removed by an operator. A leave-only snapshot, failed
collection, overdue observation or uncovered date cannot release payroll control.
An operator must verify actual source removal before removing a mapping; absence
of a record is not evidence that a payroll setting has been removed.

Account's existing `GET /api/slack/preferences` projects the current Auckland
week into selected `workdays` and adds `workdaySchedule` with `source: "ipayroll"`,
`weekStart`, `observedAt`, `stale`, `complete` and Auckland `statusToday`. Payroll may include zero or
weekend workdays. The UI disables editing with
“Managed by iPayroll”. `PUT` rejects a changed payroll selection with 409;
timezone remains editable. Reminder hours still use the selected timezone, while
payroll working-day decisions use the actual Auckland source date; unknown payroll
days do not trigger a reminder. Manual selections are preserved as a fallback.
Members without an imported payroll setting can continue selecting their own
Monday–Friday workdays. Merely opening Account does not save default weekdays.
The dashboard uses only an explicitly saved manual selection, never UI defaults.

Every availability read adds a separate `workdays` array. Each active member
(or only the caller in My availability) has `memberId`, `status` (`working`,
`non-working`, `unknown`), `source` (`ipayroll`, `manual`, null) and `stale`.
Payroll also supplies `observedAt` and, when covered, `scheduledHours`. Stale
payroll observations (over 36 hours) or uncovered dates return `unknown`, retaining
provenance; clients must not turn them into absence icons. Fresh payroll overrides
manual settings. Without payroll, an explicitly saved manual selection applies
as the current weekly pattern; this is not historical effective-date evidence.
No saved setting means `unknown`. Read responses never expose source identities.
Source-level freshness in `sources` still describes notices; use each workday's
own freshness to decide whether it establishes a non-workday.

## Reads

The office dashboard can use `GET /api/v1/team-availability?date=YYYY-MM-DD`
with its existing read-only Team API token. Both `team-api` and
`team-availability` are required. It shares the department-scoped read operation,
checks the token's original department within the read transaction and omits
external person/record IDs. See the [dashboard contract](../development/team-api.md#read-team-availability).
Consecutive full-day payroll records form one inclusive absence at read time.
Scheduled days off can bridge leave dates without adding payroll evidence.
Matching calendar absences keep their links and all original intervals remain
in `evidence`. The same reconciliation serves internal and
dashboard reads. See [AV-07](../rules/availability.md#av-07--matching-absences-retain-every-supporting-source).


`GET /api/team-availability?date=YYYY-MM-DD` returns that day's notices for active
members of the caller's department. `GET /api/my-availability` returns only the
caller's records from the latest snapshot per source, including future records
and provenance; it accepts no member, department or date selector. Both require
active membership. A career lead has no override for another person's own view.
Ending membership preserves import history while excluding that person from
current team reads and imports.

Responses include the observation/import timestamps and source freshness.
iPayroll becomes overdue after 36 hours and Slack/Calendar after two hours.
An import that does not cover the requested date (today for My availability)
also remains overdue, even if it was observed recently.
My availability presents source icons without status boxes or checked timestamps;
the API retains freshness metadata and My team identifies overdue imports.
My team shows notices
only on the current New Zealand week; timed notices disappear at their stated
end. The separate dated TV API remains unchanged.
