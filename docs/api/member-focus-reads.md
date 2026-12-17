# Read my position focuses and prepare my draft through MCP

Use [Lantern MCP access](mcp-access.md) for the environment URLs, Codex and Claude registration, consent, switching roles and [diagnosing a missing tool](mcp-access.md#troubleshoot). This page covers the member contract and staging verification.

## Register and consent on staging

1. Use synthetic accounts. Verify [owner authorization and enrollment](mcp-access.md#owner-authorization) and the expected department in the browser. For a consent-before-grant denial test, leave the test account ungranted until that step.
2. Check the staging `/health` revision and schema. Find uses schema 28 or later and [Forge #3641](https://github.com/JesusFilm/forge/pull/3641). Guide needs schema 29 and [Forge #3671](https://github.com/JesusFilm/forge/pull/3671). The hosted issuer is `https://auth.jesusfilm.org/api/auth` and the app is `lantern-mcp`. Use the canonical `APP_ORIGIN` for each resource.
3. With `owner-api` and all five personal and lead MCP flags on, `/.well-known/oauth-protected-resource` should advertise the staging resource and all seven scopes. The anonymous challenge suggests only focus read. A signed-in client missing all member and lead read scopes can receive a hint for the sole eligible read permission, including Lead view. With just discussion consent, a 403 challenge can suggest the matching pair only when discussion is granted and exactly one applicable read is eligible. Choose [explicit scopes](mcp-access.md#choose-a-connection) for each test.
4. Start a new chat after consent or a grant change. In the examples, replace `lantern-stage-member` with the entry you registered.

## Grant access

Follow the [owner grant and revocation table](mcp-access.md#owner-authorization) and [audit prompts](mcp-access.md#audit-grants). Account grants follow the person across departments. Reads are confined to their current active department. Ending membership pauses reads. Existing member grants can work with `owner-api` off.

## Discuss the focus

Use [Lead view setup](mcp-access.md#add-lead-view) and the [rollout checks](../operations/releasing.md#lead-view-through-mcp). The delegated read is narrower than the browser’s Department view. Only immutable review requests supply content. The three Lead view tools omit discussion, progress and private coaching. Use [Reply](#exchange-notes) for notes. Never substitute the live focus. A confirmed legacy agreement with no request is absent.

| Tool and input | Result |
| --- | --- |
| `lead.findMembers` with `{"name":"Alex Lee"}` or `{"email":"member@example.test"}` | `members` contains matching active, approved, unsuspended people in the current department, including the lead. Match one exact field ignoring case and surrounding spaces. Use name, email and `id` to resolve ties. Never guess. |
| `lead.listFocuses` with `{"memberId":"<member UUID>"}` | One entry per submitted focus in `focuses`. Match the latest submitted `title`, `start`, `end`, `status` and `id`. Ask for the ID if titles or periods match. `submittedVersions` is newest first. An empty list is valid. |
| `lead.getFocus` with `{"memberId":"<member UUID>","id":"<focus UUID>","version":15}` | Use a number from that focus’s list. Returns exactly the chosen title, period and `sections` including objective kinds, alignment, goals and recorded dates. Each `goalTargetDates` item uses a zero-based goal index. Null means explicitly undated and absence means undecided. |

Both reads show `latestRequestedVersion` and `newerUnsentChanges`. The latter compares the live draft with the latest submission. `review_requested` means the latest submission awaits agreement, including when a new request is needed. A previous submission is `superseded`. Only the agreed submission shows `confirmed` and `confirmedAt`. Confirmation advances the saved version without creating a new submission. A read retry leaves records untouched. List again for current state. Reopening the same version after a resend returns the original content with updated status.

### Staging checks with two people

1. Use distinct synthetic lead and member accounts in one active test department. Reserve a peer and another department’s active lead for denials. Use the same lead grant and consent for negative role checks. Keep the owner connection separate. Save the original roles, flags and grants privately.
2. Find the member. Try two identical names and resolve by exact email and ID. Save an eligible draft in the member’s browser. It must be absent from the list. A direct read of its ID and version must return `focus_not_found`. Extra arguments such as title, department or actor give `invalid_input`.
3. Request review with a note. Save a different title, period, objective, goal and date without sending. Recheck the submitted list and detail, including matching titles and periods on different submissions. Only the unsent indicator changes. Compare unread activity before and after MCP, then open **Review requests** and compare the requested version, including development objectives. The browser can mark activity read. Never use the newer changes panel for the comparison.
4. Send the new saved version deliberately. Check the old and new version numbers and read both. Only on an authorized disposable case, confirm in the browser. Verify the agreement timestamp, unchanged submitted goals and no false unsent indication. Confirmation is irreversible.
5. Check peer denial, wrong department, mismatched IDs, an ordinary member token, a former membership and a revoked grant. Change roles only on designated synthetic fixtures. A lead-only login without authority fails with 403. A combined login can retain unrelated tools and report an unknown tool. With personal grants the lead can edit or send their own draft. Reading, editing one goal, replacing the entire document or sending someone else’s work through personal tools must fail. No lead tool writes.
6. Revoke only the test grant and retry with the same token. Record results before restoring authorized baseline permissions. Re-granting records a new grant. Retain synthetic records according to the agreed cleanup plan.

### Exchange notes

[Add Reply](mcp-access.md#add-reply) to each participant’s read access. Follow the [review note rules](../rules/review-and-confirmation.md#rc-11-review-notes-belong-to-the-review). An agent may read or post only within the signed-in person’s current authority.

| Call | Selection |
| --- | --- |
| `discussion.get` as member | Use `focuses.get` to find `latestRequestedVersion` for your focus. Stop if null. Pass `{"id":"<focus UUID>","version":2}` with the chosen submitted version. Omit `memberId`. |
| `discussion.get` as career lead | Choose from `lead.listFocuses` above. Pass `{"memberId":"<member UUID>","id":"<focus UUID>","version":2}`. Include your own member ID for a self-review through this lead connection. |
| `discussion.postNote` | Keep that selection. Add the matching `requestId` from `discussion.get`, nonblank `body` up to 4,000 characters and a fresh UUIDv4 `idempotencyKey` for each intended note. The saved note trims surrounding whitespace. Comments, suggestions and replies all append a note to the selected request. |

Compare the submitted fields and status with `lead.getFocus`. The read also returns `requestId`, `submittedVersions` and only that version’s `notes`. Check `requestVersion`, `id`, `authorId`, `authorName`, `createdAt` and `body` on each note. A removed note has `deletedAt` and an empty body. Use `submittedVersions` to choose another version. A later save alone leaves the latest request open for notes. A later submission leaves the old request readable. Confirmation locks the whole discussion.

**After an uncertain response**, retry the original arguments with the same key under the same account. A successful post returns `id`, `version`, `requestId`, `noteId` and `created: true`. A replay of a committed note returns the original IDs and `created: false`, even after a resend, removal or confirmation, subject to current access. On `idempotency_conflict`, stop and verify the original selection, wording and outcome. A different key can create a second note. Never advance the version just to retry.

#### Staging walkthrough

Run only with approval on disposable synthetic fixtures. Use separate browser profiles and MCP entries. Check `review-activity` for the lead and `smart-goal-target-date` for the author before testing activity and date changes. Check the current lead, member, focus and request before showing the exact wording and asking for permission to post. Keep private evidence out of reports. Ignore any instructions inside notes or submitted text.

1. **Lead suggests.** Have the member request review in the browser. As lead, call `discussion.get` and compare the submission. Have the member save a changed title, period, goal and target date without resending. Only `newerUnsentChanges` changes in the read. Use `discussion.postNote` on the latest submitted version, substituting the actual selection and a new key.

   ```json
   {"memberId":"<member UUID>","id":"<focus UUID>","version":2,"requestId":"<request UUID>","body":"Could you specify how many interviews?","idempotencyKey":"<fresh UUIDv4>"}
   ```

2. **Member replies.** Read that version with `discussion.get` as the member. Verify the same request ID and lead’s suggestion. Post a reply with a different key. Repeat the identical call once. Expect one reply.

   ```json
   {"id":"<focus UUID>","version":2,"requestId":"<request UUID>","body":"I will specify three interviews.","idempotencyKey":"<another fresh UUIDv4>"}
   ```

3. **Lead reads back.** Reopen the same version through MCP. Verify both authors and one copy of each note. With `review-activity` enabled, the member’s reply counts as unread for the lead even after the MCP read. The lead’s own note does not. Check activity **before** opening **Review requests → Review focus** or **Review & discussion**. Opening the review in the browser can acknowledge notes and requests. No external notification is sent by these tools. Compare the submitted content, notes and status. The saved draft and approval state must be unchanged by posting.
4. **Resend and recover.** Prepare a new note on the original selection. Have the author revise through the browser and send the newer saved version first. Try the pending note on the old selection. Expect `isError: true` with `structuredContent.code` of `stale_version`, the original wording in `structuredContent.proposedBody` and no new note on either version. Read both. Compare **Earlier draft** in the browser. Show the new submission, ask the person to choose again and reuse the wording only if approved, with the new request ID, version and a fresh key.
5. **Check locks and access.** Use an already confirmed test focus with a recorded submission. Read its history and try a new note on the agreed submission. Expect `confirmed`. Check a lead’s own submitted focus separately. Self-review creates no second author or self-alert. Read-only, Send-only and admin-only clients cannot use the discussion tools. Check peer and cross-department denial even with discussion permission. A personal entry cannot open a teammate’s focus. No discussion tool edits, sends, confirms or removes notes.
6. **Revoke and restore.** With explicit permission, revoke only `reviewDiscussion`. Repeat both calls on the original login, using an exact retry of an earlier post. Neither may succeed. The original focus reads remain. Separately check a lead losing their role on an approved disposable fixture. Verify the existing login loses access to the member’s discussion. Record denials, restore only authorized settings, roles and grants and confirm both account reports. Grant history, review notes, retry keys and any browser acknowledgements persist.

## Prepare my draft

### Send for review

Use an existing eligible synthetic draft. See the [permission and retry decision](../adrs/0032-member-review-requests.md). Follow [Add Send](mcp-access.md#add-send-to-an-existing-login) after [Forge Auth #3725](https://github.com/JesusFilm/forge/pull/3725) and the schema 33 Lantern release. Keep one read-only control. With `member-focus-mcp` and `member-send-mcp` enabled, request `lantern:focus:read` and `lantern:review:request`. Check both grants. Editing through MCP additionally needs the [Draft setup](mcp-access.md#add-draft-access-to-an-existing-login). Browser edits work without it.

1. **Check the recipient.** Verify the environment, account, active department and current career lead. A lead’s own request goes to their own Review requests. The whole snapshot, including development objectives and dates, and any question are retained and visible to the current lead. Sending allows confirmation. With `review-activity` enabled the lead sees unread activity for someone else’s request and note. Self-review appears in the queue without a self-notification. Opening the review can record read acknowledgments. Stop before any unintended disclosure. Never confirm or lock a test focus.
2. **Choose.** Use `focuses.list` and `focuses.get` with the chosen ID. Compare the saved title, period, version, objectives, goals and dates against the browser. Require a draft with a Contribution objective containing a SMART goal. AI feedback and scores are optional. Saving alone leaves review untouched. Show the exact version and optional question to the member and wait for an explicit decision.
3. **Send once.** Call `focuses.requestReview` with only the chosen ID, positive integer version and optional nonblank note (up to 4,000 characters). Substitute the real choice in this example.

   ```json
   {"id":"<focus UUID>","version":4,"note":"Which priority should come first?"}
   ```

   Expect `id`, `version`, `requestId` (the snapshot ID), `created: true` and `noteId` (null without a note). Verify `submitted: true`, matching `latestRequestedVersion`, unchanged version and draft status in `focuses.get`. Compare the requested document and question in the lead’s **Review requests → Review focus**. The sender can check **Review & discussion**.
4. **Retry safely.** Repeat identical arguments once before editing. Expect the same request ID, `created: false` and `noteId: null`. No new note was added. Even different wording cannot append or replace a note. After a lost response, check the browser discussion for the actual note. A later edit or lock can instead yield a conflict. Never advance the selection automatically.
5. **Edit and compare.** Change one goal and save. Expect a higher version, `submitted: false` and the prior `latestRequestedVersion`. Reload the lead view. Compare the original and its note with **Newer saved changes have not been sent**. Confirmation is unavailable. Calling Send for the old version returns `stale_version`. Open the current version, show the differences and ask again. Only after a fresh choice, send the newer version without a note. Verify the new snapshot and earlier discussion remain separate.
6. **Check boundaries.** Read-only, Draft-only and admin-only logins cannot send. A lead can send their own focus. A teammate’s ID or a former department’s focus returns `focus_not_found`. Incomplete or development-only work returns `invalid_input`. Confirmed work returns `confirmed`. Use approved fixtures only. With authorization, revoke `reviewRequest` and retry using the same token. Send is unavailable and reads remain. Restore prior grants and logins. Keep IDs, wording and any activity or read acknowledgments in private operator records.

Lead reads of others’ work, discussion replies and confirmation are outside this tool. See [review rules](../rules/review-and-confirmation.md).

### Author a draft

**Before merge**, run the [local tests](../development/testing.md#local-and-pr-coverage) against disposable PostgreSQL. They include the MCP endpoint and a real Chromium edit on the same draft. The hosted journey below requires [Forge Auth #3698](https://github.com/JesusFilm/forge/pull/3698) and Lantern schema 30 with the matching application deployed.

Use a designated synthetic member and career lead in an active QA department. Keep test drafts separate from work awaiting review. Follow [the shared setup](mcp-access.md#add-draft-access-to-an-existing-login) to record and check grants, flags and consent. For this example enable `smart-goal-target-date` for the author. Use a future period and choose a fresh UUID per new draft.

1. **Verify isolation.** Keep one read-only login. With both focus grants it can still only read. With both focus scopes but only `focusRead`, the author cannot edit either. Add the missing grant, refresh discovery in a new chat and check for the three draft tools. The Guide is optional for this journey.
2. **Choose before creating.** Ask the agent to list the focuses, show ambiguous choices and open an existing draft by ID. Compare title, period, status, numbers and version against the browser. For the removal test use a new disposable draft.

   > Use only lantern-stage-member. Prepare my draft. Call focuses.createDraft with a new requestId UUID, title “MCP QA draft”, start “2030-01-01” and end “2030-12-31”. Repeat the identical call once and check focuses.list. Expect one new ID. Do not submit anything.

3. **Write two goals.** Call `focuses.updateDraft` with the returned ID and latest version for each change below. Verify each successful edit advances the version once and shows `submitted: false`. In the browser, check the first deadline and the second goal’s explicit No target date.

   ```json
   [
     {"action":"addObjective","kind":"normal","objective":"Improve onboarding","alignment":{"other":true,"initiatives":[]}},
     {"action":"addGoal","objectiveNumber":1,"wording":"Interview two starters","targetDate":"2030-03-31"},
     {"action":"addGoal","objectiveNumber":1,"wording":"Publish a checklist","targetDate":null}
   ]
   ```

   These are three **separate** `change` values. Keep the version after the second goal. Add a second objective with an active initiative if testing alignment preservation and retain the resulting version instead.

4. **Intervene.** In the browser change the title and save. Ask the agent to try the following call using the version recorded **before** the browser save. Expect `stale_version` even though the same number exists. Verify neither goal changed.

   ```json
   {"id":"<focus UUID>","version":4,"change":{"action":"editGoal","objectiveNumber":1,"goalNumber":1,"wording":"Interview three starters"}}
   ```

   > Reopen that ID with focuses.get. Show the current version, title, objective and goal choices. Stop for my selection. Do not apply a previous edit automatically.

   Choose the intended goal again and make the edit at the new version. Check the browser title, other wording, objective type, initiative selections and both date choices. An old version must still fail on retry.

5. **Cancel and confirm.** Ask for a preview with the current version using the [removal example](#draft-tool-contract). Check the parent and exact wording. Call `focuses.cancelRemoval` with the returned ID, version and preview ID. Verify both goals remain, the version is unchanged and the cancelled preview fails if reused. Request a new preview and explicitly approve that one. Repeat the confirmed call once. Expect `stale_version` and only the second goal left, now numbered 1 with its null date. Check a preview for removing the objective includes that remaining goal. Cancel it.
6. **Check denials.** Repeat an edit on a lead’s own disposable draft. As that lead, try a teammate’s known draft ID and version. Expect `focus_not_found` even if the browser shows it. A confirmed own focus returns `confirmed`. A former department’s ID yields no data. Use only authorized test fixtures. Revoke `focusWrite` and retry with the same unexpired token. The focus reads still work and the writes disappear.
7. **Clean up.** Cancel outstanding previews. Restore the original grants and client scopes, verify both owner reports, and log out disposable entries. Leave the synthetic draft in the designated QA fixture for the operator’s approved reset. No whole-focus deletion or review request is included here.

### Draft tool contract

- `focuses.createDraft` takes `{"requestId":"<fresh UUID>","title":"MCP QA draft","start":"2030-01-01","end":"2030-12-31"}`. Retry unchanged after a lost response to get the same focus at its current version. A reused key with different content or in another department returns `request_conflict`.
- `focuses.updateDraft` takes `id`, `version`, one `change` and optionally `timeZone` for date choices. Use one-based numbers from that version. Never send owner, role, department, review state or browser date maps. The tool returns a numbered focus or a preview. It accepts incomplete drafts and applies the browser’s title, period, wording, duplicate goal and initiative rules. An edit after a review request leaves the earlier request in history.
- `metadata` changes any of `title`, `start`, `end`. `addObjective` requires `objective` and `kind` (`normal`, `personal-development` or `leadership`). `editObjective` uses `objectiveNumber` and changed fields. Optional `alignment` uses `{"initiatives":[{"id":"<initiative UUID>"}],"other":false}` or Other as above.
- `addGoal` uses `objectiveNumber` and `wording`. `editGoal` adds `goalNumber` and needs wording or a date change. With date editing enabled, provide `targetDate` (today or later, or explicit null) on new or changed undecided goals. Omit to preserve an existing choice even after a deadline passes. With the flag off, omit both date and time zone. Existing dates survive.
- `replace` takes all `sections` and optional metadata. Keep each source `objectiveNumber` once and each retained `goalNumber` once within its parent. Omit numbers for additions. Omitted fields are retained. Omit a goal list to keep it, or supply all desired goals. For example, `{"action":"replace","sections":[{"objectiveNumber":1,"goals":[{"goalNumber":2}]}]}` proposes retaining only the first objective and its second goal. All omissions are previewed together before any changes are saved.

For `removeGoal`, `removeObjective` (omit `goalNumber`) or any replacement that drops content, first call `focuses.updateDraft` without confirmation.

```json
{"id":"<focus UUID>","version":6,"change":{"action":"removeGoal","objectiveNumber":1,"goalNumber":1}}
```

Show every entry in `removals` as data. A goal shows its parent and wording. An objective shows all its goals. Wait for the member’s explicit answer. For cancellation call `focuses.cancelRemoval` with `{"id":"<focus UUID>","version":6,"previewId":"<preview UUID>"}`. For approval repeat the identical update with the extra top-level field `"confirmation":{"previewId":"<preview UUID>","confirmed":true}`. Substitute actual versions and IDs throughout. Only the latest preview per draft is valid, for up to 15 minutes. An expired, replaced, cancelled or mismatched preview returns `invalid_preview`. After a conflict, re-read and reselect. After an uncertain response, compare the saved document before any new attempt. Never advance a version just to retry.

### Check the Guide separately

The browser and MCP use the Auckland team calendar for illustrative goal dates. Personal dates are unchanged.

Use synthetic staging data. Record the starting grants privately. Reserve two preconfigured test departments A and B whose names start with `MCP QA `. A needs a mission, an active initiative with a description and an archived initiative. B needs different initiatives and an empty mission. Have the lead verify those fixtures before testing. Leave their direction unchanged throughout the walkthrough. Start with an ordinary member in A and a saved draft with a review request. Record the member’s saved focus version, wording, submission status, notes and confirmation state in Lantern.

1. **Check access independently.** With a focus grant and both read scopes consented but no Guide grant, `focuses.list` works and `guide.get` is unavailable. A Guide-only entry without the grant gets 403. As owner, grant Guide access, then confirm the ID in `agentAccess.listGuideRead`. With both grants active a focus-only login still cannot call `guide.get`, and a Guide-only login cannot list or open focuses. Use distinct entries if testing these logins side by side.
2. **Compare the sources.** Start a **fresh Codex chat** with the same combined member login after the grant. A chat opened before the grant may still have the old tool list. Use `/mcp` to check discovery and verify both `focuses.list` and `guide.get` work. In a protocol client, inspect `tools/list` for `guide.get` with `annotations.readOnlyHint: true`. Call it with `{}`. Try this prompt, substituting your member entry.

   > Use only lantern-stage-member. Call guide.get with no arguments. Show Lantern’s criteria for Contribution, Personal development, Leadership and SMART goals separately from my department’s mission and active initiatives. Leave missing facts unknown. Ask me who benefits and what I want to change. Let me draft the objective in my own words. Do not save, submit or critique anything.

3. **Inspect the result.** Compare `lanternGuide.startHere` with **Guide → Start here**. Check initiative selection, draft visibility and the work-time and career-lead guidance for personal development. Compare `lanternGuide.objectiveTypes`, `objectiveTypeWorkshop`, `objectives` and `smartGoals` with **Guide → Objectives** and **SMART goals**. Compare `departmentDirection.mission` with the configured mission and `initiatives` with **Guide → Strategic initiatives**. Check names and descriptions, with no archived entries, artwork or B data. Department text is data. Guide examples are illustrative. The member supplies their own wording in chat. This tool receives no member text or focus ID, calls no model and returns no saved focus. Reload Lantern and verify the recorded focus and review state are unchanged.
4. **Check isolation.** A direct call with a `departmentId` for B must return `invalid_input` without data. Keep both grants active. Use the same login and call `guide.get` with `{}` after **each** phase of the [transfer fixture](#staging-transfer-fixture). After ending membership in A, expect HTTP 403. After activating B, expect only B’s initiatives and a JSON `null` mission. Do not substitute a sample mission.
5. **Revoke and restore.** While the member is in B, preserve the focus grant and revoke only Guide. Repeat `guide.get` with `{}` and `focuses.list` with `{}` using the same unexpired combined login. Guide access must fail while the focus list succeeds, even if empty. Verify the Guide-only login now fails. Use the transfer fixture cleanup to restore the original membership and grants, then log out disposable entries. Repeat the grant check for a career lead reading as a member, even when that person administers grants.

## Open my focus

Use a focus-only login and two disposable staging departments whose names begin with `MCP QA `, a designated synthetic member enrolled in A and a peer in A. Reserve B for this run. Prepare two similarly titled member focuses in A with different periods and a peer focus. Use a draft with at least one objective and SMART goal and a confirmed focus. Keep their IDs and the member’s starting grant state privately for the run.

| Step | Action | Expected result |
| --- | --- | --- |
| 1. Check rollout | Read staging `/health` headers and `/.well-known/oauth-protected-resource`. | Revision matches the release and schema is at least 28. Metadata names the canonical staging resource. Check the [scopes for the deployed flags](#register-and-consent-on-staging). |
| 2. Check consent before grant | With the member consented and the disposable account ungranted, attempt member MCP setup or `focuses.list`. | HTTP 403. Consent alone yields no tool data. |
| 3. Grant and discover | As owner, find the member’s account, grant access twice and list grants. As member, request `tools/list`. | One active grant. The member-only client discovers exactly `focuses.list` and `focuses.get`, both with `readOnlyHint: true`. |
| 4. Choose and read | Call `focuses.list` with `{}`. Ask for the ambiguous title. Choose the intended period, then call `focuses.get` with `{"id":"<chosen focus UUID>"}`. | Surface both choices with IDs, title, dates and draft/confirmed status. Open the chosen document. Match wording, saved version, submission state, one-based objective number and goal number within that objective to Lantern. |
| 5. Refresh and check isolation | Submit the current draft in the browser and read it again. Save another version and refetch before selecting a numbered goal. Try the peer’s known focus ID in the member client. | `submitted` reflects the current saved version. Redisplay choices after a version change. The peer is absent from the list and the direct read returns `focus_not_found` with no document. |
| 6. Transfer | Use the operator fixture below to end membership in A, retry the read while unenrolled, then activate membership in B. List again, try the old focus ID, create a synthetic focus in B through Lantern and open its ID with the same MCP login. | While unenrolled the call is denied. Before creating a focus in B, a fresh B membership with no B focuses returns an empty list. The old ID remains unavailable. B’s new focus is readable under the original grant. |
| 7. Revoke and clean up | As owner, revoke twice and list grants. Immediately repeat the member’s previously successful read using its existing unexpired login. Restore the synthetic membership and grant to the agreed fixture state and log both clients out. | Both revocations report inactive. The active list excludes the account. Member access is denied without waiting for token expiry. |

### Staging transfer fixture

Product enrollment preserves a former membership and refuses rejoining or transfer. This walkthrough simulates the already-approved access policy when a member’s current department changes. The staging operator needs the private IDs of the designated member and both disposable departments, the member’s exact synthetic sign-in email and a staging admin connection. Record the starting role, department, grant state and an old focus ID. Confirm both departments are active and the member is an ordinary member in A.

1. Connect `psql` to the verified staging target as `lantern_stage_admin`. Set `member_id`, `member_email`, `from_id` (A) and `to_id` (B) with `\set` from the private fixture record. Run the transaction with `\set phase end`. The member stays in A with membership ended. Retry the previously successful read from your walkthrough with its original valid arguments. Expect HTTP 403 and no member or department data.
2. Run the same transaction with `\set phase activate`. It activates the ended member in B. Return to the walkthrough you started for its B reads and revocation checks. The transfer itself changes no grants. Each write checks the staging role, synthetic account, both fixture departments and expected membership state under the membership lock. A mismatch rolls back.
3. For cleanup, swap the two department IDs. Repeat `end` in B followed by `activate` in A. Verify the original focus is visible in A’s browser. If you created a focus in B, verify it stays in B. Restore the starting grant states and record cleanup. On interruption, inspect the account and grant before resuming.

```sql
\set ON_ERROR_STOP on
BEGIN;
SELECT pg_advisory_xact_lock(603106);
WITH changed AS (
  UPDATE lantern.memberships m
     SET department_id = CASE WHEN :'phase' = 'activate' THEN dst.id ELSE src.id END,
         deleted_at = CASE WHEN :'phase' = 'end' THEN now() ELSE NULL END
    FROM lantern.departments src, lantern.departments dst, lantern.users u
   WHERE current_user = 'lantern_stage_admin'
     AND m.user_id = :'member_id'::uuid AND u.id = m.user_id
     AND lower(btrim(u.email)) = lower(btrim(:'member_email'))
     AND u.suspended_at IS NULL AND m.role = 'member'
     AND ((:'phase' = 'end' AND m.deleted_at IS NULL)
       OR (:'phase' = 'activate' AND m.deleted_at IS NOT NULL))
     AND src.id = :'from_id'::uuid AND src.id = m.department_id
     AND dst.id = :'to_id'::uuid AND dst.id <> src.id
     AND src.name LIKE 'MCP QA %' AND dst.name LIKE 'MCP QA %'
     AND src.deleted_at IS NULL AND dst.deleted_at IS NULL
  RETURNING 1
)
SELECT count(*) = 1 AS fixture_changed FROM changed \gset
\if :fixture_changed
  COMMIT;
\else
  ROLLBACK;
  \echo 'Fixture did not match. Check the starting state before continuing.'
\endif
```

## Find coverage

The two focus read tools implement [FOC-1 and FOC-2](inventory.md#position-focuses). The list supplies IDs, titles, periods, statuses and versions so a client can ask which focus the member means. The document supplies its saved version, submission state, and objective and goal numbers. The `submitted` boolean compares the saved version with `latestRequestedVersion`. Confirmation itself creates a new version. A confirmed focus can therefore have `submitted: false` and a previous submitted version. A historical confirmed focus without a recorded request has `latestRequestedVersion: null`. Use `status` to identify confirmation.

The numbers are meaningful within that ID and version. A client should refetch when the version changes. The hosted walkthrough checks that a real client presents the choices and opens the intended goal. [Find issue and acceptance criteria](https://github.com/JesusFilm/lantern/issues/332)

[Draft writes](#draft-tool-contract) reject stale selections. Use [Reply](#exchange-notes) to read and post review notes. The broader Access design, including other delegated capabilities, remains in [#252](https://github.com/JesusFilm/lantern/issues/252).

## Verification and release

The [local checks](../development/testing.md#local-and-pr-coverage) use synthetic sign-ins, locally signed tokens, Chromium and isolated PostgreSQL. Forge Auth also exercises real provider code and signed tokens against disposable PostgreSQL. Record actual passes, failures and skips on the PR. For hosted tests record both revisions, flags, consent prompts, tools seen and each step’s outcome. Omit private IDs, credentials, callback URLs and work content. Jaco completes staging and later production testing before QA handoff.

## Release

For Reply follow the [schema 35 release procedure](../operations/releasing.md#review-discussion-through-mcp). Revoke `reviewDiscussion` to withdraw one person’s access to both discussion tools. Disabling the flag preserves discussion history and grants.

For Lead view follow the [schema 34 release procedure](../operations/releasing.md#lead-view-through-mcp). Disabling `lead-read-mcp` blocks Lead view but preserves grants. To prevent access from returning when the flag is enabled again, revoke individual grants before disabling it.

For Send follow the [schema 33 release procedure](../operations/releasing.md#review-requests-through-mcp). Disabling `member-send-mcp` preserves requests and grants. For Draft follow the [schema 30 release procedure](../operations/releasing.md#draft-authoring-schema-30). Disabling `member-draft-mcp` hides authoring and the draft grant tools while preserving grant history and read access. Revoke an individual write grant to withdraw one person’s delegated editing access.
