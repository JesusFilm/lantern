# Availability imports

Behind `team-availability`. The feature is not released and no live collection
schedule is active. [ADR 0030](../adrs/0030-local-availability-import.md) records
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
`lantern_availability_` prefix and base64url encoding, and insert only its SHA-256
digest with a named token, UUID and 90-day expiry. Store the full secret directly
in the local encrypted importer keyring; never put it in command arguments or
logs. Verify the sponsor, approval and membership in the provisioning transaction.
This grants import authority only. Web issuance and mapping APIs still require a
career lead. See [ADR 0031](../adrs/0031-operator-provisioned-availability-token.md).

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

Kinds: iPayroll accepts `leave` only (the collector must verify approval); Slack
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

## Reads

The office dashboard can use `GET /api/v1/team-availability?date=YYYY-MM-DD`
with its existing read-only Team API token. Both `team-api` and
`team-availability` are required. It shares the department-scoped read operation,
checks the token's original department within the read transaction and omits
external person/record IDs. See the [dashboard contract](../development/team-api.md#read-team-availability).
Matching all-day calendar/payroll absences reconcile at read time, preserving
original intervals in `evidence`; the same reconciliation serves internal and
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
