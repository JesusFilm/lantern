# Lantern

Lantern helps team members prepare a position focus and agree it with their career lead. The product centers on a useful conversation supported by a clear, persistent document.

## Business rules

[What’s New in Lantern](rules/whats-new.md) replaces the department Changelog for sharing product updates. Signed-in active members across departments see the same announcements at `/whats-new`. Members can open **What’s new** at the bottom of the sidebar, above the collapse control, or in the phone menu. The link remains available with sidebar collapse disabled. It has no rollout flag. Engineers choose when to publish illustrated updates through a content PR.

The [review, confirmation and cycle rules](rules/review-and-confirmation.md) define current intent, exceptions and open decisions for that area. Other areas remain described below until migrated.

## Product behavior

- The application uses a geometric Lantern mark and labelled navigation icons. With `sidebar-collapse` enabled, members can collapse the desktop sidebar to an icon rail using the control above their profile at the bottom. With the same flag enabled, phones show a top-right three-bar button that opens a sliding menu panel. Selecting a destination, closing the panel, tapping outside it or pressing Escape dismisses it; keyboard focus returns to the menu button. Desktop icons stay anchored while labels fade out before the rail narrows; on expansion the labels fade in after the rail widens. Animations respect reduced-motion preferences. Destinations retain accessible names and hover labels. The choice is stored in the current browser, survives navigation and reload, and defaults to expanded when browser storage is cleared or unavailable. Storage failures do not prevent toggling for the current page. This preference does not change access or account data. The flag is enabled by default in local/stage and hidden by default in production.

- Guide → Example expands Single Example and Engineering Example as nested choices on desktop and phones, using the same submenu selection styling as other guide topics. The reading panel has no duplicate example toggle buttons.
- Guide includes a Procedures topic using the existing nested topic navigation: The year and Agree a focus. The year shows two six-month cycles with progress check-ins and end-cycle reviews. Agree a focus illustrates drafting, requesting review, discussing and agreeing, and confirmation. Confirmed content stays locked; mid-cycle amendment versus replacement and accidental-lock recovery remain undecided. These screens do not provide scheduling, automatic carryover, amendment or renewal tooling. The existing writing topics remain available.

- Position focuses is the member authoring destination for position-focus documents. Add objective offers Write myself or Guide with AI when inference is available. The choice covers one objective and its nested SMART goals. Existing objectives offer explicit manual editing or AI guidance; individual goal Add/Edit actions are compact manual shortcuts with parent context.
- With `smart-goal-target-date` enabled, every SMART goal editor starts new goals with a blank Target date. Saving new or changed wording requires a target date or an explicit **No target date**. Members can choose today in their local time zone or any future date, including dates before the position focus starts or after it ends. Previously saved dates can stay in place after they pass. Unchanged older goals can stay undecided. Review requests mention undecided goals and can proceed. Readers and review snapshots distinguish a selected date, an explicit opt-out and a missing choice. Dates in existing wording remain intact. The focus section’s optional `goalTargetDates` stores the goal index and either a date or JSON null. A missing entry means the member has yet to choose. A rejected save retains the inputs. With the flag enabled, guided drafts carry the chosen date alongside editable action wording through planning, refinement, manual continuation and Check objective.
- Within each objective, new and edited SMART goals must have distinct wording. The comparison ignores capitalization, leading and trailing whitespace, and repeated whitespace. Changing the target date does not make repeated wording distinct. The comparison also recognizes the “By 1 December 2026, …” date prefix on previously guided wording. Dates elsewhere in the action remain part of its wording. The same wording can appear under another objective. Existing duplicates remain readable and can be corrected or removed.
- A saved target date stays with its goal through objective edits and reordering. Changing the focus period leaves its goal dates intact. Review requests freeze the dates alongside the wording. Changing only a date requires a fresh request before confirmation.
- A blank editable focus opens with its title, period, status, metadata edit and one Add objective action. This applies to new and reopened drafts regardless of other focuses. After the first saved objective the document offers Review & discussion and adding another objective. Existing review history stays accessible if every objective is removed. The objective editor explains draft visibility before saving. The linked weekly work panel appears for visible links or a recoverable load error.
- With `focus-draft-defaults` enabled, **New position focus** and **Start my draft** open a saved draft with an editable numbered title and current half-year period. See [RC-17](rules/review-and-confirmation.md#rc-17-members-start-their-own-drafts-with-editable-defaults) for the interim decision.
- The metadata form used by Edit title & dates and manual creation needs a document title and an end date of today or later. A blank or whitespace-only title shows "Enter a document title." beside the title field, and an end date before today shows "Choose an end date of today or later." beside the end date; today is valid and the field is marked invalid and focused. The server gives the same messages. It checks the end date only when a focus is created or its end date changes, reading today as the earliest calendar date in effect anywhere (UTC-12), so a focus whose period has ended keeps its dates and stays editable.
- Removing an objective or goal asks first. The dialog quotes the objective or goal (shortened to about 120 characters, with the full text kept for screen readers) and its Remove button is red; Remove image in the banner image dialog is red too. The mission editor places its image help text under the banner preview. While a focus, objective, goal or department dialog is open, the page behind it does not scroll. "Loading initiatives…" appears only when loading takes longer than 600 ms.
- Both methods edit the same pending objective. Manual authoring has only fields, type information and initiative choices; the Guide holds writing explanations. Guided authoring moves through Your work → Objective → SMART goals → Check objective using Back/Next and a cancellable loading overlay that retains the screen. A coach question keeps highlighted the step it was asked on: SMART goals for goal questions, Objective for questions about the draft and Your work for questions about the member's work. Existing guidance first asks what the member wants to improve; skipping the optional question continues to goals. Existing wording is never regenerated merely by entering guidance. On Objective, Next requires an initiative or Other; the message appears directly below the Strategic initiatives box, which is marked invalid and receives focus (saving an objective without a selection does the same, in either method); correcting the selection clears the validation message immediately and retains entered work, answers, wording, type and goals. A member can switch methods without losing content.
- With `objective-ideas` and the coach available, **Suggest objectives** is optional in both writing methods. When the member has no weekly goals in the current and three preceding weeks, the action stays visible and disabled. Its info control explains why on hover or keyboard focus on desktop and expands inline on tap on mobile. Each idea can show its rationale and dated weekly goals in one expansion. When at least two distinct suggestions each have evidence from multiple weeks, the picker shows those recurring choices. With fewer recurring choices, it can also show ideas drawn from one week. Suggestions use the member’s recent work in their active department, including Only me goals. A member can edit the proposed wording before saving. The supporting weekly history stays private.
- With `coach-redesign` also available, guided authoring shows the current step number and name. A member can select a goal or write their own, preview an AI refinement next to that goal, and accept the wording or keep the original. **Review & save** shows the objective, its alignment and SMART goals together. **Save draft** saves that objective to the focus.
- Save objective persists that objective and its goals once, directly to the position focus. It preserves unrelated objectives, goals, types and alignment. Partial objectives are saveable; unfinished goal plans cannot be silently omitted. Cancel, sidebar navigation and closing or reloading the page warn only when the member has entered or changed something; the untouched Add objective choice and empty SMART goal rows they have added but not written in are not changes. Confirming the warning leaves for the chosen page and closes the editor. No separate suggestion acceptance, progress-save, resume or coaching-discard controls are shown.
- Contribution, Personal development (optional) and Leadership assignment (optional) labels appear consistently in authoring and member/career-lead reading. Draft types are editable without changing wording, goals or initiative choices. AI recommendations are labelled for member confirmation; type help opens on hover, keyboard focus or tap without shifting the form. Guide → Objectives compares one workshop across the three types. For personal development, the member identifies a skill and how applying it at work could benefit the team, organisation or mission, directly or indirectly. All types retain the same optional initiative selection rules.
- Existing private checkpoints are retained without an Earlier working notes interface. The authoring UI creates no separate saved coaching sessions. Confirmation retains its existing checkpoint cleanup behavior.
- Members open Review & discussion with their existing focus in a read-only review mode: title/date, objective and SMART goal editing, adding, removing and AI actions are absent. Notes and review requests remain available; Position focuses is the single return action, with an unsaved-note guard. Reopening a draft from the list restores authoring. Career leads review the submitted snapshot with the same objective cards and nested numbered goals. Check objective concerns only the pending objective and its goals. A saved focus needs a Contribution objective with at least one goal to request review or be confirmed; development-only drafts remain saveable.
- For members and career leads working on their own draft, the open review-request form stays visible when sending is unavailable. The optional note is disabled whenever Send request is disabled. A visible reason sits beside Send on desktop and above it on phones, and describes both controls to assistive technology. Missing Contribution content, sending, stale versions and already-requested versions explain how to proceed. If confirmation happens while the form remains open, it shows a locked-state explanation and preserves unsent text. Reopening a confirmed focus shows its retained discussion, when present, without a request form; see [RC-15](rules/review-and-confirmation.md#rc-15-explain-unavailable-review-and-confirmation-actions) for the source ambiguity. Saving a Contribution objective with at least one SMART goal restores readiness; sending still requires an explicit action. Notes remain optional, and a failed request retains the entered note for recovery. When a retained note is blocked and no send is in progress, Copy unsent note exposes a read-only, keyboard-selectable copy.
- Review requests preserve immutable saved snapshots. The lead's review-request view shows changes and notes, and members see the retained discussion beneath confirmed objectives. The browser indicates new replies and acknowledges them when displayed. Eligibility, version, notes and locking rules are in [RC-01–RC-11](rules/review-and-confirmation.md).
- With `coach-redesign` enabled alongside `coach`, the authoring header labels the current method and makes the alternative an explicit Switch action. Guidance first asks for Contribution, Personal development, Leadership or Not sure. It uses the member's described work and role, the saved department mission and initiative descriptions, and the selected type's lens. Type recommendations offer an explicit switch without preselecting it. A personal interest can support development when the member explains its professional use; the coach asks when that connection is unclear.
- The redesigned coach can ask a focused question or show a concern in a labelled AI coach feedback panel during exploration, objective refinement, goal ideas or goal wording. On an objective draft, the coach can assess three Guide-based elements: the contribution, who benefits and how, and connection to mission (or to work for development and leadership). The three checks distinguish met, needs attention and uncertainty; missing or invalid assessments never imply approval. Editing the wording or type marks earlier checks stale, and members can recheck without rewriting. The coach uses only the mission configured by the career lead; when it is empty, Contribution alignment is uncertain. An implied fit does not require mission text to be repeated. The checks assess only the wording on screen; details from earlier answers count once they appear in it. After the member answers a question, the coach drafts from the answer rather than showing the original wording, unless the answers give nothing usable. Answering feedback never starts a chain of questions; remaining gaps appear as feedback beside the draft. At the goal step, a member who cannot say how success will be shown still gets an editable goal: the coach drafts from their action, or Lantern uses the action and selected date, with the gap as feedback. Empty goal ideas are requested once more before the feedback is shown. When a response lacks checks, the server requests them automatically and retries once; a failed check preserves the draft and leaves a manual check available. Once every check is met, optional refinements are left for SMART goals. The coach never invents a role, beneficiary or outcome, nor replaces an intent that does not fit with a different objective. A first Contribution draft must name who benefits in the member's own words; otherwise the coach asks who benefits instead of drafting. Members can respond to feedback and ask the coach to update their current wording, or continue without answering. Failed requests retain their draft and response. The coach drafts early when intent is clear and asks concrete questions about material gaps. After one initial follow-up, if it still cannot draft, the member can edit their own wording with the remaining question shown. A discovery objective labels what remains unknown rather than inventing facts or agreements. The coach applies the objective and SMART goal principles from the Guide without treating worked examples as member facts. Member role-type configuration remains follow-up work in [#102](https://github.com/JesusFilm/lantern/issues/102); role is currently supplied in the member's description, never inferred from an access role.
- In the redesigned flow, entering SMART goals with no existing goals requests possible actions immediately. Selecting an idea opens an editable action and date. With structured goal dates disabled, guided target dates default to the focus end, or today if it has passed. Members can choose today or any future date regardless of the focus period. The server checks the date and adds it to the generated goal itself, so a model cannot substitute a different deadline. The action that follows the date starts with a lower-case letter when its first word is an ordinary capitalised word; "I", acronyms and names such as "GitHub" keep their capitals. When the coach wrote its own deadline before the action, the coach's capitalisation is kept. Write myself builds the same wording when a planned action and date become a goal. Check objective displays the pending objective and goals without another model call. Members can edit a suggested objective, or go back and request another suggestion. Ordinary Back and Next preserve edits; an explicit retry requests a new draft from their original context. Existing objectives can still be brought into guidance using the Guide. Missing goals produce a visible warning but do not block saving. A failed coach call keeps the draft and offers retry or manual continuation. Coaching receives the complete current goals up to a 128,000-character context limit; larger contexts receive an explicit message to shorten the input or continue manually, without truncating or changing the draft. With `coach-redesign` off, the existing coaching flow remains available; the new review stage is hidden. The flag is on by default locally and on staging, off in production.
- Coaching uses Qwen with automatic OpenRouter/Gemini fallback, validated bounded responses, cancellation and a manual continuation path. Enabled hosting requires both provider keys. Additional repository/project context and email notifications are deferred. See [coaching operations](operations/coaching.md).

- Members create and edit their own titled, dated focuses with objectives and SMART goals. Empty and partial drafts are valid. Objectives can include Personal Development and Leadership types.
- The optional Guide starts with the draft → request review → review and agreement → confirmation process, using a responsive refinement-loop diagram instead of a repeated written walkthrough, with brief initiative-selection guidance, saved-draft visibility and confirmation locking. Separate lessons explain objectives and SMART goals. A simple onboarding example and an illustrative engineering example each show one objective and two goals with illustrative initiative badges using the team’s established icons and colours; their targets do not impose a template or cadence. The empty first-focus screen links to this introduction.
- Focuses open in a compact reading view. Objectives use a dedicated editing page; metadata and quick goal edits use compact dialogs. Writing guidance lives in the Guide, separate from the explicit AI-guided method. The Contribution objective remains `normal` in storage; Personal development and Leadership objectives are explicitly optional. Phone objective writing uses the page scroll; compact dialogs have one scrolling content region and stable Save and Cancel actions.
- Within Position Focuses, browser Back/Forward retains a pending editor and its input against the original document/version. Save writes that source and opens the saved document; Cancel reveals the navigation destination. Failed or stale saves retain input. Leaving Position Focuses or reloading the page ends the in-memory edit.
- Confirmed focuses offer Focus and Progress & notes views. The member can set or clear In progress, Achieved or Needs attention and edit one note per objective or SMART goal in a single dialog. An unset status has no badge; the action reads Add note when both fields are empty and Edit progress otherwise. Statuses also appear beside the relevant item in the Focus view. Career leads can read progress for current members in their department, but only the focus owner can write it. Progress is unavailable on drafts and is separate from locked focus content and review discussion notes. Failed saves retain the member's input. After an uncertain save, Lantern retries the same entry using its original revisions, then checks saved progress. A matching entry appears as saved; differing progress keeps the edit for explicit review without attributing it to another window. During a continuing outage the edit remains available. Cancel invalidates the original revision without resubmitting an unsent edit, and keeps progress unavailable until that operation or a newer save is confirmed; a note already saved remains saved. An unresolved save survives in-app navigation, and the browser warns before reload or closing while that save remains unresolved.
- Career leads browse current department members and their focuses. Confirmation records who confirmed and when; cancellation and failed or stale attempts leave the focus unchanged by that attempt, with a clear message. Self-facing guidance, note labels and confirmation copy must not imply two people participated. See [review and confirmation rules](rules/review-and-confirmation.md).
- Account offers Light, Dark and System appearance. The choice is stored in the current browser; clearing browser storage returns it to System, which follows the device setting.
- Account display names persist. Career leads can add eligible registered users to their department. Rejoining former members is not currently supported.
- A career lead configures the organizational mission and strategic initiatives in Department → Mission & initiatives. Saves persist the department's configuration atomically and reject concurrent stale edits. An empty mission hides the banner; hosted departments are not automatically seeded.
- Position Focuses shows a configured mission in an always-visible editorial card, with no hide control or remembered visibility preference. The card includes the selected geometric Jesus illustration, mirrored horizontally, to the right of the mission text on desktop and below it on narrow screens. Department settings use a preview-first mission editor: a live banner sits above the mission statement, with Change image on the artwork. A blank mission hides the banner but leaves the image chooser available. Career leads can choose a PNG, JPEG or WebP, restore the default geometric illustration, or remove the artwork. The whole image fits without cropping or stretching; only the bundled default is mirrored. Image edits remain pending until Save changes and can be cancelled with other mission edits. Images persist per department with the same ownership, concurrent-edit protection and atomic save as mission text. The browser accepts files up to 10 MB and 16 million pixels and resizes them; the server validates and re-encodes bounded raster data before storage. The Position Focuses heading has no explanatory subtitle.
- The objective dialog presents initiative checkboxes beneath the objective, without search or a selected-chip field. Members can choose several active initiatives, or **Other — none of these apply**, which excludes named initiatives. Unselected initiatives remain valid in partial drafts. Objective selections persist with the focus and are visible to its member and career lead.
- Initiatives can be renamed, archived, or restored. Archived initiatives disappear from new choices; existing selections remain. Saved objectives snapshot initiative names, so later configuration edits cannot rewrite confirmed focus history. The mission provides context outside objective authoring rather than a required alignment field.
- Initiative add/edit dialogs include an optional plain-text description directly below the name, limited to 500 characters. The lead explains what the initiative means and why it matters; descriptions persist with the department configuration through the existing Save changes flow. Existing initiatives without descriptions remain valid.
- Guide includes Strategic initiatives alongside Objectives, SMART goals and Example. Selecting the topic expands active initiative names and their configured identities beneath it, using the existing nested lesson navigation. Selecting an initiative displays its name, color, icon and current description in the main reading panel. Missing descriptions, no active initiatives and failed reads have explicit states; failed reads can be retried. On phones, initiative navigation expands vertically so names remain readable. Descriptions are current department guidance, not part of saved objective snapshots or confirmed focus history.
- Department → Mission & initiatives ends its initiative table with a fixed grey Other identity. This is the existing alignment fallback, not a configured initiative: it has no status or actions and is not stored in the initiatives array. The previous multiple-selection and Other/archive explanatory paragraphs are omitted; configured initiatives retain Active/Archived status and Edit/Archive/Restore actions.
- Initiative add/edit dialogs offer a quick palette of twelve predefined SVG icons and eight distinct preset colors (red, orange, yellow, green, blue, purple, pink and slate). There is no SVG upload or custom color picker; new appearance writes are restricted to the presets. Previously saved custom appearances can be retained unchanged or replaced with presets. The list, objective choices and saved alignment badges show the configured identity alongside its name. Appearance is optional for existing initiatives and can be cleared. Newly saved objectives snapshot appearance from department configuration alongside names; confirmed documents and old documents without appearance are not rewritten. Dialog updates remain pending until the department panel's Save changes action succeeds.
- The optional post-deployment [initiative setup script](../tools/database/seed-initiative-appearance.sql) adds the four agreed initiatives and their approved descriptions if missing and assigns pink/heart, blue/light bulb, green/sprout and yellow/people, matching Engineering’s staging configuration. The separate [description-only script](../tools/database/update-initiative-descriptions.sql) updates existing descriptions while preserving configured appearances. It targets an explicitly chosen department and preserves existing IDs, mission, archive status and focus history.

- With `LANTERN_ENV=local`, synthetic local access and a loopback database, startup fills a new synthetic account’s active department with the shared synthetic mission and the four known initiatives, their approved descriptions and staging appearances. Repeated startup preserves IDs, order, archive status, existing appearances, mission, extra initiatives and saved focuses. It fills missing appearances and absent description fields but does not reset local edits, restore removed membership or seed hosted environments.

## Desktop and mobile support

Lantern supports desktop and mobile browsers. Preserve the desktop composition;
phone layouts prioritize the member's immediate task, not simply stacked panels.
On phones:

- Show one objective and its goals at a time. For multiple objectives, provide
  swipe, Previous/Next, a direct chooser and optional full-document reading.
  Keep navigation reachable during long reads. Dates/status details are available
  on demand, and document records precede mission context.
- Keep Guide topic/lesson choices compact, with persistent progression controls.
  Example choices reveal their content. Swipe has tap and keyboard alternatives;
  long content scrolls freely without forced vertical snapping or auto-advance.
- Use full-screen objective/goal writing with stable Save/Cancel and one content
  scroll area. Preserve input and the existing source-bound editing behavior.
- Support 320 CSS pixels and short landscape: wrap prose, stack simple records,
  constrain artwork, keep standalone touch targets at least 44px and form text
  at least 16px. Do not conceal broken reflow with page-level overflow clipping.

Apply the [responsive review checklist](development/testing.md#responsive-ui-review)
to UI work. Native apps and offline operation are outside this decision.

## Access and data

Hosted access uses Jesus Film sign-in and server-issued sessions. The server checks the session on application document requests and redirects signed-out visitors before sending the app HTML or loading screen. Authentication uses prompt=login, requesting a fresh login at Auth. The redirect also works with JavaScript disabled. Ordinary valid Lantern sessions remain signed in; a coordinated identity cutover invalidates existing sessions and requires fresh JFP One sign-in. Failed or cancelled authentication shows an explicit retry screen instead of automatically looping; unavailable authentication shows its configuration state. An existing email held by a different sign-in identity requires administrative recovery; sign-in never creates another same-email account or transfers access automatically. Unresolved duplicate accounts are marked Account repair required in Add user and cannot gain membership. Recovery preserves the original account, department, role and focuses, and removes only a verified empty duplicate. Admission requires an exact approved email, with no domain restriction in any environment. Active department membership and server-assigned roles determine access. Members cannot read another member's focuses; career leads can read and confirm focuses within their department, but cannot edit another member's draft.

See [People and access](../GLOSSARY.md#people-and-access) for the account, approval, membership and career-lead relationships. A manager does not automatically gain access through their job title; application permissions come from active membership and role.

The configured owner can open a read-only feature flag page after signing in with an active department membership. It shows each registered flag's state for the current environment, without listing preview accounts. Other accounts cannot open the page; flags remain controlled through environment settings. In explicitly enabled local access, the synthetic local account uses the same owner-email and membership checks without signing in.

PostgreSQL stores account, membership and focus data. Saves detect concurrent edits. Ending membership removes access while preserving department-scoped history. Local access is explicitly configured and disabled by default.

Members with delegated focus-read access can list and open their own focuses through MCP. An owner grants access to the account. A transfer gives the member access only to their own focuses in the new active department. Revoking the grant denies the next request. [Read contract](api/member-focus-reads.md)

An active career lead can [prepare for discussion through MCP](api/member-focus-reads.md#discuss-the-focus) with independent consent and a lead read grant. Find active members by exact name or email, choose a focus by submitted title, period and ID, and open a specific submitted version. Later unsent changes appear only as an indicator. Unlike the browser’s department view, delegated lead reads exclude unsubmitted drafts. A legacy agreement confirmed without a review request remains locked in the browser and is omitted from MCP Lead view. An empty list means no submissions. These reads leave unread activity intact. Personal editing and Send remain separate.

The focus owner and current department career lead can [discuss a submitted version](api/member-focus-reads.md#exchange-notes) through MCP with their respective read permissions plus separate discussion consent and a grant. They see that version’s attributed notes without marking activity read. A suggestion adds a note to the latest request and leaves the focus and its approval state unchanged. Only the author revises the draft. If a newer request arrives, keep the proposed wording and ask the person to choose again. Repeating a committed post with the same key adds no duplicate. Earlier discussions and all confirmed discussions are read-only through MCP.

Members can also let their agent read the Guide through MCP. A separate Guide grant from an owner and active membership are required, including for owners and career leads reading as members. The agent receives the browser’s objective and SMART lessons separately from the current department’s mission and active initiatives. Illustrative goal dates use the Auckland team calendar across both views. An empty mission stays unknown. This read has no model call and never opens or changes a focus or review. [Prepare my draft](api/member-focus-reads.md#prepare-my-draft)

With focus read and separate review request consent and grants, a member or career lead may explicitly send their own chosen saved version through MCP with an optional note. [Review rules](rules/review-and-confirmation.md) apply to the whole focus. A retry cannot add a note to a submitted version. A newer draft requires a fresh choice. [Send walkthrough](api/member-focus-reads.md#send-for-review)

With separate read and write consent and owner grants, members and career leads may create and edit only their own drafts through MCP. Numbers belong to the selected focus and saved version. On conflict the agent shows current choices and asks again. Removing a goal or objective requires a preview and explicit confirmation of the same change, including on full saves. Incomplete drafts are allowed. Saving never requests review. Confirmed focuses remain locked. [Prepare my draft](api/member-focus-reads.md#prepare-my-draft)

## Delivery and scope

Staging receives application and schema changes automatically after a PR merges to main. An opt-in authenticated acceptance journey exercises the deployed build with disposable synthetic accounts and ordinary sessions, without a public login bypass. After hosted rehearsal, the owner may enable automatic production promotion of the latest main SHA with successful CI, readiness, authenticated acceptance and cleanup from the same run. Automatic promotion requires matching advertised staging/production schema versions; schema-changing releases remain manual. Manual promotion of a selected full main SHA remains available. Migrations and the application deploy from that same revision. See [Testing](development/testing.md) for coverage and limits, [Releasing](operations/releasing.md) for operator steps, and the README for provisioning and configuration.

Current work prioritizes reliable delivery and a usable hosted product. New product scope is chosen directly by the owner. The [cycle rules and deferred decisions](rules/review-and-confirmation.md#open-and-deferred-decisions) describe the agreed rhythm and unresolved mid-cycle changes. Notifications, dashboards, and administration beyond the planned scope below need a separate product decision before implementation.

## Planned owner administration API

Owners administer departments, career leads, sign-in approvals and account
suspensions through the versioned HTTP API and MCP when `owner-api` is enabled
for the environment. Both interfaces enforce owner authorization and rate limits
and record audit receipts. An OpenAPI description is planned. An interactive API page, a full CLI, and member-facing focus
operations are deferred. An agent may perform the requested administrative
actions on the owner's behalf without an additional confirmation for each write.

### Owners and access

- `LANTERN_ADMIN_API_OWNER_EMAILS` lists exact normalized account emails for REST
  and MCP. An empty list grants nobody access. The feature-flag page keeps its
  separate single-email setting, signed-in approved account and active membership.
- JFP One issues the scoped token for this Lantern environment. Lantern resolves
  the signed subject to the account linked by a verified JFP One browser sign-in
  and checks the owner list. A duplicate normalized email or pending identity
  collision blocks owner access. Initial account linking requires ordinary sign-in
  approval. Once linked, an owner may use the API without continuing approval or
  department membership. There is one owner
  role, with no separate administrative or audit policies. Owner status alone
  does not grant focus, review-note or coaching-data access.
- An owner can assign themselves as career lead; that separate role grants the
  usual access to current members' focuses in that department. Assignments are
  audited. An owner-list change takes effect when the updated environment is
  serving; revoking a JFP One session alone may take until token expiry to affect
  an already issued token.

### Departments, accounts and membership

- Owners can list, create and view departments, find registered accounts by
  exact email, assign or replace a career lead, demote a lead to member, and
  list or add approved sign-in emails. Approval can precede first sign-in.
- Career leads use the Lantern UI to list their department's members and add
  eligible registered accounts as ordinary members. Listing members and adding
  ordinary members through owner MCP are planned. [Operation inventory](api/inventory.md#departments-and-membership)
- An account search returns name, email, account ID and membership status.
  Owners with grant administration enabled can also see active focus and Guide
  grants in that lookup or list every registered account with its grants.
  Accounts without grants and suspended accounts remain visible for auditing.
  These grants are independent of a particular client's OAuth consent.
  Assignments target a specific registered account. When an email matches multiple
  Lantern accounts, do not silently choose or link them; resolve the ambiguity.
  Existing account linking and sign-in behavior do not change.
- A department may have no lead, but at most one active career lead. Assignment
  adds an eligible registered person with no membership or promotes an active
  member of that department. Replacing the lead is atomic: the former lead
  remains an ordinary member. Demotion also preserves membership and history.
  Reject other-department and former memberships; transfers and rejoining remain
  unsupported. Active department names are unique ignoring case and surrounding
  whitespace.
- Owners can get, rename, archive, restore and permanently delete a department through REST or MCP. Archiving suspends departmental access and preserves its history. Permanent deletion requires the archived revision and preserves shared accounts. [Lifecycle contract](api/department-lifecycle.md). Removing individual members and revoking email approval remain later operations. Existing administration commands remain available.

### Temporary account suspension

An owner may suspend a registered account while retaining its exact-email approval, department enrollment, settings and work. The suspended person can authenticate to see the account notice. Existing browser, team credential, Slack and delegated owner paths enforce suspension. An owner must replace or demote a career lead first. Remove configured owner authority before suspending an environment owner. Reinstatement requires fresh sign-in and preserves ordinary membership or the prior unenrolled state. A new career-lead assignment requires an explicit owner action. See the [owner access contract and staging verification](api/owner-people.md).

### Operations and audit

Record successful administrative reads and writes and denied attempts in PostgreSQL, including the
actor, action, target, outcome, time and calling client when available, without
bearer tokens or request secrets. A successful mutation and its audit record commit
together; record denials where possible. Receipts become eligible for expiry after 90 days. The monthly job removes eligible receipts on its next successful run. Operators verify receipts through trusted read-only database access. REST and MCP share configurable owner and environment-wide limits. The first production rollout permits
the linked owner department read before those controls land. See the
[slice 1 release decision](operations/releasing.md#owner-api-slice-1).

The agreed routes, technical boundaries, phases and verification requirements are
in [owner administration API plan](plans/owner-administration-api.md).

## Release testing scope

Use synthetic staging data for Playwright mutation journeys and cleanup. Gate
automatic production promotion on successful exact-revision acceptance, while
retaining an engineer's manual SHA override with successful prerequisite checks
and readiness. Use built-in GitHub notifications and engineer-led recovery; no
automatic rollback is in scope. Production initially receives readiness smoke
without synthetic business records or extra departments. Authenticated production
reads and permanent staging password logins remain optional, unresolved extensions.
[ADR 0008](adrs/0008-staging-gate-and-production-smoke.md) records the decision,
coverage limits and the current manual-override implementation gap.

## Weekly goals and daily updates

Behind `weekly-publishing`, daily-update autosave is a private draft. **Post update**
publishes it, then becomes **Update**; further edits remain private until explicitly
published. First publication awards daily department points (5 / 3 / 2 / 1 for
first / second / third / later), using Pacific/Auckland and server posting order.
My team shows posting places and weekly totals. The bearer Team API exposes a
podium and daily/weekly points for the separate TV app. My team displays weekly totals as n/25 in compact circles and crowns for the first three posters on the selected Auckland day (today by default). Published history remains
readable; no retroactive awards are made. See [WW-06](rules/weekly-work.md#ww-06--private-drafts-explicit-publishing-and-daily-posting-points)
for the approved rules, which override the legacy daily-autosave sharing described
below while the flag is on. The feature is hidden in production until released.

**My week** is available to every active member without a feature flag. Weekly editing routes remain private to their author, including for career leads. **My team**, available to every active member without a feature flag, lets active members read dated updates and goal snapshots from active members of their own department.

A week starts on Monday and runs through Sunday, identified by calendar dates. Weekly goals are due at the end of the selected week; there is no separate per-goal deadline. My week opens on the current week with **Updates** selected. **Updates** and **Goals** form a keyboard-accessible tab bar on the same row as the date navigation. Updates contains today’s daily composer and previous daily entries; Goals contains adding, editing, reordering and deleting weekly goals. Switching tabs retains drafts and background saving continues. Completed goals appear after active goals under **Completed**, keeping their relative saved order, and cannot be reordered. Goals retains all completed goals; Today’s update shows goals completed today and hides goals already Done before today. Reopening a goal from Goals returns it to Today’s update. Changing a daily status away from Done returns the goal to the active group. Goal titles can be edited on the Goals tab, and a three-dot menu on the right of each card provides **Add link**, **Edit details**, and **Delete** without switching sections. Links occupy one horizontally scrollable row in goal cards and team updates. Existing links remain editable on the card; the separate action row is removed. There are no goal completion checkboxes; each goal in **Today’s update** has four visible status choices: On track, At risk, Blocked and Done. They sit to the right of the goal where space permits and below it on phones. A new day carries each goal’s latest saved status forward. In the current week, each card on the Goals tab also has the same four slim status choices beneath the goal. Status changes in either tab update the same daily record, remain in sync and move Done goals under Completed. Save failures retain the selected status and offer Retry in either tab. Past and future weeks have no daily status editing. **Add goal** beside the **Weekly goals** heading on the Goals tab appends a goal. Goals, daily text and statuses save automatically in the background after a short pause. Statuses stay associated with a goal's stable identity when adding, renaming or reordering goals. The displayed date range runs Monday–Friday, showing the year only for dates outside the current year. The date range and previous-week and next-week arrows form one compact, joined button group. Phones abbreviate the range so the tabs stay on the same row. Clicking the middle date range returns to the current week. Members can browse from their earliest saved week and move forward to plan future weeks. The previous arrow is disabled at the earliest saved week (or the current week when there is no earlier history); the next arrow remains available for planning ahead. Each arrow moves one week, including between future weeks. Navigation asks before discarding unsaved daily edits. Historical links still open their saved week.

Weekly goals may be tasks or outcomes; guidance encourages a clear intended result, such as “Run the pre-release smoke test and record the results.” They do not repeat automatically. Members enter each week’s goals by hand, including recurring work; there is no copy-from-last-week control.

Members keep 1–10 goals of up to 1,000 characters each. Complete goals save automatically. When a save gets no reply, the page resends it twice in the background before saving newer edits; if it still cannot save, it keeps the edits and offers a retry. Removing a goal requires a modal confirmation with an explicit warning that there is no undo. Saving a changed plan adds a version; the original and all later plans remain available. A stale version is rejected without replacing saved history. Repeating a save that is already stored as the next version returns that version without adding another, so a retry after a lost reply succeeds. Revision numbers stay internal; history presents original and updated weekly goals without technical version labels.

The Link button opens a full-screen picker with a close X at the top right; its size stays fixed while changing work types. Each weekly goal can optionally link to up to five pieces of work: one of the member's saved position focuses, or named HTTP/HTTPS links for projects, repositories, issues and other work. Focus choices are resolved against the member's active department and ownership; saved history retains the trusted focus title at that time. External links have a name of 1–200 characters and URL of up to 2,048 characters, without embedded credentials. Links appear alongside goals in daily updates and plan history. Editing or removing links preserves earlier plans. Goals have server-issued identities that survive edits and reordering, so later integrations can target a particular goal. Members can save their GitHub username in Account. This personal preference prioritises assigned or mentioned issues, repositories they are involved with or committed to in the last 30 days, and related projects in the work picker. Results explain their relevance; ordinary browsing remains available when activity cannot be fetched. A username changes ordering only and grants no GitHub or Lantern access. Behind `weekly-focus-links`, confirmed focuses also offer objective or SMART-goal targets, identified by their locked focus version and positions. Draft links remain whole-focus links. The focus shows linked weekly work to its owner and career lead, respecting goal visibility. Daily On track suggests In progress, At risk or Blocked suggests Needs attention, and Done suggests Achieved. The owner reviews the suggested status and explicitly saves it through the progress editor; Cancel makes no change. Whole-focus links do not suggest a specific target. External completion events and automatic goal-state changes remain future work.

After saving a plan, a member can write today’s daily update of up to 4,000 characters and mark goals **On track**, **At risk**, **Blocked**, or **Done**. New goals, including the initial empty writing row, have no status selected. Existing goals carry their latest saved status forward within the selected week, including On track, At risk, Blocked and Done. A goal without a saved status stays unselected. Carry-over is resolved per goal from dated updates, ignoring future dates, so a partial update does not reset other goals. The message starts empty each new day; an open tab refreshes at midnight and when returning to it, without saving yesterday’s message as today’s. Previously completed goals remain in Goals and their original daily history, but are hidden from Today’s update while still Done. Saved daily snapshots retain the carried statuses. Members can change each status; planning a future week does not create a daily update, and daily status controls are absent outside the current week. The composer is headed **Today’s update** with the date, a short progress/blocker prompt and a bordered message field that starts at two lines and grows automatically with its content, without a manual resize handle. A plain circled question-mark icon beside **Today’s update** opens **What makes a useful daily update?** in a dismissible popover with guidance about progress, next steps and help, and a short example. The same help icon beside **Weekly goals** opens weekly goal guidance. Desktop hover opens either popover and keeps it open while the pointer is over the icon or guidance. Touch tap and keyboard activation also open it. The icon has no button background, border or overlapping margin. Escape or clicking outside dismisses either popover. Opening the guidance preserves the message draft. Text and status changes save automatically after a short pause; partial statuses and cleared text are allowed. The Today’s update heading sits above the composer card and aligns with the Weekly goals heading across tabs. The update field appears before today’s goal-status selectors and uses “Write your daily update…” when empty. Autosave always targets today and maintains one displayed entry for that date. When earlier daily entries exist, **Previous updates** appears below today’s section in Updates. Past entries appear newest first with matching card styling. Today’s dated section stays open and editable, without a collapse control, after saving or reloading, with current goal titles, order and statuses reflected immediately. Further changes replace that day’s displayed entry rather than adding another. Past saved days remain readable in their own collapsed entries, showing goal text and statuses from the plan at save time with the same goal rows and status pills as today. Previous internal revisions and plan versions are retained. Historical week views cannot create an update for a different day. Failed saves retain the draft with a retry action, and leaving with unsaved input asks before discarding it. At day rollover, unsent or failed edits are retained under Unsaved previous updates with their original date and a retry action, while today’s message starts fresh. Retrying saves the original date and preserves any message being written for today. A stale plan requires reloading before submission. Done is recorded as the daily status and dims and strikes through the goal title.

Identity and active department membership are resolved by the server. Records belong to that member and department; ending membership denies access and preserves history. The member’s configured timezone determines the initial week and update date; the selected date is explicit. Structured achievement outcomes, completion automation and Slack/MCP integrations remain future work. Confirmation of a focus continues to mean agreement, not achievement.


### Slack daily updates

Production Lantern owns Slack delivery settings, scheduling, account mappings and
receipts. The owner can pause delivery, select an engineer for testing, enable
team delivery, choose the digest channel and send a private test to their own
Slack account. Connect admitted members automatically by exact verified email;
owner-verified mappings cover explicit exceptions. Missing or conflicting matches
do not grant access. New application interfaces use the `slack-updates` flag.

Members choose an IANA timezone and at least one Monday–Friday workday in
Account. Personal reminders cannot be switched off. The timezone controls reminder hours and the date used for writing and
publishing daily updates. Defaults are Pacific/Auckland and Monday–Friday; Ziwei
and Esther initially use Monday–Tuesday. Send private reminders hourly from 10 am
through 4 pm on workdays until that local date has a posted update. Private
drafts do not stop reminders. Do not backfill missed hours. Rotate 20 reviewed, positive messages, with no per-reminder inference. Where available, encourage the member with actual weekly points and the next unclaimed podium place for their local update date; retained awards still count. Availability is a snapshot, not a promised place.

The weekday digest runs at 4:15 pm Pacific/Auckland in #engineering-team. Include
published posts since the previous successful digest, across personal dates.
Select short verbatim excerpts under bold Progress, Blockers and Requests for
help headings. Use first names, keeping Jian Wei together. Omit the AI label,
original-update link and Open Lantern button. Never include goals, private drafts
or another department’s updates. Validate selections against source text; model
failure can retry before delivery, while ambiguous Slack sends require operator
reconciliation. Empty intervals send nothing, require no model call and leave the
last successful cutoff unchanged. Status-only publications count. Signed Slack input follows
the same ownership, date, history and publication rules as the browser.

The live independent pilot continues until production control and Slack input
are reviewed, deployed and verified. It still selects the Auckland digest date;
cutover must import verified account mappings, schedules and delivery receipts,
then stop the pilot before enabling application scheduling. There is no
leave/payroll integration. See [notification operations](../tools/notifications/README.md).

### Weekly visibility

Behind `weekly-goal-privacy`, each goal has a visibility icon beside its three-dot menu. Clicking or keyboard-activating it opens a dropdown with Team (default, group icon), Me and my career lead (two-person icon), and Only me (crossed-out eye). Selecting an option updates the icon and saves the choice. Its accessible name and tooltip identify the current choice. The menu marks the selected option and supports arrow keys and Escape. Team viewers see only team goals; career leads can also see lead-shared goals, and owners can see all their own goals. The bearer Team API and TV expose only team goals, regardless of the token creator's role. Filtering includes descriptions, focus titles, work links and goal statuses. Historical daily snapshots must satisfy both their original visibility and the goal's most recently saved visibility in that week, including removed goals. Disabling the choices does not remove filtering or widen saved visibility. Daily update bodies always remain visible to the department and TV. The daily composer has no autosave or sharing helper line. Authors should keep private details out of daily update text. Sharing a team-visible goal also shares its linked focus title and target labels, without granting access to the focus itself.

Saved focus drafts, including Personal development and Leadership objectives, are visible to the member and career lead for discussion of work in progress. Personal development means the member's own growth, not private goals. It may extend beyond immediate work tasks, but happens in work time and should support career development, so the career lead provides input and agrees these goals as part of whole-focus review and confirmation. See [RC-16](rules/review-and-confirmation.md#rc-16-development-objectives-are-shared-and-agreed-with-the-whole-focus) and the owner decision in [#206](https://github.com/JesusFilm/lantern/issues/206#issuecomment-7142997453).

### Private weekly goal guidance

The production bot can assess explicitly selected pilot members' unfinished,
team-visible weekly goals after five minutes without a saved plan edit. Useful
follow-up questions clarify outcomes, purpose, evidence and weekly scope; clear
outcomes need no message. Messages have no introductory sentence, ask at most two
questions per goal and five overall, and link directly to the relevant Goals tab.
Unchanged wording is not repeatedly assessed. Members edit in Lantern; coaching
never rewrites or copies goals. Private/lead goals are excluded. Existing Slack
access and delivery controls apply. With `weekly-goal-guidance`, the same pilot
members also see saved questions beside the matching goals in **My week → Goals**,
labelled **Questions to consider** and **Only you · AI guidance**. Questions are
private to the author, including from career leads. The screen refreshes guidance
while open; reading it never starts another assessment. Changes to wording or
details, restricted visibility, removal or completion hide old questions. A load
failure offers **Retry guidance** while editing remains available. Clear outcomes
need no guidance panel. Previously sent Slack messages are not backfilled; new
assessments are saved for both channels. See [WW-09](rules/weekly-work.md#ww-09--private-slack-goal-guidance).

### Team weekly view

My team opens on the browser’s current week. A joined Monday–Friday date range provides previous/next-week navigation; the centre returns to the current week. Forward navigation stops at the current week and backward navigation stops at the earliest saved plan or update from the active team. Each member card shows their name and avatar (initials when unlinked or unavailable), with time since their last saved update beneath the name instead of their GitHub handle. Members are sorted by the latest update timestamp first; members without updates appear last, ordered by name. Each card shows only the latest update within the selected Monday–Sunday week. It does not carry updates forward from earlier weeks. Goal wording and status pills come from the plan version saved with that update, with current visibility restrictions still enforced. Members without an update show their latest plan for the selected week and “No update yet” in the left-hand update area. The view has no editing or membership controls. Loading failures offer a retry. Within each teammate’s card, active goals appear first and completed goals appear last under **Completed**, preserving saved order within each group. The saved update status determines completion, falling back to the goal’s saved completion flag when there is no status. Desktop cards show the update on the left and goals with supporting work links on the right; narrower screens stack the update above the goals. The separate TV API continues to return only the selected date’s snapshots.

Team and TV profile pictures use authenticated Lantern image URLs. The server fetches linked team avatars from GitHub once, converts them to WebP and caches them on disk, so clients need no external internet access. Cached pictures survive server restarts; uncached or unavailable pictures retain the initials fallback.

Account → Team API access, behind `team-api`, lets active members create named read-only integration tokens for their own department, reveal the full token once, and revoke their own tokens. Tokens expire after 90 days and stop working when approval or original department membership ends. A separate TV application can read dated team snapshots and cached pictures using the versioned bearer API; tokens cannot edit data or manage credentials. See [the API contract](development/team-api.md).

The TV dashboard is owned and built by the separate office-tv-controller application. Lantern supplies its versioned read-only team API; the controller keeps the bearer token on its backend and proxies data and pictures to the offline TV.

The server resolves the reader and active department membership. It selects only active peers in that department and never accepts client-provided member or department scope. Ending membership removes access and excludes that person from the current team roster while retaining their stored history. The team route and navigation are available to all active members.

### Imported availability and birthdays

Behind `team-availability`, My team cards show approved iPayroll leave with its
inclusive date range, Slack working-from-home/offline notices, named Google
Calendar absences and birthdays. A birthday never marks someone away. Current
notices are independent of saved updates and appear only on the current week's
cards; explicit timed notices expire at their stated end. Source freshness is
visible when imports are overdue. The selected work calendar is JF Solutions
Team. Preserve all-day dates: an exclusive Google end of 15 December displays
as an inclusive final absence day of 14 December, without a timezone shift.
Do not infer an individual's leave from an office closure or ordinary busy event.

My availability lets each active member inspect their own imported records,
including future dates and kind. A small source icon on the right identifies
iPayroll, Slack or Google Calendar and opens the original record when a link
is available. The personal screen omits the introductory subtitle, source-status
boxes, checked timestamps and bottom helper text. Dates sit below titles on the
left, with timed records formatted as `10:30am - 1pm | 2 Nov`. Date labels omit the year within the rolling
window from the current New Zealand month through the next eleven months;
outside that window they use an apostrophe and two-digit year. Matching all-day
calendar and payroll absences reconcile into one notice with supporting source
intervals, as specified in AV-07. Calendar-only entries display Day off or Days
off. Calendar and Slack never approve payroll leave. Conflicting ranges and
partial-day intervals remain separate. Partial payroll leave without clock times displays **Part-day leave**, its source quantity in hours/days and the dates; it never gains invented times or merges with a full-day calendar absence.
Import setup belongs to the background agent, with no product settings screen.
The internal API retains explicit source identities for active department members
and a separate revocable 90-day import credential issued by a career lead. Ordinary read-only
Team API tokens gain no write authority. Source reasons, medical details,
payroll amounts and birthday ages are excluded. See [availability rules](rules/availability.md)
and [the import contract](api/availability.md).

The office dashboard can read dated team availability through
`GET /api/v1/team-availability?date=YYYY-MM-DD` using its existing read-only Team
API token. Both `team-api` and `team-availability` must be enabled. Results include
active department member IDs, dates/times, source links and freshness, with no
external person/record IDs or payroll details. See the [Team API contract](development/team-api.md#read-team-availability).

The collection tools support signed-in team and personal iPayroll accounts, including scheduled partial-day quantities. Verified person mappings, a live end-to-end import and recurring collection still require verification before activation. No reminder suppression
is part of this feature.

### Unread review activity

Behind `review-activity`, career leads see a count of focuses with unopened review requests or unread review-discussion notes from other authors. The list groups these focuses under New activity above Previously viewed and marks them New. The count remains visible at the review icon’s corner when the sidebar is collapsed. Opening a review acknowledges the exact displayed request and displayed notes; acknowledgements persist across reloads. Own requests and notes do not create unread activity for their author. Counts are department-scoped and require active memberships. Failed loads retain the last count and offer retry; failed acknowledgements remain retryable. Progress activity notifications remain deferred.
