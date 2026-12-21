# Operation inventory

Every create, read, update and delete operation Lantern performs on its data, how each is reached today, and whether it has or should get an API or MCP path. This is the record of where API-first stands; the [API and MCP guide](README.md) explains the direction and [when to update this file](README.md#changing-this-area). See [member permissions and staging checks](member-focus-reads.md).

## Priorities

1. **Owner administration**: The [owner access contract](owner-people.md) covers approvals, career leads and account suspension. Ordinary enrollment stays with the career lead. The [foundation design](https://github.com/JesusFilm/lantern/issues/252) tracks remaining API-wide decisions.
2. **Members' own work and team updates through MCP**: AGT-1 to AGT-3 cover separate focus read (FOC-1, FOC-2), draft write (FOC-3, FOC-4), review request (REV-1), lead read (FOC-7, FOC-8), discussion (REV-2, REV-7) and Guide (GDE-1, DEP-10) grants. Weekly work remains wanted.

Other operations wait for a need. The owner sets this order; record changes here.

## Reading the tables

- **Op**: C create, R read, U update, D delete.
- **Path today**: `UI` is the browser app through an internal route. `CLI` is an `npm run access:ops` command using the admin database connection. `SQL` is a manual operator script or direct database change. `Config` is an environment setting. `Integration` is a public API caller. `Not built` is agreed but has no implementation yet.
- **API**: `v1` is available under `/api/v1`. `planned` is in an approved plan. `wanted` means the owner has asked for it but it is not yet planned. `—` means none yet.
- **MCP**: A tool name identifies an implemented operation. `planned` identifies a tool in an approved plan. `wanted` means the owner has asked for it. `candidate` fits a stated owner goal and awaits the owner's confirmation. `—` is undecided. `n/a` is a browser or deployment mechanism rather than an operation for agents.
- IDs are stable. When an operation is removed, mark the row removed instead of reusing its ID.

## Accounts and sign-in

| ID | Operation | Op | Who | Path today | Route or command | API | MCP | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ACC-1 | Sign in with JFP One, creating or matching the account, and start a session | C R U | Approved person | UI | `GET /auth/jesusfilm`, `GET /auth/jesusfilm/callback` | — | n/a | Successful browser sign-in returns to `/` or the fixed `/whats-new` page. Production aliases redirect with HTTP 308 to `APP_ORIGIN` before sign-in; paths and query strings are retained. API and MCP callers use JFP One access tokens instead. |
| ACC-2 | Read own session: account, department, role, enabled features and the optional `browserDiagnostics` capability when signed in and application logging is enabled | R | Signed-in person | UI | `GET /api/session` | — | candidate | An agent needs this to know whose account and department it acts for. |
| ACC-3 | Sign out | D | Signed-in person | UI | `POST /api/sign-out` | — | n/a | Deletes the session. |
| ACC-4 | Change own display name | U | Signed-in person | UI | `PATCH /api/account` | — | — | |
| ACC-5 | Read or save own GitHub username | R U | Member | UI | `GET` and `PATCH /api/integrations/github/profile` | — | — | |
| ACC-6 | Link a JFP One identity to an existing account | U | Operator | CLI | `link-auth` | — | — | Identity repair; see [ADR 0019](../adrs/0019-sign-in-collision-recovery.md). |
| ACC-7 | Plan and apply recovery of a duplicate sign-in | R U D | Operator | CLI | `plan-auth-recovery-by-email`, `plan-auth-recovery`, `apply-auth-recovery` | — | — | Removes only a verified empty duplicate with no suspension or reinstatement history. |
| ACC-8 | Plan and apply a session cutover | D | Operator | CLI | `plan-auth-session-cutover`, `apply-auth-session-cutover` | — | n/a | Ends existing sessions during an identity cutover. |
| ACC-9 | Prepare the synthetic local account | C | Developer | CLI | `local-account` | — | n/a | Local loopback database only. |
| ACC-10 | Suspend or reinstate a registered account | U | Linked owner | API and MCP | PUT, DELETE `/api/v1/accounts/{id}/suspension` | v1 | `accounts.suspend`, `accounts.reinstate` | Retains identity and department history. |

## Agent access

Agent access is the per-person setting described in the [API and MCP guide](README.md#ways-in). Schema 28 implements own-focus read grants. Schema 29 adds independent Guide and department direction grants. Schema 30 adds `focusWrite` for own drafts. Schema 33 adds `reviewRequest` for sending a chosen version. Schema 34 adds `leadRead` for [submitted focuses](member-focus-reads.md#discuss-the-focus). Schema 35 adds `reviewDiscussion` for [review notes](member-focus-reads.md#exchange-notes). Broader capabilities are part of [#252](https://github.com/JesusFilm/lantern/issues/252).

| ID | Operation | Op | Who | Path today | Route or command | API | MCP | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AGT-1 | List people's agent access | R | Owner | API, MCP | `GET /api/v1/agent-access/focus-read`, `GET /api/v1/agent-access/guide-read`, `GET /api/v1/agent-access/focus-write`, `GET /api/v1/agent-access/review-request`, `GET /api/v1/agent-access/lead-read`, `GET /api/v1/agent-access/review-discussion` | v1 | `agentAccess.listFocusRead`, `agentAccess.listGuideRead`, `agentAccess.listFocusWrite`, `agentAccess.listReviewRequest`, `agentAccess.listLeadRead`, `agentAccess.listReviewDiscussion` | One capability per call. |
| AGT-2 | Grant agent access to a person | C | Owner | API, MCP | `PUT /api/v1/agent-access/focus-read/:id`, `PUT /api/v1/agent-access/guide-read/:id`, `PUT /api/v1/agent-access/focus-write/:id`, `PUT /api/v1/agent-access/review-request/:id`, `PUT /api/v1/agent-access/lead-read/:id`, `PUT /api/v1/agent-access/review-discussion/:id` | v1 | `agentAccess.grantFocusRead`, `agentAccess.grantGuideRead`, `agentAccess.grantFocusWrite`, `agentAccess.grantReviewRequest`, `agentAccess.grantLeadRead`, `agentAccess.grantReviewDiscussion` | One capability per call. Records who granted it and when. |
| AGT-3 | Revoke a person's agent access | U | Owner | API, MCP | `DELETE /api/v1/agent-access/focus-read/:id`, `DELETE /api/v1/agent-access/guide-read/:id`, `DELETE /api/v1/agent-access/focus-write/:id`, `DELETE /api/v1/agent-access/review-request/:id`, `DELETE /api/v1/agent-access/lead-read/:id`, `DELETE /api/v1/agent-access/review-discussion/:id` | v1 | `agentAccess.revokeFocusRead`, `agentAccess.revokeGuideRead`, `agentAccess.revokeFocusWrite`, `agentAccess.revokeReviewRequest`, `agentAccess.revokeLeadRead`, `agentAccess.revokeReviewDiscussion` | Applies from the next request, even while the agent's token is still valid; keeps history. |
| AGT-4 | Read own agent access | R | Signed-in person | Not built | — | — | candidate | Lets a person, or their agent, see what it may do. |
| AGT-5 | List registered accounts with their grants | R | Linked owner | API, MCP | `GET /api/v1/agent-access/accounts` | v1 | `accounts.list` | Includes accounts with no grants. Requires grant administration. [Audit agent access](owner-people.md#audit-agent-access) |
| AGT-6 | Record and summarize Position Focus tool calls | C R | Runtime writes, operator reads | SQL | [Usage queries](../operations/mcp-tool-usage.md) | — | n/a | Best effort after dispatch. Owner auditing stays separate. |

## Sign-in approval

| ID | Operation | Op | Who | Path today | Route or command | API | MCP | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| APR-1 | List or check approved emails | R | Linked owner, operator | API, MCP, CLI | GET `/api/v1/approved-emails`, `/check` | v1 | `approvals.list`, `approvals.check` | Exact-email check before registration. |
| APR-2 | Approve an email for sign-in | C | Linked owner, operator | API, MCP, CLI | POST `/api/v1/approved-emails` | v1 | `approvals.add` | Approval can precede registration. |
| APR-3 | Revoke an email approval | D | Operator | CLI | `remove-approved-email` | wanted | wanted | Owner administration outside the first increment. |

## Departments and membership

| ID | Operation | Op | Who | Path today | Route or command | API | MCP | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| DEP-1 | Create a department | C | Linked owner | API and MCP | `POST /api/v1/departments` | v1 | `departments.create` | No initial lead. The first-department operator setup remains available. |
| DEP-2 | List departments or get one by ID | R | Linked owner | API and MCP | `GET /api/v1/departments`, `GET /api/v1/departments/{id}` | v1 | `departments.list`, `departments.get` | List defaults to active. Get returns status and revision. |
| DEP-3 | Rename, archive, restore or permanently delete a department | U D | Linked owner | API and MCP | `PATCH` or `DELETE /api/v1/departments/{id}` | v1 | `departments.rename`, `departments.archive`, `departments.restore`, `departments.delete` | Revision required. Archive before purge. [Contract](department-lifecycle.md) |
| DEP-4 | List a department's members | R | Career lead, own department | UI, MCP | `GET /api/department` | planned | `lead.findMembers` | Lead MCP matches active members by exact name or email. Cross-department owner list remains planned. |
| DEP-5 | Find a registered account | R | Linked owner, career lead | API, MCP, UI | GET `/api/v1/accounts?email=…` | v1 | `accounts.find` | Owner lookup includes membership, approval, suspension and, when grant administration is enabled, `agentAccess`. Career leads use the existing browser directory. |
| DEP-6 | Add a registered account as a member | C | Career lead, own department | UI | `POST /api/department/members` | planned | planned | Planned for owners across departments; career leads keep the UI. |
| DEP-7 | Read, assign or replace the career lead | R C U | Linked owner | API and MCP | GET, PUT `/api/v1/departments/{id}/career-lead`, POST to its `/replacement` | v1 | `careerLeads.get`, `careerLeads.assign`, `careerLeads.replace` | Revision and expected outgoing lead protect a handover. |
| DEP-8 | Demote the career lead | U | Linked owner | API and MCP | DELETE `/api/v1/departments/{id}/career-lead` | v1 | `careerLeads.demote` | Retains ordinary membership. |
| DEP-9 | End a membership | U | Operator | CLI | `remove-member USER_UUID` | wanted | wanted | Sets `deleted_at` and keeps history; refuses the career lead. Owner administration outside the first increment. |
| DEP-10 | Read department direction: mission, artwork and initiatives | R | Member | UI, MCP | `GET /api/department/direction` | — | `guide.get` | MCP returns mission (null if empty) and active initiatives with descriptions. Artwork stays in the UI. |
| DEP-11 | Change department direction | U | Career lead | UI | `PUT /api/department/direction` | — | — | |
| DEP-12 | Seed initiatives or update their descriptions | C U | Operator | SQL | `tools/database/seed-initiative-appearance.sql`, `tools/database/update-initiative-descriptions.sql` | — | — | Manual scripts described in the README. |
| DEP-13 | Verify owner lifecycle receipts and department purge | R | Trusted database operator, Jaco in production | Operator script | `node tools/database/verify-owner-audit.mjs <private-manifest.json>` | n/a | n/a | Reads receipts and departments in a read-only transaction. [Verification procedure](department-lifecycle.md#verify-on-staging-and-production) |
| DEP-14 | Expire owner audit receipts older than 90 days | D | Dedicated maintenance login | Scheduled job | `node dist/server/expire-owner-audit.js` | n/a | n/a | Runs monthly with EXECUTE on the fixed expiry function. [Monthly retention](department-lifecycle.md#monthly-retention) |

## Position focuses

| ID | Operation | Op | Who | Path today | Route or command | API | MCP | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FOC-1 | List own focuses | R | Member | UI, MCP | `GET /api/focuses`, `GET /api/coach/focuses` | — | `focuses.list` | Own work, behind `member-focus-mcp`. [Contract](member-focus-reads.md) |
| FOC-2 | Read one of own focuses | R | Member | UI, MCP | `GET /api/focuses/:id`, `GET /api/coach/focuses/:id` | — | `focuses.get` | Each section keeps `goals: string[]`. Optional `goalTargetDates` entries pair a zero-based goal position with its saved `targetDate` in every flag state. A JSON null records No target date. An absent entry is undecided. Flagged whole-focus writes accept `goalDateChanges` with destination section/goal and selected value, plus the member’s IANA `timeZone`. Retained dates are resolved from the saved version. |
| FOC-3 | Create a focus draft | C | Member | UI, MCP | `POST /api/focuses`, `POST /api/focuses/start`, `POST /api/coach/save` | — | `focuses.createDraft` | MCP takes title, period and a request UUID. Both focus grants and scopes required. With `focus-draft-defaults`, start accepts a v4 UUID request ID and browser time zone. Repeating the request returns the saved focus. |
| FOC-4 | Update own draft | U | Member | UI, MCP | `PUT /api/focuses/:id`, `POST /api/coach/save` | — | `focuses.updateDraft`, `focuses.cancelRemoval` | [MCP edits and full saves](member-focus-reads.md#draft-tool-contract) require the selected ID and version. Every removal requires confirmation after preview. The following status codes and maps describe browser writes. New duplicate SMART goal wording within an objective returns 400 on create or update, including coach saves. Stale or confirmed writes return 409. On a mixed draft, section replacements carry `targetMoves` mapping each dated source position to its new position or to null for removal. Identical sections allow a title or period edit without a map. Period edits preserve saved dates. New date choices must be today or later in the member’s time zone, independent of the focus period. |
| FOC-5 | Save or clear the guided-writing checkpoint | U D | Member | UI | `PUT` and `DELETE /api/coach/focuses/:id/progress` | — | — | Records where guided writing stopped. |
| FOC-6 | Get an AI coach suggestion | R | Member, `coach` flag | UI | `POST /api/coach/suggest` | — | — | Calls the coach provider and stores nothing. Goal suggestions accept today or later regardless of focus dates. Refinement may keep an elapsed deadline verified against the saved goal. Members can request a separate wording proposal for one goal with `coach-redesign` and `objective-ideas` enabled. Members' own agents can guide from FOC-2, DEP-10 and GDE-1. |
| FOC-7 | List a member's focuses | R | Career lead | UI, MCP | `GET /api/department/members/:memberId/focuses`, `GET /api/coach/focuses?view=lead` | — | `lead.listFocuses` | MCP requires `leadRead`. Latest submitted title, period, status, ID and submitted versions per focus. |
| FOC-8 | Read a member's focus | R | Career lead | UI, MCP | `GET /api/department/members/:memberId/focuses/:id` | — | `lead.getFocus` | MCP requires `leadRead`. One immutable submitted version by member, focus and version. Indicates newer unsent changes without exposing them. No acknowledgement. |
| FOC-9 | Confirm a member's focus | U | Career lead | UI | `POST /api/department/members/:memberId/focuses/:id/confirm`, `POST /api/coach/focuses/:id/confirm` | — | — | Confirmation locks the agreement. |
| FOC-10 | Append a SMART goal with a date choice | C | Member, `smart-goal-target-date` flag | UI | `POST /api/focuses/:id/sections/:section/goals` | — | — | Supply the saved version, text and `targetDate` (YYYY-MM-DD or explicit null). Newly selected dates are today or later in the supplied IANA time zone, independent of the focus period. Older clients omitting the zone must pick a day current even at UTC+14. Repeated wording under the same objective returns 400, ignoring case and extra whitespace. Returns the updated focus (201). |
| FOC-11 | Edit a SMART goal and its date choice | U | Member, `smart-goal-target-date` flag | UI | `PATCH /api/focuses/:id/sections/:section/goals/:goal` | — | — | Supply the saved version and text, targetDate or both. New date choices follow FOC-10. An unchanged or omitted targetDate preserves the saved choice even after that day. An edited legacy goal needs a choice. Positions are zero-based. Changing a goal to match a sibling returns 400. Changing only its date is supported. Returns the updated focus (200). |
| FOC-12 | Suggest objective ideas from recent weekly goals | R | Active member with `objective-ideas` and `coach` | UI | `GET /api/weekly-lookback/availability` (history present), `POST /api/weekly-lookback/directions` | — | — | On request, compares the member’s latest plans from the current and three preceding weeks in their active department with their existing objectives. Sources stay in the member’s picker. Choosing an idea fills the draft. |
| FOC-13 | Clear Judy’s QA position focuses and related reviews | D | Staging workflow operator | GitHub Actions | [QA staging](../operations/qa-staging.md) `clear-judy-focuses` | — | n/a | Existing QA member only. Leaves weekly plans unchanged. |

## Review and discussion

| ID | Operation | Op | Who | Path today | Route or command | API | MCP | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| REV-1 | Request a review, with an optional note | C | Member | UI, MCP | `POST /api/coach/focuses/:id/request` | — | `focuses.requestReview` | Own saved version only. Requires focus read and review request consent and grants behind `member-focus-mcp` and `member-send-mcp`. [Send contract](member-focus-reads.md#send-for-review) |
| REV-2 | Add a review note | C | Focus owner or current career lead | UI, MCP | `POST /api/coach/focuses/:id/notes` | — | `discussion.postNote` | Same permissions as REV-7. MCP requires the latest request ID, submitted version and a fresh key per note. Retry unchanged. Confirmation locks posting. |
| REV-3 | Remove a review note | U | Note author | UI | `DELETE /api/coach/focuses/:id/notes/:note` | — | — | Marks the note deleted and keeps the record. |
| REV-4 | Mark review notes read | C | Member or career lead | UI | `POST /api/coach/focuses/:id/read` | — | — | |
| REV-5 | Read unread review activity | R | Member or career lead, `review-activity` flag | UI | `GET /api/review-activity` | — | — | |
| REV-6 | Mark a review request seen | C | Career lead, `review-activity` flag | UI | `POST /api/coach/focuses/:id/request-read` | — | — | |
| REV-7 | Read a submitted version and its review notes | R | Focus owner or current career lead | UI, MCP | `GET /api/coach/focuses/:id` | — | `discussion.get` | [MCP](member-focus-reads.md#exchange-notes) requires role-specific read access plus `review-discussion-mcp`, `reviewDiscussion` and `lantern:review:discuss`. One submitted snapshot and its attributed notes per call. No acknowledgement. |

## Progress on confirmed focuses

| ID | Operation | Op | Who | Path today | Route or command | API | MCP | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PRG-1 | Read own focus progress | R | Member, `focus-progress` flag | UI | `GET /api/focuses/:id/progress` | — | candidate | Part of members' own focus work. |
| PRG-2 | Read a member's focus progress | R | Career lead, `focus-progress` flag | UI | `GET /api/department/members/:memberId/focuses/:id/progress` | — | — | |
| PRG-3 | Save a progress status or note | C U | Member, `focus-progress` flag | UI | `PUT /api/focuses/:id/progress-entry`, `POST /api/focuses/:id/progress-fence` | — | candidate | The fence settles an uncertain save; see [#242](https://github.com/JesusFilm/lantern/issues/242). |
| PRG-4 | Report a progress-save diagnostic | C | Member's browser, `focus-progress` flag and active membership | UI | `POST /api/progress-diagnostics` | — | n/a | Writes a privacy-preserving log event; stores no data. |

## Weekly work

| ID | Operation | Op | Who | Path today | Route or command | API | MCP | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WK-1 | List the weeks with own plans or updates | R | Member | UI | `GET /api/weeks` | — | wanted | |
| WK-2 | Read own week: plans, plan history and daily updates | R | Member | UI | `GET /api/weeks/:week` | — | wanted | **Copy last week's goals** reuses WK-2 and WK-3. |
| WK-3 | Save weekly goals with links and visibility | C | Member | UI | `POST /api/weeks/:week/plans` | — | wanted | Each save adds a plan version. Repeating a save already stored as the next version returns it without adding another. Focus targets and visibility have flags: `weekly-focus-links`, `weekly-goal-privacy`. |
| WK-4 | Save an update and goal statuses with legacy autosave publication | C U | Member, `weekly-publishing` off | UI | `POST /api/weeks/:week/updates` | — | wanted | Keeps one displayed entry per day; rejected while explicit publishing is enabled. |
| WK-5 | Read weekly work linked to a focus | R | Member or career lead, `weekly-focus-links` flag | UI | `GET /api/focuses/:id/weekly-work` | — | candidate | |
| WK-6 | Read the department's latest updates for a week or dated TV snapshots | R | Active member; integration | UI, Integration | `GET /api/team-updates`; `GET /api/v1/team-updates` | v1 | wanted | The session route accepts a Monday `week` and shows each member’s latest update within that week, sorted by latest save; the public route retains exact-date `date` snapshots and takes a team API token. MCP will use the member's own JFP One sign-in. |
| WK-7 | Read a teammate's GitHub picture | R | Active member; integration | UI, Integration | `GET /api/github-avatars/:username`; `GET /api/v1/github-avatars/:username` | v1 | — | Cached on Lantern's disk. |
| WK-8 | Save a private daily-update draft | C U | Member, `weekly-publishing` flag | UI | `POST /api/weeks/:week/drafts` | — | wanted | Text and statuses autosave privately. Earlier-date retries preserve input after rollover; future dates are rejected. |
| WK-9 | Publish a saved daily-update draft | C U | Member, `weekly-publishing` flag | UI | `POST /api/weeks/:week/publish` | — | wanted | Only today's latest nonempty draft can be published. First publication fixes the member’s local date, daily place and points; later updates preserve the award. |
| WK-10 | Read the daily podium and daily/weekly points | R | Active member; integration, `weekly-publishing` flag | UI, Integration | `GET /api/team-points`; `GET /api/v1/team-points` | v1 | wanted | Optional `date` defaults to today in Pacific/Auckland. Department-scoped; bearer access also requires `team-api`. Weekly API totals include Monday–Sunday. `nextPlace` includes retained awards from ended memberships; callers must not infer available places from the active podium alone. |
| WK-11 | Deliver scheduled Slack reminders and a daily team digest | R | Operator-configured integration, department-scoped team API credential | Integration | `python3 tools/notifications/worker.py` | Uses WK-6 | — | Independent worker; delivery modes `off`, `engineer`, `team`. AI receives only exact-date daily messages. No update-writing authority. See [pilot operations](../../tools/notifications/README.md). |

| WK-12 | Read and save own Slack schedule | R U | Active admitted member, `slack-updates` flag | UI | `GET/PUT /api/slack/preferences` | — | wanted | Server-resolved identity; timezone controls reminder hours and daily update date. Account saves changes automatically. Manual selections require at least one Monday–Friday workday. Imported payroll selects the current Auckland week, labels its source and disables workday edits server-side and in Account; timezone remains editable. Personal reminders cannot be disabled. |
| WK-13 | Read and configure the department bot | R U | Configured owner with active membership, `slack-updates` flag | UI | `GET/PUT /api/slack/bot` | — | wanted | Paused, engineer and team delivery; active engineer and channel selection. Delivery cannot be enabled without a configured Slack connection. |
| WK-14 | Send a private bot test | C | Configured owner with active membership, `slack-updates` flag | UI | `POST /api/slack/bot/test` | — | wanted | Empty body only; automatically resolves the owner’s Slack account. Durable dated receipts prevent repeat sends. |
| WK-15 | Schedule production reminders and interval digests | R C | Application scheduler, `slack-updates` flag | Integration | `createSlackBot().tick()` | — | — | PostgreSQL delivery receipts distinguish confirmed rate-limit retry from uncertain sends. Oversized source intervals use bounded, validated model batches. Digest selects published bodies since the previous successful cutoff, across personal dates; no goals or private drafts. Startup uses private Slack and dedicated model credentials. The independent pilot timer is retired. |
| WK-16 | Manage own goals and post an update from Slack | C U | Signed Slack request; automatically linked active admitted member, `slack-updates` flag | Integration | `POST /integrations/slack/commands`; `POST /integrations/slack/actions` | — | — | `/lantern` or a reminder action opens a private author/date-bound form and can link an exact verified email even while delivery is paused. The form shows a readable local date, reviewed encouragement, update input and per-goal statuses. Native child modals create/edit goal text, details and flagged visibility; saves immediately append a plan version and refresh the parent with stable input IDs. Goal IDs and append-only versions provide safe retry receipts; nonce version advances atomically. Existing links, completion and focus snapshots are preserved. Update text and goal details accept up to 3,000 characters; longer saved content stays read-only without truncation. Shared weekly operations preserve history, privacy, points and stale-write checks. Publication and replay receipt commit atomically. |
| WK-17 | Assess weekly goals and deliver private outcome guidance | R C | Explicit member allowlist, active admitted membership, slack-updates flag | Integration | `createSlackBot().tick()` | — | — | Five-minute quiet period; team-visible unfinished goals only. Up to two questions per goal, five per message. Silent assessments and content hashes persist in delivery receipts; validated per-goal questions persist privately in weekly_goal_assessments. No new inference credential. |
| WK-18 | Import verified pilot mappings, schedules and sent receipts | C | Scoped operator/admin connection and configured active department owner | Operator | `npm run access:ops -- import-slack-pilot PRIVATE_JSON` | — | — | Private reviewed input; no credentials. Refuses conflicts and unresolved delivery; preserves existing preferences and leaves delivery paused. |
| WK-19 | Read own weekly outcome questions | R | Session identity, active membership, pilot allowlist, weekly-goal-guidance and slack-updates flags | UI | `GET /api/weeks/:week/goal-guidance` | — | wanted | Owner-only structured questions for current team-visible unfinished wording; no inference on read. Department-scoped fingerprints suppress stale content; at most five questions. No peer, lead or team API exposure. |
| WK-20 | Export recent and historical weekly goals for personal discovery | R | Authorized read-only database operator | SQL console | [Personal weekly export](../../tools/weekly-history-prototype/export-my-weekly-goals.sql) | — | — | Takes one sign-in email, requires a single active membership and returns goals and matching posted statuses from that department. Treat the result as private. |
| WK-21 | Read an explicitly configured public Slack channel for the TV | R | Department-scoped team API credential, `team-api` flag, operator channel mapping | Integration | `GET /api/v1/team-slack-messages` | v1 | — | Existing bot; current Auckland week, newest 100 messages, 60-second in-memory snapshot. No caller-selected channel, replies, attachments, bot messages or private-channel reads. Active same-department Slack mappings identify authors; other authors stay anonymous. No Slack token or raw user IDs cross the API. |
| WK-22 | Clear Judy’s recent QA weekly goals | C | Staging workflow operator | GitHub Actions | [QA staging](../operations/qa-staging.md) `clear-judy-recent-goals` | — | n/a | Append empty plan revisions for nonempty weeks in the four-week suggestion window. |

## What’s New

| ID | Operation | Op | Who | Path today | Route or command | API | MCP | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WN-1 | Read published announcements | R | Active member | UI | `GET /whats-new`, `GET /whats-new.json` | — | — | [Session-only feed v1](whats-new.md), identical across departments. Monthly timeline shows full features and improvements. Direct links resolve all published types. |
| WN-2 | Read a published screenshot | R | Active member | UI | `GET /whats-new/images/<id>/<filename>` | — | — | Rechecks access and the entry’s image list on each request |

## Department changelog

[What’s New](whats-new.md) replaces the department Changelog for product announcements. Operations CHG-1 through CHG-7 are retired. The former `/api/changelog` routes return 404. Read announcements through WN-1 and WN-2 above. Engineers [publish through a content PR](../development/whats-new.md).

## Imported availability

| ID | Operation | Op | Who | Path today | Route or command | API | MCP | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AVL-1 | Read dated department availability | R | Active member; integration uses department-scoped Team API token. `team-availability`, plus `team-api` for bearer reads | UI, integration | `GET /api/team-availability?date=YYYY-MM-DD`, `GET /api/v1/team-availability?date=YYYY-MM-DD` | v1 | candidate | Dashboard omits external identity and record IDs. Full-day leave groups across scheduled days off, retaining source intervals and freshness. Dated workdays use payroll or saved manual selections. Missing or stale payroll is unknown. |
| AVL-2 | Inspect own imported records and provenance | R | Active member, `team-availability` | UI | `GET /api/my-availability` | — | candidate | No member or department selector. Latest complete snapshot per source with the same leave grouping and evidence as AVL-1. |
| AVL-3 | Read import settings and connect source identities | R C | Career lead, `team-availability` | Agent setup | `GET /api/availability-settings`, `PUT /api/availability-mappings` | — | candidate | Explicit one-to-one source identities; no display-name guessing. |
| AVL-4 | Issue, list and revoke availability import credentials | C R U | Career lead, `team-availability` | Agent setup | `GET/POST /api/availability-tokens`, `DELETE /api/availability-tokens/:id` | — | — | Separate 90-day token, digest only; no authority granted by read-only Team API tokens. |
| AVL-5 | Import a complete availability snapshot | C | Department-scoped import token sponsored by an approved active member, `team-availability` | Integration | `POST /api/v1/availability-imports` | v1 | — | Operator provisioning needs no browser session; web issuance remains career-lead-only. Atomic append-only snapshots, explicit coverage, replay detection and source reconciliation; dated payroll work schedules remain separate from leave. |
| AVL-6 | Collect payroll, normalize availability and publish snapshots | R C | Operator-configured local collector | Integration | `node tools/availability/normalize.ts`, `node tools/availability/publish.ts`, `node tools/availability/scheduled_payroll.ts` | Uses AVL-5 | — | Read-only at source; private local keyring configuration. Payroll collects dated working hours independently of leave; verify installed release and environment activation. |
| AVL-7 | Publish payroll leave to the team calendar | C U D | Existing Codex work Calendar connection and verified payroll/member mappings | Integration | `node tools/availability/calendar_caller.ts --link-id <APPROVED_WORK_LINK_ID> --calendar-id <APPROVED_TEAM_CALENDAR_ID>`; [versioned automation relay](../../tools/availability/calendar-caller-automation.md); helper session also available for diagnosis | Google Calendar | — | Fixed JF Solutions Team destination. Caller owns the held payroll-worker lock, checked observation/session authority, exact-marker all-date pagination, per-action authorization and required read-back. Unchanged verified export/mappings, complete pages and bounded cancellations. Unevaluable managed bounds stop verification. Rollback retains a marker-aware reader checked with `check-reader --reader`. Manual events remain independent. No new Google credential, Lantern route or Team API write authority. |

## Team API tokens

| ID | Operation | Op | Who | Path today | Route or command | API | MCP | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TOK-1 | List own team API tokens | R | Member, `team-api` flag | UI | `GET /api/team-api-tokens` | — | — | A bearer credential cannot manage tokens ([ADR 0020](../adrs/0020-team-api-bearer-tokens.md)). |
| TOK-2 | Create a team API token | C | Member, `team-api` flag | UI | `POST /api/team-api-tokens` | — | — | Shown once; Lantern stores only a digest. |
| TOK-3 | Revoke a team API token | U | Member, `team-api` flag | UI | `DELETE /api/team-api-tokens/:id` | — | — | Marks the token revoked. |

## GitHub integration

| ID | Operation | Op | Who | Path today | Route or command | API | MCP | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| GH-1 | Read the GitHub connection status | R | Member | UI | `GET /api/integrations/github` | — | — | |
| GH-2 | List repositories and search repositories, projects and issues for work links | R | Member | UI | `GET /api/integrations/github/repositories`, `GET /api/integrations/github/search` | — | candidate | Would let an agent add links to weekly goals (WK-3). Needs a team connection. |
| GH-3 | Connect the team GitHub installation | C | Career lead; the administrator registers the app | UI | `GET /auth/github/connect`, `/auth/github/admin/create`, `/auth/github/app/callback`, `/auth/github/app/setup` | — | n/a | Browser redirect flow, currently available only with explicitly configured local access. |

## Guide and configuration

| ID | Operation | Op | Who | Path today | Route or command | API | MCP | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| GDE-1 | Read the Guide | R | Member | UI, MCP | Workspace lessons, `GET /api/guide` | — | `guide.get` | MCP shares the live workspace’s Start here writing advice, objective types and SMART lessons. Separate Guide grant and `lantern:guide:read` required for GDE-1 and DEP-10. |
| CFG-1 | Read feature flag states | R | Owner with active membership | UI | `GET /ops/feature-flags` | — | — | |
| CFG-2 | Change flags, the owner email or provider settings | U | Operator | Config | `LANTERN_FEATURES`, `LANTERN_FLAG_OWNER_EMAIL` and other Railway variables | — | n/a | Deployment configuration. |
| OBS-1 | Report a first-party browser exception | C | Signed-in participant | UI | `POST /api/diagnostics/browser-error` | — | n/a | Bodyless, same-origin, rate-limited diagnostic signal when application logging is enabled. See [ADR 0025](../adrs/0025-application-logging.md). |

## Outside the inventory

Schema and deployment tooling (`db:bootstrap`, `db:migrate`, `db:transition`, `db:verify`, `db:rehearse:local`) and `GET /health` manage the database and runtime rather than Lantern's records. They follow [Releasing](../operations/releasing.md) and are not API or MCP candidates.
