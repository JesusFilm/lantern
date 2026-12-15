# Make prompt: Lantern availability on the office dashboard

Paste the following into Make for the existing office dashboard. The Lantern API
changes are implemented locally and require deployment, feature activation and
real imports before this integration can display live availability.

---

Extend the existing office dashboard to show each person's availability on their
existing team card. Preserve the current dashboard layout, updates, goals and
avatars. Use the dashboard's existing visual style; make notices readable from
across the office. Do not add an import settings screen or ask staff to configure
sources.

## Connect to Lantern

Use the existing dashboard backend/proxy and its existing read-only Lantern Team
API token. If no backend exists, add a server-side proxy before connecting live
data. Keep `LANTERN_URL` and `LANTERN_TEAM_API_TOKEN` on the server. Never embed
the token in browser code, public environment variables, localStorage, URLs or
logs. The browser calls our own backend, which calls:

- `GET /api/v1/team-updates?date=YYYY-MM-DD` for team members, names, updates and
  avatars, preserving the existing integration.
- `GET /api/v1/team-availability?date=YYYY-MM-DD` for availability, with
  `Authorization: Bearer ${LANTERN_TEAM_API_TOKEN}`.

Calculate today's date in `Pacific/Auckland`, independent of the browser/server
machine timezone. Join `notices[].memberId` to `members[].id` from team updates;
never match names or invent people. Do not call any import or settings endpoints.
Both Lantern features `team-api` and `team-availability` must be enabled. The new
endpoint may be unavailable until deployed: show an honest unavailable state,
not production-looking sample data. Use clearly labelled fixtures only in preview.

The availability response has this shape:

```ts
type Source = 'ipayroll' | 'slack' | 'google-calendar';
type Kind = 'leave' | 'remote' | 'offline' | 'out-of-office' | 'birthday';
type Evidence = {
  source: Source;
  kind: Kind;
  startDate: string; // YYYY-MM-DD, inclusive
  endDate: string;   // YYYY-MM-DD, inclusive
  startTime?: string; // HH:MM in Pacific/Auckland
  endTime?: string;
  partialDuration?: { amount: number; unit: 'hours' | 'days' };
  sourceUrl?: string;
  observedAt: string; // ISO timestamp
};
type Availability = {
  date: string;
  notices: Array<Evidence & {
    memberId: string;
    evidence: Evidence[];
  }>;
  sources: Array<{
    source: Source;
    observedAt: string | null;
    stale: boolean;
  }>;
};
```

## Display on the existing member cards

- `leave`: On leave.
- `out-of-office`: Day off for one date, Days off for a range. This is a calendar
  absence, not proof of payroll approval.
- `remote`: Working from home. Keep it distinct from being offline.
- `offline`: Offline, with its supplied interval. Do not mark someone currently
  offline before the start time. Remove the interval after its end time on its
  final day. If no end time exists, show “from 3pm” rather than inventing a return.
- `birthday`: a separate Birthday today marker. It does not mean unavailable;
  never display age or birth year.

Use a clear title and a second line aligned left. For example:

    Offline
    10:30am - 1pm | 2 Nov

For a multi-day absence:

    On leave
    11 Dec - 14 Dec

Omit the year from the current New Zealand calendar month through the following
11 months. Outside that window use an apostrophe and two-digit year, such as
`1 Dec '27`. Parse date-only values as calendar dates without UTC shifts. If
start and end dates differ, include the appropriate date with each endpoint of a
timed interval so a multi-day notice is not shown as a single-day time range.

Display small source icons on the right, vertically centered: document for
iPayroll, Slack mark/hash for Slack, calendar for Google Calendar. Take the
unique sources from `evidence`, with accessible labels/tooltips. Preserve original
links where supplied. Support an older response without `evidence` by falling
back to the top-level `source` and `sourceUrl`.

Lantern reconciles supported matching payroll/calendar absences into one notice.
Render that notice once and show both source icons. For example, payroll on
Friday 11 Dec and Monday 14 Dec plus a calendar absence for 11–14 Dec becomes
one On leave notice with three evidence intervals and two source icons. Payroll
approval applies to the iPayroll evidence's own dates; the calendar cannot extend
approved leave. Do not merge the returned notices again in the dashboard:
differing ranges, missing weekdays or partial days may be deliberately separate.
Keep WFH, offline notices and birthdays distinct even on the same day.

## Refresh and failure states

Poll alongside existing team updates, about every 90 seconds. Fetch again when
the New Zealand date changes. Prevent overlapping requests and stale responses
from replacing newer dates. Treat availability independently: failures must not
hide team cards, updates or goals.

Use Lantern's supplied `sources[].stale`; do not infer freshness from the last
HTTP fetch. On errors retain the last successful same-date availability with a
subtle “Availability may be out of date” indicator. On date rollover, do not keep
yesterday's notices on today's cards. With no successful result, show
“Availability unavailable”; never infer that everyone is available. Missing/stale
sources are not evidence of no leave. If a successful result has no notices and
all sources are current, show no unnecessary badge.

Handle `{error: string}` responses: 401/403 means credentials/access need
attention, 404 means the endpoint or feature is unavailable, and 503 is temporary.
Keep secrets and raw errors out of the TV display. Retry transient failures with
backoff and avoid repeatedly retrying authorization failures.

Verify one-source absence, reconciled two-source absence, WFH plus timed offline,
birthday plus absence, unknown end time, stale/missing sources, request failure,
New Zealand midnight rollover and narrow screens. Do not show payroll reasons,
medical details, amounts or other personal explanations.

Payroll notices may include `partialDuration: {amount: 0.5, unit: "days"}` (or hours). Display **Part-day leave** with that quantity and its dates. These records have no clock times; do not invent a start or return time, or merge them with a full-day calendar absence.
