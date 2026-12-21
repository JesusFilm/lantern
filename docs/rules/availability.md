# Imported availability and birthdays

Decision reference: repository owner's requests in the 14 December 2026 chat.
Implementation is behind `team-availability`; source collection and production
activation require separate verification. See [the implementation plan](../plans/team-availability.md).

## AV-01 — Approved leave appears on the member's card

Status: Agreed; delivery in progress.

On a day covered by approved iPayroll leave, the member's My team card shows an
absence notice and its inclusive date range. It does not replace their update or
goals. End dates do not establish the next working day. Only approved leave is
collected; Lantern never approves leave or acts as the member's own approver.
When iPayroll supplies only a partial quantity, preserve its hours/days and
inclusive dates. Show Part-day leave without inventing clock times. The collector
compares the source quantity with that person's source-reported schedule; it
does not assume an eight-hour day.

## AV-02 — Availability notices retain their source

Status: Agreed; delivery in progress.

Slack #ds-nz can supply working-from-home and offline notices. The selected
work calendar, JF Solutions Team, can supply named absence entries. These remain
distinct evidence from approved iPayroll leave, and may support the same absence
as described in AV-07. Working from home does not mean offline.
Keep personal explanations and payroll amounts out of the imported record.
Dates and times come from the notice; an unknown return time is not invented.

## AV-03 — A member can inspect their own imports

Status: Agreed; delivery in progress.

A member can see records imported on their behalf, including dates/times and
whether the source is iPayroll, Slack or Google Calendar. Link the original Slack
notice or calendar event when available. Ordinary membership or career-lead
authority does not allow selecting somebody else's private imported-records view.
Active members may still read the department's current notices on My team.
The personal view keeps record titles and dates, with a small source icon on the
right. Dates appear on a second line aligned with the title on the left. Timed
records use the format `10:30am - 1pm | 2 Nov`. It omits the introductory subtitle,
source-status boxes, checked timestamps and bottom helper text, as requested by
the owner on 15 December 2026.

Import setup is handled outside the product UI by the background agent.
My availability has no Connected people or Import tokens controls.

## AV-04 — All-day calendar dates are inclusive in Lantern

Status: Agreed; delivery in progress.

Preserve all-day calendar dates without a timezone shift. Google's exclusive end
is converted to the previous inclusive day: 11 December through the exclusive
15 December means away on 11–14 December, including the 14th. Named “Out” entries
count even when their event type is ordinary and their transparency is free.
Office days and office closures are not individual approved leave.

## AV-05 — Calendar birthdays appear separately from absence

Status: Agreed; delivery in progress.

Collect birthdays from the selected team calendar and show “Birthday today” on
the person's card for that occurrence. A birthday does not mark them away.
Retain Google Calendar provenance. Do not infer or display a birth year or age.

## AV-06 — Date labels use a rolling month window

Status: Agreed in the owner's 15 December 2026 chat.

Availability date labels omit the year from the current New Zealand month
through the following eleven months. Dates outside that window use an apostrophe
and two-digit year. In December 2026, December 2026 through November 2027 omit
the year; December 2027 shows Dec '27. Apply the rule to each endpoint of a range.


## AV-07 — Matching absences retain every supporting source

Status: Agreed in the owner's 15 December 2026 chat, extended by the 22 December
request to show the full leave period across scheduled days off.

Show one absence when calendar and payroll describe the same person's days off.
iPayroll remains authoritative for payroll approval; calendar or Slack never
approves, extends or cancels payroll leave. Original source records remain in
import history and each notice exposes its supporting source intervals.

Group each member's consecutive full-day payroll records into one absence.
Bridge a gap only when AV-08 confirms every intervening day is non-working.
The range starts and ends on actual leave dates. A working day without leave,
an uncovered or stale schedule, or a partial day breaks continuity. Retain
the individual payroll intervals as evidence.

All-day calendar absences can support payroll records with matching outer dates.
For members without a schedule, an explicit matching calendar range can still
bridge a Saturday/Sunday gap. A calendar cannot override a scheduled workday.
Keep conflicting dates, partial days, different members, working from home,
offline intervals and birthdays distinct. Recompute after corrections and
cancellations so a calendar record alone cannot retain payroll approval.

Calendar-only named Out entries display as Day off or Days off, according to the
range. Combined approved leave displays On leave with both source indicators.

## AV-08 — Payroll workdays and manual fallback

Status: Agreed in the owner's 16 December 2026 chat.

Sync source-resolved iPayroll workdays using explicit member mappings. Expose a
separate dated workday status; a non-workday is distinct from approved leave,
WFH, calendar absence and temporary offline time. Zero verified hours/days means
non-working; positive hours means working, including shorter days. Missing,
uncovered or stale data never means off. Do not extrapolate a recurring rule or
historical effective date from a dated source calculation.

Account shows payroll-selected workdays for the current Auckland week, says
“Managed by iPayroll”, and disables workday edits. The server enforces the same
restriction; timezone remains editable. Without an imported payroll setting,
including for contractors, members may save their own weekday selection. Unsaved
defaults do not establish availability. Keep manual choices intact while payroll
owns the selection; a failed or leave-only refresh cannot unlock it. Verify source
removal before an operator removes a source mapping and restores manual control.

## AV-09 — Approved payroll leave is published to the team calendar

Status: Agreed in the owner's 16 December 2026 chat.

The existing local morning worker publishes approved leave for everyone it
imports to the work account's JF Solutions Team calendar. Entries show the
verified member name and leave dates. All-day dates retain their calendar date,
with Google's exclusive end. Partial-day leave shows the known duration in
hours/days without inventing clock times or making the calendar busy all day.
Leave categories, reasons, medical information and payroll identity fields are
not published. Work schedules and public holidays are not leave events.

Retries do not duplicate worker-created events. Corrections update those entries;
cancellations remove only worker-created entries fully within the complete
source window. Manual entries and birthdays remain independent. A failed or
partial payroll collection never clears calendar entries. A Calendar failure
does not undo a verified Lantern import, and the next run can retry it.

Calendar entries published from payroll are projections, not additional absence
evidence when reading the calendar back into Lantern. The worker exports its
verified snapshot; the existing hourly Codex availability task publishes it using
the owner's connected work Calendar account. No additional Google sign-in is
required. Calendar publishing follows the morning collection when that task runs.
