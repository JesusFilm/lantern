# Weekly work

Owner decisions: Sharon follow-up conversation, 23 November 2026; tracked in
[#203](https://github.com/JesusFilm/lantern/issues/203),
[#204](https://github.com/JesusFilm/lantern/issues/204),
[#206](https://github.com/JesusFilm/lantern/issues/206) and
[#212](https://github.com/JesusFilm/lantern/issues/212).
The [26 November 2026 UI iteration](https://github.com/JesusFilm/lantern/pull/257) established manual weekly entry, status carry-over, hiding earlier completions from Today’s update, and removing the autosave/sharing helper sentence from the daily composer (WW-01, WW-02). The owner subsequently approved an optional import into the current week (WW-07).

These rules describe approved behavior delivered behind flags; they do not
establish production availability.

## WW-01 — Week-end deadline

Status: agreed; available to every active member. Goals are due at the end of the selected
week. No per-goal date picker is required. Tasks are acceptable when the intended
result is clear. A new week is never prefilled. Members can enter goals for any
week they can edit, including a future week. WW-07 also allows an explicit
import into the current week.

Updates and Goals tabs sit beside the date navigation. Updates contains today’s statuses and previous updates; Goals contains goal management and the same four daily status choices for the current week, synchronized with Updates. Switching tabs retains drafts while autosave continues. Each goal carries its latest saved status forward within its week; new goals remain unselected until a status is chosen. Daily messages start empty on a new day, including when the tab stays open overnight. Unsent or failed previous-day edits remain separately available with their original date and Retry; recovering them does not replace today’s message. Completed goals cannot be reordered and remain last under Completed in Goals. Today’s update shows goals completed today, while goals already Done before today stay hidden from its list. Saved daily snapshots retain carried statuses. Their original history is preserved. Changing Done to another status in Goals returns the goal to Today’s update.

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

The server assigns one posting place per member, department and calendar day in
Pacific/Auckland. First, second and third receive 5, 3 and 2 points; later posters
receive 1. Only today's nonempty text or selected statuses may be posted. Later
publishing retains the first posting time, place and points. Concurrent first posts
receive distinct places. Past posts are not awarded points retroactively.

Numbered crowns show first, second and third place beside today’s prompt and on saved daily updates. Later places and unpublished drafts have no crown. A points ring at the top right of My week shows the selected week’s Monday–Friday points out of 25 (five first-place posts), updating only after publishing. Weekend points remain included in My team and API weekly totals. Owner decision: 30 November 2026 conversation. My team shows daily places and weekly points. The read-only bearer Team API
provides today's podium and each active teammate's daily and Monday–Sunday weekly
points. Server-resolved membership determines the department. Ending membership
preserves awards and does not reassign places; the former member is excluded from
the active roster and podium. Turning the feature off hides its controls and
routes and restores legacy autosave publishing; stored drafts remain private.

WW-06 supersedes WW-02's automatic daily-body sharing only while this flag is
enabled: published bodies remain team/TV visible, while draft bodies and statuses
are author-only. Goal privacy rules still apply to published snapshots.

## WW-07 — Import goals from the previous week

Agreed behind `weekly-goal-import`. An active member can select **Import last
week’s goals** on **My week → Goals** for the current Monday–Sunday week in
Pacific/Auckland. The source is the same member’s latest saved plan in the same
department for the immediately preceding calendar week. An empty source week
leaves the current plan intact, even if an older week has goals. [Owner decision in #279](https://github.com/JesusFilm/lantern/issues/279).

Import appends the source goals in their saved order after goals already in the
current plan. Each copy keeps its wording, details, links and visibility, gets a
fresh identity and starts incomplete with no daily status. Both weeks retain
their earlier plan versions. Daily updates, drafts, completion and posting
points stay with the week in which they were recorded. With
`weekly-publishing` enabled, a saved current-week draft keeps its text and
existing goal statuses and can still be published. The last published snapshot
remains visible until the member posts the draft.

A goal the member entered by hand counts as one match when its wording, details,
links and visibility all match a source goal. Repeating the import preserves
edits and removals to earlier copies. If the remaining copies would take the
plan above ten, or another save made the target version stale, the operation
saves no partial plan.

Saved private visibility survives import even when the visibility selector is
hidden. If a copy needs an objective or SMART-goal target and
`weekly-focus-links` is off, the whole import is rejected. The member keeps
their existing plan and the original link.
