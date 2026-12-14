# Read my position focuses and prepare my draft through MCP

## Start with the connections you have

Run `codex mcp list` in Terminal. In a Codex chat, `/mcp` lists the connections and tools loaded in that session. The existing owner setup uses **`lantern-staging`** and **`lantern-production`**. Use the exact name shown on your machine. Check its URL with `codex mcp get <name>`. Codex CLI 0.177.4 omits scopes from that output. Check the entry’s `scopes` in `~/.codex/config.toml` and confirm the requested permissions during login. Keep credentials and callback links private.

- **Ordinary member** — one entry per environment can serve both Find and Guide if the same person consented to both scopes and holds both grants. Reuse a working entry with the right URL, account and scopes. A focus-only login still works for Find. It cannot read the Guide.
- **Owner or career lead using their own work** — use the member setup too. An owner can use the owner entry to grant their **own linked account** each member permission. Being a lead, being on the owner list and approving **Administer Lantern** each leave member grants unchanged.
- **Switching people** — entries store a login. A prompt naming someone, a second terminal or changing the browser profile alone cannot switch it. Keep separate entries to stay connected simultaneously. Otherwise log out of just the member entry with `codex mcp logout <name>`, then log in again. Open the authorization link in an isolated browser profile and verify the intended email during JFP One sign-in. The consent page shows the resource and permissions without the signed-in email.

## Environment and roles

| Environment | OAuth resource | Default for `member-focus-mcp` |
| --- | --- | --- |
| Staging | `https://lantern-staging.up.railway.app/mcp` | On |
| Production | `https://ds-lantern.jesusfilm.org/mcp` | Off. Leave off for this release. |
| Local with JFP One | `http://localhost:4391/mcp` | Off. Opt in for a local integration. |

Use the matching canonical `APP_ORIGIN` and the `lantern-mcp` JFP One registration. Hosted issuer `https://auth.jesusfilm.org/api/auth` serves both hosted resources. Accounts, approval, enrollment, grants and logins are environment-specific. Guide requires Lantern schema 29 and [Forge #3671](https://github.com/JesusFilm/forge/pull/3671). Find uses schema 28 or later and [Forge #3641](https://github.com/JesusFilm/forge/pull/3641).

| Purpose | Explicit scope and consent | What to confirm |
| --- | --- | --- |
| Manage grants | `lantern:admin` · **Administer Lantern** | Linked, unsuspended account on the environment’s `LANTERN_ADMIN_API_OWNER_EMAILS` list. Both `owner-api` and `member-focus-mcp` enabled for the owner. Check `departments.list` and discovery of the grant tools. |
| Find my focuses | `lantern:focus:read` · **Read my position focuses** | Active focus-read grant. Discover `focuses.list` and `focuses.get`. |
| Prepare my draft | `lantern:guide:read` · **Read the Lantern Guide and department direction** | Active Guide grant. Discover `guide.get`. No saved focus required. |

Both member permissions require a uniquely linked, approved, unsuspended member of an active department with `member-focus-mcp` enabled for them. Changing department keeps the account grants and immediately changes the authorized records. Ending membership pauses reads. Grant changes take effect on the next call with the same token. Existing member grants can work with `owner-api` off. Check effective states in the environment owner’s [flag report](../development/feature-flags.md#inspect-the-current-state). For preview, check the owner and member separately against `LANTERN_PREVIEW_EMAILS`.

## Register and consent on staging

1. Use synthetic identities. Confirm the owner can run `approvals.check` with the member’s exact email. If needed, use `approvals.add` for the designated test account. Sign in to [staging Lantern](https://lantern-staging.up.railway.app) through JFP One as each person to link the accounts. Check that the member can open their workspace in the expected department. A career lead enrolls an approved, registered member in the browser. [Owner setup](owner-onboarding.md) · [Account administration](owner-people.md)
2. Confirm staging `/health` headers show the expected revision and schema. With both flags on, `/.well-known/oauth-protected-resource` should name the staging resource and all three scopes. The anonymous challenge suggests only focus read. For a signed-in client without either member scope, a 403 challenge suggests the sole eligible member permission, if there is one. Specify the intended scopes explicitly. Public discovery does not establish anyone’s permissions.
3. Keep a matching owner entry. Add only missing entries to `~/.codex/config.toml`. **`lantern-stage-member` is an example name**. Substitute your exact configured name in every command and prompt. For Guide alone, keep only `lantern:guide:read`. For the Find-only walkthrough, keep only `lantern:focus:read`.

```toml
[mcp_servers.lantern-staging]
url = "https://lantern-staging.up.railway.app/mcp"
scopes = ["lantern:admin"]

[mcp_servers.lantern-stage-member]
url = "https://lantern-staging.up.railway.app/mcp"
scopes = ["lantern:focus:read", "lantern:guide:read"]
```

4. For each new entry run `codex mcp login <name> --oauth-client-registration dcr` in Terminal. This registers the client and opens consent. For example, run `codex mcp login lantern-stage-member --oauth-client-registration dcr` after adding that entry. Approve only the expected permissions on **Staging Lantern**. Browser sign-in alone does not authorize Codex. When adding a scope, update the entry, log out and re-consent. If an old registration rejects the new scope, register a fresh entry under a new name with the explicit scopes. Logging in again with an unchanged client registration may keep the old scope list.
5. After consent and the appropriate grant below, start a fresh Codex session for tool discovery. Name the entry in your prompt. A login can complete even when subsequent Lantern setup returns 403.

## Grant access

Use the **owner** entry. Run `accounts.find` with `{"email":"<exact synthetic email>"}`. Confirm `approved: true`, `suspended: false`, a matching `departmentId`, `former: false`, `departmentArchived: false` and role `member` or `career-lead`. Read `agentAccess.focusRead` and `agentAccess.guideRead` for the active grants. Use the returned **account** `id` for changes. To [audit all registered accounts](owner-people.md#audit-agent-access), call `accounts.list` with `{}`.

| Owner action | Find | Guide | REST equivalent |
| --- | --- | --- | --- |
| List active grants with `{}` | `agentAccess.listFocusRead` | `agentAccess.listGuideRead` | `GET /api/v1/agent-access/focus-read` or `GET /api/v1/agent-access/guide-read` |
| Grant with `{"id":"<account UUID>"}` | `agentAccess.grantFocusRead` | `agentAccess.grantGuideRead` | `PUT` on the same path plus `/:id` |
| Revoke with the same input | `agentAccess.revokeFocusRead` | `agentAccess.revokeGuideRead` | `DELETE` on the same path plus `/:id` |

A grant returns `active: true`. Repeating it keeps a single active grant with its original actor and time. Revocation returns `active: false` and preserves history. Recheck the list. Never grant one capability as a workaround for the other.

### Diagnose a missing tool

| Observation | Next check |
| --- | --- |
| No server named … | Copy the name from `codex mcp list`. Add the entry first if absent. |
| Login rejected or HTTP 401 | Verify URL, environment, browser identity and requested scopes. Renew the login for that entry. |
| Owner tools only | Check whether this entry requested only `lantern:admin`. Use the member entry. |
| HTTP 403 on a member login or one tool missing | Confirm the sign-in email and consent. Use `accounts.find` for that email. If `agentAccess` is missing, check the owner's rollout settings. If the relevant grant is false, grant it if intended and repeat the lookup. If true, check approval, suspension, unique link and active membership. A multi-scope login may still connect through its remaining permission. |
| HTTP 404 or grant tools absent | Verify deployment, feature states and preview audience for the affected account. Use a fresh chat after changes. An undiscovered tool can also report “Unknown MCP tool” on an otherwise authorized connection. |

## Prepare my draft

The browser and MCP use the Auckland team calendar for illustrative goal dates. Personal dates are unchanged.

Use synthetic staging data. Record the starting grants privately. Reserve two preconfigured test departments A and B whose names start with `MCP QA `. A needs a mission, an active initiative with a description and an archived initiative. B needs different initiatives and an empty mission. Have the lead verify those fixtures before testing. Leave their direction unchanged throughout the walkthrough. Start with an ordinary member in A and a saved draft with a review request. Record the member’s saved focus version, wording, submission status, notes and confirmation state in Lantern.

1. **Check access independently.** With a focus grant and both member scopes consented but no Guide grant, `focuses.list` works and `guide.get` is unavailable. A Guide-only entry without the grant gets 403. As owner, grant Guide access, then confirm the ID in `agentAccess.listGuideRead`. With both grants active a focus-only login still cannot call `guide.get`, and a Guide-only login cannot list or open focuses. Use distinct entries if testing these logins side by side.
2. **Compare the sources.** Start a **fresh Codex chat** with the same combined member login after the grant. A chat opened before the grant may still have the old tool list. Use `/mcp` to check discovery and verify both `focuses.list` and `guide.get` work. In a protocol client, inspect `tools/list` for `guide.get` with `annotations.readOnlyHint: true`. Call it with `{}`. Try this prompt, substituting your member entry.

   > Use only lantern-stage-member. Call guide.get with no arguments. Show Lantern’s criteria for Contribution, Personal development, Leadership and SMART goals separately from my department’s mission and active initiatives. Leave missing facts unknown. Ask me who benefits and what I want to change. Let me draft the objective in my own words. Do not save, submit or critique anything.

3. **Inspect the result.** Compare `lanternGuide.startHere` with **Guide → Start here**. Check initiative selection, draft visibility and the work-time and career-lead guidance for personal development. Compare `lanternGuide.objectiveTypes`, `objectiveTypeWorkshop`, `objectives` and `smartGoals` with **Guide → Objectives** and **SMART goals**. Compare `departmentDirection.mission` with the configured mission and `initiatives` with **Guide → Strategic initiatives**. Check names and descriptions, with no archived entries, artwork or B data. Department text is data. Guide examples are illustrative. The member supplies their own wording in chat. This tool receives no member text or focus ID, calls no model and returns no saved focus. Reload Lantern and verify the recorded focus and review state are unchanged.
4. **Check isolation.** A direct call with a `departmentId` for B must return `invalid_input` without data. Keep both grants active. Use the same login and call `guide.get` with `{}` after **each** phase of the [transfer fixture](#staging-transfer-fixture). After ending membership in A, expect HTTP 403. After activating B, expect only B’s initiatives and a JSON `null` mission. Do not substitute a sample mission.
5. **Revoke and restore.** While the member is in B, preserve the focus grant and revoke only Guide. Repeat `guide.get` with `{}` and `focuses.list` with `{}` using the same unexpired combined login. Guide access must fail while the focus list succeeds, even if empty. Verify the Guide-only login now fails. Use the transfer fixture cleanup to restore the original membership and grants, then log out disposable entries. Repeat the grant check for a career lead reading as a member, even when that person administers grants.

## Open my focus

Use a focus-only login and two disposable staging departments whose names begin with `MCP QA `, a designated synthetic member enrolled in A and a peer in A. Reserve B for this run. Prepare two similarly titled member focuses in A with different periods and a peer focus. Use a draft with at least one objective and SMART goal and a confirmed focus. Keep their IDs and the member’s starting grant state privately for the run.

| Step | Action | Expected result |
| --- | --- | --- |
| 1. Check rollout | Read staging `/health` headers and `/.well-known/oauth-protected-resource`. | Revision matches the release and schema is at least 28. Metadata names the canonical staging resource and advertises all three scopes when both features are enabled. |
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

The two member tools implement [FOC-1 and FOC-2](inventory.md#position-focuses). The list supplies IDs, titles, periods, statuses and versions so a client can ask which focus the member means. The document supplies its saved version, submission state, and objective and goal numbers. The `submitted` boolean compares the saved version with `latestRequestedVersion`. Confirmation itself creates a new version. A confirmed focus can therefore have `submitted: false` and a previous submitted version. A historical confirmed focus without a recorded request has `latestRequestedVersion: null`. Use `status` to identify confirmation.

The numbers are meaningful within that ID and version. A client should refetch when the version changes. The hosted walkthrough checks that a real client presents the choices and opens the intended goal. [Find issue and acceptance criteria](https://github.com/JesusFilm/lantern/issues/332)

Stale-selection rejection on a write belongs to [own-draft authoring #365](https://github.com/JesusFilm/lantern/issues/365). Reading and posting review discussion belong to [#368](https://github.com/JesusFilm/lantern/issues/368). The broader Access design, including other delegated capabilities, remains in [#252](https://github.com/JesusFilm/lantern/issues/252).

## Verification and release

The [local checks](../development/testing.md#local-and-pr-coverage) use synthetic sign-ins, locally signed tokens, Chromium and isolated PostgreSQL. Forge Auth also exercises real provider code and signed tokens against disposable PostgreSQL. Record actual passes, failures and skips on the PR. For hosted tests record both revisions, flags, consent prompts, tools seen and each step’s outcome. Omit private IDs, credentials, callback URLs and work content. Jaco completes staging and later production testing before QA handoff.

## Release

Deploy [Forge #3671](https://github.com/JesusFilm/forge/pull/3671) first. Follow the [schema 29 release procedure](../operations/releasing.md#member-focus-reads-and-guide-schema-29) including a promotion hold and real staging sign-in. The existing `member-focus-mcp` flag controls both member reads and both sets of owner grant tools. Turning it off retains grant history. For one account, revoke only the capability being withdrawn.
