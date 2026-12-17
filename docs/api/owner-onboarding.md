# Enable and verify Lantern owner access

For everyday use, start with [MCP access in Codex CLI and Claude Code](mcp-access.md). It covers registering, signing in and out, member grants, switching people and troubleshooting. This page covers the environment operator’s setup and the two-account rollout checks on a Mac.

The owner API covers [department administration](department-lifecycle.md) and [people and sign-in approvals](owner-people.md). The production environment owner coordinates initial activation in [#270](https://github.com/JesusFilm/lantern/issues/270).

## Environment owner setup

1. Confirm the Lantern revision is deployed and JFP One is serving the Lantern
   registration from [Forge #3345](https://github.com/JesusFilm/forge/pull/3345).
   Staging uses `https://lantern-staging.up.railway.app/mcp` as the OAuth resource.
   For a local reproduction with real JFP One, use the registered
   `http://localhost:4391/mcp` and set `APP_ORIGIN=http://localhost:4391`.
2. With authorization to configure the environment, add `owner-api=on` to the
   webapp's `LANTERN_FEATURES`, keeping its other entries. Set
   `LANTERN_ADMIN_API_OWNER_EMAILS` privately to the exact verified email
   addresses of its owners, comma-separated. Lantern trims and lowercases each
   entry. Deployment preflight checks the list when the flag is enabled.
   An empty list grants nobody access. Leave
   `LANTERN_FLAG_OWNER_EMAIL` for the separate browser flag report.
3. Link both test accounts in Lantern. If an account is new, approve its exact
   email in staging using the operator command
   `npm run access:ops -- approve-email owner@example.test` with the exact synthetic email and verified staging admin configuration, then have the person complete one successful JFP One browser
   sign-in on staging. An account that already signed in through JFP One is
   linked. The API uses that stored link and the owner list on every call.
   Active membership and continuing browser approval are unnecessary for the
   owner read. Use only synthetic staging data.
4. For a staging settings change, follow the
   [release procedure](../operations/releasing.md#normal-automatic-release) and
   [feature flag procedure](../development/feature-flags.md#change-a-features-state)
   for fresh deployment evidence.

## Sign in with Codex on a Mac

Use the [Codex registration and login table](mcp-access.md#codex-cli) for `lantern-staging` on the Mac. For Claude, use the [Claude Code table](mcp-access.md#claude-code). Use the owner entry with only `lantern:admin` for both identities in this check.

1. As the linked owner, approve **Administer Lantern**. Start a fresh chat and ask only that entry to call `departments.list` with no arguments. Verify active departments only, with ID and name.
2. Log out of that entry. In another browser profile, sign in and consent with a second linked account outside the owner list. Start a new chat. Confirm setup refuses the non-owner without exposing tools or department data. Log out and restore the intended owner login.
3. Record both revisions, client and browser versions, consent outcomes, and result or HTTP status for both accounts. Omit IDs, names, private account details, credentials and callback URLs.

A REST client uses a JFP One access token for the same resource and scope in the `Authorization: Bearer` header to [read departments](README.md#owner-department-list).

## Production activation on a Mac

If owner access is already enabled, use the [MCP sign-in guide](mcp-access.md). The steps below are for an authorized initial rollout only.

For the initial rollout, keep `owner-api` off or unset while deploying the
production-capable revision. Run these anonymous checks on the Mac and compare the results with the effective member flag.

| `member-focus-mcp` while `owner-api` is off | GET departments | POST MCP | GET discovery |
| --- | --- | --- | --- |
| Off or unset in production | 404 | 404 | 404 |
| Preview or on | 404 | 401 with a member read-scope challenge | 200 advertising `lantern:focus:read` and `lantern:guide:read`, plus `lantern:focus:write` if `member-draft-mcp` is on or in preview and `lantern:review:request` if `member-send-mcp` is on or in preview. Add `lantern:lead:read` if `lead-read-mcp` is on or in preview and `lantern:review:discuss` if `review-discussion-mcp` is on or in preview |

```sh
lantern_origin='https://ds-lantern.jesusfilm.org'
curl -q -sS --max-time 20 -o /dev/null -w 'GET departments  %{http_code}\n' "$lantern_origin/api/v1/departments"
curl -q -sS --max-time 20 -o /dev/null -w 'POST MCP  %{http_code}  %header{www-authenticate}\n' -X POST "$lantern_origin/mcp"
curl -q -sS --max-time 20 -w '\nGET discovery  %{http_code}\n' "$lantern_origin/.well-known/oauth-protected-resource"
```

Confirm the Forge registration for the exact production resource, the
`lantern-mcp` app, the `production` token claim and the `lantern:admin` scope.
Both test accounts must have signed in to Lantern through JFP One. Include
only intended owners in `LANTERN_ADMIN_API_OWNER_EMAILS`. The linked non-owner
can stay unassigned to a department.

Confirm who can disable access. Compare every REST operation and MCP tool
behind `owner-api` in the deployed revision with the set the owner approved.
Schema 26 enables the [department lifecycle](department-lifecycle.md) under the existing flag. On first activation set `owner-api=on` in the production web service’s `LANTERN_FEATURES`,
preserving the other entries. After redeployment, check discovery.

```sh
curl -q -fsS --max-time 20 -w '\n' "$lantern_origin/.well-known/oauth-protected-resource"
```

The public response advertises the resource `https://ds-lantern.jesusfilm.org/mcp`
and scope `lantern:admin` to every account. Lantern checks owner access at MCP
setup. For rollout verification, use the [production owner login](mcp-access.md#codex-cli) with the linked
non-owner first. After successful consent, check for HTTP 403 during setup
with `Lantern owner access is required.` and no department data. If the CLI
reports only the status, record the denial reason as unconfirmed. For
`insufficient_scope`, reconnect with `lantern:admin` and repeat the check.
If any department data appears, immediately set
`owner-api=off` and repeat the three probes after redeployment. Use the expected results above for the effective member flag. After
the expected denial, log out and repeat with the owner in a separate browser
profile. [Two-account checklist and cleanup in #270](https://github.com/JesusFilm/lantern/issues/270)
