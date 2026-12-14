# Set up Lantern owner API and MCP access

Start with `codex mcp list` and check the existing URL with `codex mcp get <name>`. Check the entry’s `scopes` separately in `~/.codex/config.toml`. The configured owner names used here are `lantern-staging` and `lantern-production`. Reuse them when the URL, owner scope and account match. Names are local. Check the selected connection in a new chat with `/mcp`.

Use the same JFP One account for Lantern browser sign-in and agent consent.
With `owner-api` enabled, a linked owner can manage departments, approve sign-in
emails, look up accounts, manage career leads, and suspend or reinstate accounts.
See the [department lifecycle and audit check](department-lifecycle.md#verify-on-staging-and-production)
for schema 26 and the [owner-access tools and staging walkthrough](owner-people.md)
for schema 27. Schema 28 adds own-focus grants and schema 29 adds independent Guide grants. For your own member work, consent on a member entry and explicitly grant your own linked account access, even as a career lead. With grant administration enabled, check `agentAccess` in `accounts.find` for one email or [audit all registered accounts](owner-people.md#audit-agent-access) with `accounts.list`. [Grant or diagnose access](member-focus-reads.md#grant-access) · [Prepare my draft](member-focus-reads.md#prepare-my-draft)
The production environment owner coordinates activation and verification in
[#270](https://github.com/JesusFilm/lantern/issues/270).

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
   email in staging using the normal `access:ops approve-email` operator
   procedure, then have the person complete one successful JFP One browser
   sign-in on staging. An account that already signed in through JFP One is
   linked. The API uses that stored link and the owner list on every call.
   Active membership and continuing browser approval are unnecessary for the
   owner read. Use only synthetic staging data.
4. For a staging settings change, follow the
   [release procedure](../operations/releasing.md#normal-automatic-release) and
   [feature flag procedure](../development/feature-flags.md#change-a-features-state)
   for fresh deployment evidence.

## Sign in with Codex on a Mac

Run Codex and open the authorization link on the Mac. If missing, add the server to your
local Codex configuration (`~/.codex/config.toml`).

```toml
[mcp_servers.lantern-staging]
url = "https://lantern-staging.up.railway.app/mcp"
scopes = ["lantern:admin"]
```

Run `codex mcp login lantern-staging --oauth-client-registration dcr`. In the
browser, choose the linked owner account, review the consent for Lantern and
approve **Administer Lantern**. The browser returns to Codex on the Mac. Start a
fresh local Codex session, then ask it to call Lantern's `departments.list` tool.
The result contains only each active department's ID and name. See
[Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).

To test denial, run `codex mcp logout lantern-staging` and use a separate browser
profile or Google session to sign in and consent with the second linked account.
Keep that account out of `LANTERN_ADMIN_API_OWNER_EMAILS`. Start a fresh Codex
session and check that Lantern refuses access without listing tools or returning
department data. Record both revisions, Mac/browser details, consent outcomes and
the result or HTTP status for both accounts. Report the returned fields and
absence of archived departments without copying IDs, names, account details,
tokens, cookies or callback URLs into the evidence. VM-over-SSH login is a
follow-up.

For a REST client, use an OAuth client authorized through JFP One for the same
resource and scope, and send its access token in the `Authorization: Bearer`
header to `GET /api/v1/departments`. See the [response contract](README.md#owner-department-list).

## Production activation on a Mac

If production owner access is already enabled, go directly to
[Codex CLI](#codex-cli) or [Claude Code](#claude-code) to connect a new Mac
or reconnect an existing entry. The commands below cover Codex CLI 0.164.0
and Claude Code 2.1.332 on macOS.

For the initial rollout, keep `owner-api` off or unset while deploying the
production-capable revision. Run these anonymous checks on the Mac and compare the results with the effective member flag.

| `member-focus-mcp` while `owner-api` is off | GET departments | POST MCP | GET discovery |
| --- | --- | --- | --- |
| Off or unset in production | 404 | 404 | 404 |
| Preview or on | 404 | 401 with a member read-scope challenge | 200 advertising `lantern:focus:read` and `lantern:guide:read` |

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
setup. For rollout verification, use the Codex steps below with the linked
non-owner first. After successful consent, check for HTTP 403 during setup
with `Lantern owner access is required.` and no department data. If the CLI
reports only the status, record the denial reason as unconfirmed. For
`insufficient_scope`, reconnect with `lantern:admin` and repeat the check.
If any department data appears, immediately set
`owner-api=off` and repeat the three probes after redeployment. Use the expected results above for the effective member flag. After
the expected denial, log out and repeat with the owner in a separate browser
profile. [Two-account checklist and cleanup in #270](https://github.com/JesusFilm/lantern/issues/270)

### Codex CLI

For first-time setup, add this entry once to `~/.codex/config.toml`.

```toml
[mcp_servers.lantern-production]
url = "https://ds-lantern.jesusfilm.org/mcp"
scopes = ["lantern:admin"]
```

Verify the URL with `codex mcp get lantern-production`. **To connect or
reconnect an existing entry**, run the following command and approve
**Administer Lantern** in the intended account’s browser profile.

```sh
codex mcp login lantern-production --oauth-client-registration dcr
```

After Terminal confirms login, start a fresh chat and call the tool.

```sh
codex 'Use only the lantern-production MCP server. Call departments.list with no arguments. Report the status or error and the department field names only. Omit department IDs and names.'
```

Exit the chat and run `codex mcp logout lantern-production` to disconnect or
switch accounts. Keep the entry for the next login. To remove a test-only
entry after logout, run `codex mcp remove lantern-production`.

### Claude Code

Pin the owner OAuth scope when adding the HTTP server. This works with both owner and member tools enabled. The configuration scope `user` saves the entry privately for this user. The OAuth setting `oauth.scopes` selects the owner permission. [Claude Code OAuth scope configuration](https://code.claude.com/docs/en/mcp#restrict-oauth-scopes)

```sh
claude mcp add-json --scope user lantern-production '{"type":"http","url":"https://ds-lantern.jesusfilm.org/mcp","oauth":{"scopes":"lantern:admin"}}'
```

For an existing unscoped entry, run `claude mcp logout lantern-production`, then `claude mcp remove --scope user lantern-production` and repeat the add command above. For staging use a distinct server name and the canonical staging URL. Member entries request `lantern:focus:read` for Find or `lantern:guide:read` for Guide. [Member setup and role checks](member-focus-reads.md#register-and-consent-on-staging)

Connect or reconnect with the following command. Open the authorization link
in the linked owner’s browser profile and approve **Administer Lantern**.

```sh
claude mcp login lantern-production
```

Once Terminal confirms login, start a fresh Claude session. If Claude asks
for permission to call the tool, approve it once.

```sh
claude 'Use only the lantern-production MCP server. Call departments.list with no arguments. Report whether the call succeeded and the department field names only. Omit department IDs and names.'
```

The owner read returns active departments with `id` and `name` fields. Exit
the session and log out. To remove the test connection, remove its user-scoped
entry as well.

```sh
claude mcp logout lantern-production
claude mcp remove --scope user lantern-production
```

## Troubleshoot

| Symptom | What to check |
| --- | --- |
| `404` from MCP, REST or discovery | Check the deployed revision and canonical origin. Owner REST requires `owner-api`. Shared MCP and discovery are available when either MCP feature is enabled. A linked account outside a feature’s preview receives 404 for that feature. |
| `401` with a `WWW-Authenticate` challenge | Sign in again. Verify JFP One is serving the Forge registration and that the OAuth request targets the exact Lantern MCP URL for this environment. |
| Consent never opens or JFP One refuses the request | Check the Forge deployment and dynamic client registration. Confirm the CLI is running on the Mac and the intended browser profile is handling authorization. |
| `403` for insufficient scope | Reconnect and consent to `lantern:admin`. |
| `403` for owner access after consent | Confirm the browser sign-in linked the same JFP One subject, then check the exact account email against this environment's owner list. If another account shares the normalized email, or an active recovery receipt records a competing verified subject for it, follow the [identity recovery procedure](../operations/identity-cutover.md). |
