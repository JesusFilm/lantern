# Weekly work

Owner decisions: Sharon follow-up conversation, 23 November 2026; tracked in
[#203](https://github.com/JesusFilm/lantern/issues/203),
[#204](https://github.com/JesusFilm/lantern/issues/204),
[#206](https://github.com/JesusFilm/lantern/issues/206) and
[#212](https://github.com/JesusFilm/lantern/issues/212).
Further owner decisions in the [26 November 2026 UI iteration](https://github.com/JesusFilm/lantern/pull/257) approve manual weekly entry, status carry-over, hiding earlier completions from Today’s update, and removing the autosave/sharing helper sentence from the daily composer (WW-01, WW-02).

These rules describe approved behavior delivered behind flags; they do not
establish production availability.

## WW-01 — Week-end deadline

Status: agreed; available to every active member. Goals are due at the end of the selected
week. No per-goal date picker is required. Tasks are acceptable when the intended
result is clear. Members enter recurring work by hand for each week; there is no copy-from-last-week control. Updates and Goals tabs sit beside the date navigation. Updates contains today’s statuses and previous updates; Goals contains goal management and the same four daily status choices for the current week, synchronized with Updates. Switching tabs retains drafts while autosave continues. Each goal carries its latest saved status forward within its week; new goals remain unselected until a status is chosen. Daily messages start empty on a new day, including when the tab stays open overnight. Unsent or failed previous-day edits remain separately available with their original date and Retry; recovering them does not replace today’s message. Completed goals cannot be reordered and remain last under Completed in Goals. Today’s update shows goals completed today, while goals already Done before today stay hidden from its list. Saved daily snapshots retain carried statuses. Their original history is preserved. Changing Done to another status in Goals returns the goal to Today’s update.

## WW-02 — Goal visibility and public daily updates

Status: agreed, behind `weekly-goal-privacy`. A member chooses Team (default), Me
and my career lead, or Only me for each weekly goal. This covers text, details,
links and statuses. TV always gets only team goals. Historical snapshots satisfy
both original and latest saved visibility, including removed goals. Hidden controls
never widen saved access. Daily update bodies are always shared with the team and
TV. The daily composer does not show a sharing notice. Sharing a team goal shares its linked focus title and
target wording, without sharing the focus document.

## WW-03 — Stable targets and member-confirmed progress

Status: agreed, behind `weekly-focus-links`. Draft links target the whole focus.
Confirmed-focus links may target an objective or SMART goal by locked version and
position. The focus shows reverse links with the same visibility protection.
On track suggests In progress; At risk and Blocked suggest Needs attention; Done
suggests Achieved. Only the member's explicit Save changes focus progress. The
member can edit or cancel the suggestion. No automatic rollup or external completion.

## WW-04 — Personal development review remains deferred

Status: deferred (#206). Keep saved focus drafts, including personal development,
visible to the member and career lead, and send the whole focus for review. Add
clear guidance. Separate approval/privacy rules for personal development remain
an open owner decision.

## WW-05 — Latest team updates by week

Status: agreed; owner decisions in the 27 November 2026 My Team screen conversation, recorded in [PR #273](https://github.com/JesusFilm/lantern/pull/273). My team opens on the current week and navigates by week. Each active teammate’s latest update within the selected Monday–Sunday week is shown, sorted by last saved update timestamp with newest first and people without updates last. Updates do not carry forward from earlier weeks. The heading shows elapsed time instead of a GitHub handle; “No update yet” sits inside the update area when that week has no update. Desktop cards show updates on the left and saved goals on the right; phones stack the update first. Completed goals appear last under Completed, with saved order preserved within active and completed groups. The saved update status determines completion, falling back to the saved completion flag when no status exists. Snapshot wording and current privacy restrictions remain in effect. Members without updates show their latest plan for that week. The separate TV API retains its exact-date snapshots.

## WW-06 — Private drafts, explicit publishing and daily posting points

Status: agreed, behind `weekly-publishing`. Owner decision: 30 November 2026
conversation, recorded in [#276](https://github.com/JesusFilm/lantern/issues/276).
Daily text and statuses autosave as private drafts. Post update publishes a saved
draft to the department and TV; the action then becomes Update. Later edits stay
private until Update publishes them. Weekly goals retain their existing autosave
and visibility behavior. Publishing snapshots the saved plan and statuses;
failed publishing keeps the draft and the last published update. Previous-day private drafts can be saved to recover edits after rollover; they cannot be published or earn points after their day has ended.

The server assigns one posting place per member, department and calendar date.
A member’s timezone determines their update date (WW-08); places compare the
same date labels, even when members have different local midnights. First, second and third receive 5, 3 and 2 points; later posters
receive 1. Only today's nonempty text or selected statuses may be posted. Later
publishing retains the first posting time, place and points. Concurrent first posts
receive distinct places. Past posts are not awarded points retroactively.

Numbered crowns show first, second and third place beside today’s prompt and on saved daily updates. Later places and unpublished drafts have no crown. A points ring at the top right of My week shows the selected week’s Monday–Friday points out of 25 (five first-place posts), updating only after publishing. Weekend points remain included in My team and API weekly totals. Owner decision: 30 November 2026 conversation. My team shows weekly totals as n/25 in a compact circle without a points label and crowns for the selected Auckland day’s first three posters (today by default). Crowns reset each day while weekly totals remain. Owner decision: 1 December 2026 conversation. The read-only bearer Team API
provides today's podium and each active teammate's daily and Monday–Sunday weekly
points. Server-resolved membership determines the department. Ending membership
preserves awards and does not reassign places; the former member is excluded from
the active roster and podium. Turning the feature off hides its controls and
routes and restores legacy autosave publishing; stored drafts remain private.

WW-06 supersedes WW-02's automatic daily-body sharing only while this flag is
enabled: published bodies remain team/TV visible, while draft bodies and statuses
are author-only. Goal privacy rules still apply to published snapshots.

## WW-07 — Changelog goal links

Retired 15 December 2026. [What’s New](whats-new.md) replaces the department Changelog for announcements. Removing entry links leaves weekly goals, their visibility and progress intact. Announcements have no weekly goal links.

## WW-08 — Personal calendar and Slack updates

A member’s configured IANA timezone determines both reminder hours and the date
of today’s update. The default is Pacific/Auckland. Workdays default to
Monday–Friday in the editor; unsaved defaults do not establish dashboard availability.
Saturday and Sunday are never reminder workdays. Members can change their timezone
in Account. Workdays are managed and read-only when an imported iPayroll setting
exists; otherwise members can select their weekdays manually, including contractors.
See [AV-08](availability.md#av-08--payroll-workdays-and-manual-fallback). There is no personal reminder on/off control; members must select at
least one weekday and cannot disable reminders through the preferences API.
Preserve saved preferences and dated history across timezone changes and ended membership.

Remind active members privately each hour from 10 am through 4 pm inclusive on
their workdays, only while that local date has no posted update. Skip reminders on
approved full-day iPayroll leave using the Auckland payroll date. Part-day leave
follows the regular reminder schedule. Private drafts
do not stop reminders. Do not backfill missed reminder slots. Rotate through 20 reviewed, encouraging messages rather than generate text during delivery. When posting points are enabled, optionally include the member’s actual Monday–Sunday weekly score and the next podium place (5/3/2 points), measured for their local update date. Retained awards still occupy places after membership ends; describe availability as a snapshot, never a guarantee. Omit podium encouragement after third place. Unavailable scoring in the pilot must not stop reminders. The weekday team
digest runs at 4:15 pm Pacific/Auckland in #engineering-team. It includes
published updates since the previous successful digest, even when a member’s
local update date differs. An interval with no published updates sends nothing
and does not advance the successful cutoff. Status-only published updates count.
It uses attributed excerpts under bold Progress,
Blockers and Requests for help headings. Attribution uses the first space-delimited
name, except Jian Wei keeps both words. Omit the AI introduction, original-update
link and action button.

Production Lantern controls the bot. Connect current verified accounts
automatically, and match future onboarding by exact email rather than display
name. A missing or conflicting match does not grant Slack input access. Signed
Slack requests may post only for the resolved active member and department,
following the same publication rules as the browser.

The private Slack form shows a readable personal date (for example, “Monday,
30th of November”) and one of 20 reviewed encouraging messages directly beneath
it. Encouragement is separate from the input and is never saved as update text.
Show the daily update and weekly goals together, with a status selector for each
goal and Add/Edit actions for goal text, details and visibility. Saving a goal
changes the weekly plan immediately; keep unsaved update text and status choices
when returning to the parent form. Preserve existing links, completion and saved
focus snapshots. Members can create their first weekly goal from Slack. Require
at least one goal before posting and reject an update with neither text nor a
status. Slack accepts up to 3,000 characters in update text and goal details;
longer saved content remains unchanged and must be edited in Lantern. Use the
same ten-goal limit and privacy controls as Lantern. Goal edits and update posts
must be safe to retry, and must reject newer browser work, expired forms, local
date rollover and ended membership without overwriting work.

Owner decisions: 30 November 2026 conversation and approved All together preview.

## WW-09 — Private Slack goal guidance

Status: agreed; owner decisions in the 30 November–1 December 2026 goal-coaching
conversation. The initial pilot covers Tataihono, Jaco, Sharon, Sushma, Esther
and Edmond through an explicit operator allowlist of verified member IDs.
Five minutes without a weekly-plan save triggers assessment of unfinished,
team-visible goals in the member's current local week. Every plan save resets
the delay; completed statuses in private drafts also suppress coaching.
Where useful, a private Slack message asks at most two questions per goal and
five overall, without an introductory sentence, and opens that week's Goals tab.
Clear outcomes need no questions and no message. Later edits can trigger another
assessment; unchanged wording receives no repeated guidance.

Questions clarify intended change, purpose, evidence and weekly scope without
inventing insights, targets, beneficiaries or commitments. Operational and
learning outcomes are valid. Coaching never rewrites or carries goals forward;
members choose how to update goals in Lantern. Private and lead-only goals are
excluded. Existing slack-updates access and paused/engineer/team delivery controls
apply; coaching is not restricted to reminder hours or workdays. A superseded
plan, changed mapping or lost access prevents delivery.

With `weekly-goal-guidance` enabled, pilot members can also read saved questions
in My week → Goals. Only the author can read their guidance, within their active
department. Reads reuse the saved assessment and do not call the model. Display
at most five questions across the current eligible goals; hide questions for
changed wording/details, removed, restricted or completed goals. Existing
pre-storage Slack messages are not backfilled or resent. New assessments persist
with their goal fingerprints, including silent assessments, atomically with the
bot's delivery reservation. History remains when membership ends; access ends.
