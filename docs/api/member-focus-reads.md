# Read my position focuses through MCP

A member can ask an MCP client to list their position focuses and open one by ID. Lantern checks the consented scope, the account’s active focus-read grant, and authority over the record on every call. A grant follows the account across transfers. The member can read only their own focuses in their current active department. Revoking the grant takes effect on the next call with the same token.

## Environment and roles

| Environment | OAuth resource | Default for `member-focus-mcp` |
| --- | --- | --- |
| Staging | `https://lantern-staging.up.railway.app/mcp` | On |
| Production | `https://ds-lantern.jesusfilm.org/mcp` | Off. Preserve any explicitly approved preview. |
| Local with JFP One | `http://localhost:4391/mcp` | Off. Opt in for a local integration. |

Use schema 28 or later, the matching canonical `APP_ORIGIN`, and the JFP One `lantern-mcp` resource registration for that URL. The hosted issuer is `https://auth.jesusfilm.org/api/auth` for both hosted Lantern environments. Forge registers the scope on the resource. Each client then requests the scope for its own role. Existing dynamic registrations may need replacing to add the scope. [Forge consent registration](https://github.com/JesusFilm/forge/pull/3641)

| Role | Scope and consent | Lantern prerequisites |
| --- | --- | --- |
| Owner administering grants | `lantern:admin`, **Administer Lantern** | A uniquely linked, unsuspended account on the environment’s `LANTERN_ADMIN_API_OWNER_EMAILS` list. Enable both `owner-api` and `member-focus-mcp` for this owner. |
| Member reading focuses | `lantern:focus:read`, **Read my position focuses** | A uniquely linked, approved, unsuspended account, an active department membership, an active grant and `member-focus-mcp` enabled for this member. A career lead using this scope reads their own work under the same rules. |

Set explicit overrides in `LANTERN_FEATURES`. For `preview`, include the intended identities in `LANTERN_PREVIEW_EMAILS` for the features they need. Grant management requires the owner API. Member reads with an existing grant can continue when the owner API is disabled. [Feature flag configuration](../development/feature-flags.md)

## Register and consent on staging

Use two local MCP server entries and separate browser profiles for the synthetic owner and member. First sign in to the staging Lantern web app through JFP One with each identity to establish its account link. For an unregistered member, the owner can use `approvals.add` for the designated synthetic email before first sign-in. Use a career-lead browser session to enroll the member in the test department. [Owner setup](owner-onboarding.md) · [Account and role administration](owner-people.md)

When both flags are active, public metadata advertises both scopes. A signed-out MCP challenge suggests the member scope. Owners must explicitly request `lantern:admin` in their client configuration. Add both entries to the Mac’s Codex configuration.

```toml
[mcp_servers.lantern-stage-owner]
url = "https://lantern-staging.up.railway.app/mcp"
scopes = ["lantern:admin"]

[mcp_servers.lantern-stage-member]
url = "https://lantern-staging.up.railway.app/mcp"
scopes = ["lantern:focus:read"]
```

1. Run `codex mcp login lantern-stage-owner --oauth-client-registration dcr`. Sign in as the synthetic allowlisted owner and approve **Administer Lantern**.
2. Run `codex mcp login lantern-stage-member --oauth-client-registration dcr`. Sign in as the test member and approve **Read my position focuses**. If this flow requests owner administration, stop and check the server entry, selected account and registration.
3. Start a fresh client session for discovery after login or a grant change. Direct calls to a previously discovered tool still recheck the grant. If a stale client registration rejects the scope, log out of that server entry, register afresh with the role-specific scope and consent again. Keep client credentials, token material, private identities and callback URLs out of QA reports.

## Grant access

| Owner action | MCP call and arguments | REST equivalent | Expected result |
| --- | --- | --- | --- |
| Find the registered member | `accounts.find` with `{"email":"<member email>"}` | `GET /api/v1/accounts?email=…` | Exact linked account ID for the next calls |
| List active grants | `agentAccess.listFocusRead` with `{}` | `GET /api/v1/agent-access/focus-read` | `grants` contains active account IDs and their granting actor and time |
| Grant read access | `agentAccess.grantFocusRead` with `{"id":"<account UUID>"}` | `PUT /api/v1/agent-access/focus-read/:id` | `active: true`. Repeating the call keeps one active grant. |
| Revoke read access | `agentAccess.revokeFocusRead` with the same `id` | `DELETE /api/v1/agent-access/focus-read/:id` | `active: false`. The account drops from the active list. |

## Open my focus

Use two disposable staging departments whose names begin with `MCP QA `, a designated synthetic member enrolled in A and a peer in A. Reserve B for this run. Prepare two similarly titled member focuses in A with different periods and a peer focus. Use a draft with at least one objective and SMART goal and a confirmed focus. Keep their IDs and the member’s starting grant state privately for the run.

| Step | Action | Expected result |
| --- | --- | --- |
| 1. Check rollout | Read staging `/health` headers and `/.well-known/oauth-protected-resource`. | Revision matches the release and schema is at least 28. Metadata names the canonical staging resource and advertises both scopes when both features are enabled. |
| 2. Check consent before grant | With the member consented and the disposable account ungranted, attempt member MCP setup or `focuses.list`. | HTTP 403. Consent alone yields no tool data. |
| 3. Grant and discover | As owner, find the member’s account, grant access twice and list grants. As member, request `tools/list`. | One active grant. The member-only client discovers exactly `focuses.list` and `focuses.get`, both with `readOnlyHint: true`. |
| 4. Choose and read | Call `focuses.list` with `{}`. Ask for the ambiguous title. Choose the intended period, then call `focuses.get` with `{"id":"<chosen focus UUID>"}`. | Surface both choices with IDs, title, dates and draft/confirmed status. Open the chosen document. Match wording, saved version, submission state, one-based objective number and goal number within that objective to Lantern. |
| 5. Refresh and check isolation | Submit the current draft in the browser and read it again. Save another version and refetch before selecting a numbered goal. Try the peer’s known focus ID in the member client. | `submitted` reflects the current saved version. Redisplay choices after a version change. The peer is absent from the list and the direct read returns `focus_not_found` with no document. |
| 6. Transfer | Use the operator fixture below to end membership in A, retry the read while unenrolled, then activate membership in B. List again, try the old focus ID, create a synthetic focus in B through Lantern and open its ID with the same MCP login. | While unenrolled the call is denied. Before creating a focus in B, a fresh B membership with no B focuses returns an empty list. The old ID remains unavailable. B’s new focus is readable under the original grant. |
| 7. Revoke and clean up | As owner, revoke twice and list grants. Immediately repeat the member’s previously successful read using its existing unexpired login. Restore the synthetic membership and grant to the agreed fixture state and log both clients out. | Both revocations report inactive. The active list excludes the account. Member access is denied without waiting for token expiry. |

### Staging transfer fixture

Product enrollment preserves a former membership and refuses rejoining or transfer. This walkthrough simulates the already-approved access policy when a member’s current department changes. The staging operator needs the private IDs of the designated member and both disposable departments, the member’s exact synthetic sign-in email and a staging admin connection. Record the starting role, department, grant state and an old focus ID. Confirm both departments are active and the member is an ordinary member in A.

1. Connect `psql` to the verified staging target as `lantern_stage_admin`. Set `member_id`, `member_email`, `from_id` (A) and `to_id` (B) with `\set` from the private fixture record. Run the transaction with `\set phase end`. The member stays in A with membership ended. Retry the previously successful member read now. Expect HTTP 403 and no focus data.
2. Run the same transaction with `\set phase activate`. It activates the ended member in B. Perform the B reads and revocation in steps 6–7. Each write checks the staging role, synthetic account, both fixture departments and expected membership state under the membership lock. A mismatch rolls back.
3. For cleanup, swap the two department IDs. Repeat `end` in B followed by `activate` in A. Verify the original focus is visible in A’s browser and B’s focus stays in B. Restore the starting grant state and record cleanup. On interruption, inspect the account and grant before resuming.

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

The owner/member PostgreSQL integration suite checks the protocol, policy and returned data using locally signed tokens. Forge’s Auth tests cover registration, consent and the signed claims for both environment-specific resources. See the two PRs for checks actually run at each revision. [Lantern verification](https://github.com/JesusFilm/lantern/pull/369) · [Forge verification](https://github.com/JesusFilm/forge/pull/3641)

**Hosted checks for Jaco or QA.** Use real JFP One sign-in on staging for the two role-specific consent flows and the walkthrough above. Record both deployed revisions, flag states, observed tool names and pass/fail/skip per step, including a reason for any skip. The two similarly titled focuses exercise how the real client presents a choice. Inline test fixtures and unsigned discovery do not exercise that interaction.

## Release

Merge and deploy the Forge registration before the Lantern release. Hold Lantern automatic production promotion before merge. Follow the manual schema-change procedure for schema 28, including real staging sign-in before promoting that SHA. Staging uses its default member flag unless explicitly overridden. Keep production restricted to off or its already approved preview. Jaco owns wider exposure and the later production walkthrough. Disabling the member flag pauses member reads and hides grant administration while retaining grant history. [Release procedure](../operations/releasing.md#manual-release-and-schema-changes)
