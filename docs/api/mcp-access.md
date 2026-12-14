# Lantern MCP access in Codex CLI and Claude Code

[Choose a connection](#choose-a-connection) · [Codex](#codex-cli) · [Claude](#claude-code) · [Owner authorization](#owner-authorization) · [Audit grants](#audit-grants) · [Switch people](#switch-people-or-scopes) · [Test access](#test-access) · [Troubleshoot](#troubleshoot)

**Already connected?** Run `/mcp` in a fresh chat. To check everyone’s grants, ask your owner connection to [run `accounts.list`](#audit-grants). If only the Guide is missing, check `accounts.find` for `agentAccess.guideRead`, then check that the **member** login requested `lantern:guide:read`.

**First time?** Sign in to the [staging app](https://lantern-staging.up.railway.app) or [production app](https://ds-lantern.jesusfilm.org) through JFP One to link your account. If you need approval, enrollment or a grant, follow [owner authorization](#owner-authorization). Register one entry below in the CLI you use. Sign in with the same JFP One account and [test it](#test-access).

## Choose a connection

| Use | Staging · synthetic accounts only | Production · authorized users only |
| --- | --- | --- |
| MCP URL | `https://lantern-staging.up.railway.app/mcp` | `https://ds-lantern.jesusfilm.org/mcp` |
| Owner administration | `lantern-staging` | `lantern-production` |
| Member’s own work | `lantern-stage-member` | `lantern-production-member` |
| Career lead’s own work | `lantern-stage-lead` | `lantern-production-lead` |

Names are local. Keep an existing name if its URL, scopes and signed-in person match. **Pick one row and one environment per login.** An owner who is also a career lead typically keeps two entries, one for administration and one for their own work. A lead uses member scopes for their own work. The lead entry gives no access to other people’s focuses.

| What to approve in JFP One | OAuth scope | Lantern authorization | MCP tools |
| --- | --- | --- | --- |
| Administer Lantern | `lantern:admin` | Linked owner on the environment allowlist | `departments.*`, `approvals.*`, `careerLeads.*`, `accounts.*`, `agentAccess.*` |
| Read my position focuses | `lantern:focus:read` | `focusRead` | `focuses.list`, `focuses.get` |
| Read the Lantern Guide and department direction | `lantern:guide:read` | `guideRead` | `guide.get` |

Owner operations require `owner-api`. For grants, `accounts.list` and the `agentAccess` field on `accounts.find`, the owner also needs `member-focus-mcp`. Member reads require that flag for the **member**, the matching grant and scope, approval and active membership in an active department. Suspension blocks access. The [operation inventory](inventory.md) lists each tool.

`owner-api` requires opt-in everywhere. `member-focus-mcp` defaults on in staging and off in production and local development. Check the [flag report](../development/feature-flags.md#inspect-the-current-state) and confirm preview eligibility separately for each person. Staging approvals, grants and logins do not carry over to production. Leave production flags and grants unchanged during staging tests.

## Codex CLI

### Register in Codex

Run `codex mcp list` and `codex mcp get lantern-staging` in Terminal, using your entry name. Codex CLI 0.177.4 omits requested scopes from `get`. Check `scopes` in `~/.codex/config.toml`. Copy **only the missing sections you need** into that file. Both member reads are shown. Delete any unwanted scope before signing in.

```toml
[mcp_servers.lantern-staging]
url = "https://lantern-staging.up.railway.app/mcp"
scopes = ["lantern:admin"]

[mcp_servers.lantern-stage-member]
url = "https://lantern-staging.up.railway.app/mcp"
scopes = ["lantern:focus:read", "lantern:guide:read"]

[mcp_servers.lantern-stage-lead]
url = "https://lantern-staging.up.railway.app/mcp"
scopes = ["lantern:focus:read", "lantern:guide:read"]
```

```toml
[mcp_servers.lantern-production]
url = "https://ds-lantern.jesusfilm.org/mcp"
scopes = ["lantern:admin"]

[mcp_servers.lantern-production-member]
url = "https://ds-lantern.jesusfilm.org/mcp"
scopes = ["lantern:focus:read", "lantern:guide:read"]

[mcp_servers.lantern-production-lead]
url = "https://ds-lantern.jesusfilm.org/mcp"
scopes = ["lantern:focus:read", "lantern:guide:read"]
```

The CLI alternative for a missing entry is `codex mcp add lantern-staging --url https://lantern-staging.up.railway.app/mcp`. It can prompt for immediate login with a default member scope. Cancel that prompt if the requested permissions differ, check the saved entry and set its `scopes` as above. The TOML path pins the intended permissions before first login.

### Log in or out of Codex

Run one command at a time. Login requests dynamic client registration (DCR). Approve only the expected environment and permissions in the intended browser profile. Then start a fresh chat with `codex`.

| Entry | Log in or reconnect | Log out |
| --- | --- | --- |
| Staging owner | `codex mcp login lantern-staging --oauth-client-registration dcr` | `codex mcp logout lantern-staging` |
| Staging member | `codex mcp login lantern-stage-member --oauth-client-registration dcr` | `codex mcp logout lantern-stage-member` |
| Staging lead | `codex mcp login lantern-stage-lead --oauth-client-registration dcr` | `codex mcp logout lantern-stage-lead` |
| Production owner | `codex mcp login lantern-production --oauth-client-registration dcr` | `codex mcp logout lantern-production` |
| Production member | `codex mcp login lantern-production-member --oauth-client-registration dcr` | `codex mcp logout lantern-production-member` |
| Production lead | `codex mcp login lantern-production-lead --oauth-client-registration dcr` | `codex mcp logout lantern-production-lead` |

To override scopes for **one login**, append `--scopes lantern:guide:read`, `--scopes lantern:focus:read` or `--scopes lantern:focus:read,lantern:guide:read` to a member login. For a lasting change edit the TOML list. After logout, remove an unwanted entry with `codex mcp remove lantern-stage-member`, substituting its exact name. [Codex CLI reference](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)

## Claude Code

### Register in Claude

Run `claude mcp list` and `claude mcp get lantern-staging`, substituting your entry name. These commands can check server connectivity. Run **only the missing line you need** in Terminal. `--scope user` saves the configuration for your user. `oauth.scopes` selects the OAuth permissions as one **space-separated string**. Keep just one permission if testing a single grant.

```sh
claude mcp add-json --scope user lantern-staging '{"type":"http","url":"https://lantern-staging.up.railway.app/mcp","oauth":{"scopes":"lantern:admin"}}'
claude mcp add-json --scope user lantern-stage-member '{"type":"http","url":"https://lantern-staging.up.railway.app/mcp","oauth":{"scopes":"lantern:focus:read lantern:guide:read"}}'
claude mcp add-json --scope user lantern-stage-lead '{"type":"http","url":"https://lantern-staging.up.railway.app/mcp","oauth":{"scopes":"lantern:focus:read lantern:guide:read"}}'
```

```sh
claude mcp add-json --scope user lantern-production '{"type":"http","url":"https://ds-lantern.jesusfilm.org/mcp","oauth":{"scopes":"lantern:admin"}}'
claude mcp add-json --scope user lantern-production-member '{"type":"http","url":"https://ds-lantern.jesusfilm.org/mcp","oauth":{"scopes":"lantern:focus:read lantern:guide:read"}}'
claude mcp add-json --scope user lantern-production-lead '{"type":"http","url":"https://ds-lantern.jesusfilm.org/mcp","oauth":{"scopes":"lantern:focus:read lantern:guide:read"}}'
```

### Log in or out of Claude

Run one command at a time. Check the browser account, environment and permissions before consent. Start a fresh chat with `claude`.

| Entry | Log in or reconnect | Log out |
| --- | --- | --- |
| Staging owner | `claude mcp login lantern-staging` | `claude mcp logout lantern-staging` |
| Staging member | `claude mcp login lantern-stage-member` | `claude mcp logout lantern-stage-member` |
| Staging lead | `claude mcp login lantern-stage-lead` | `claude mcp logout lantern-stage-lead` |
| Production owner | `claude mcp login lantern-production` | `claude mcp logout lantern-production` |
| Production member | `claude mcp login lantern-production-member` | `claude mcp logout lantern-production-member` |
| Production lead | `claude mcp login lantern-production-lead` | `claude mcp logout lantern-production-lead` |

After logout, remove an unwanted user entry with `claude mcp remove --scope user lantern-stage-member`, substituting its exact name. For an existing definition in a different configuration scope, check where it was saved before changing it. [Claude Code MCP reference](https://code.claude.com/docs/en/mcp#restrict-oauth-scopes)

## Owner authorization

1. **Establish the owner once per environment.** The environment operator checks `owner-api`, the owner’s exact verified email in `LANTERN_ADMIN_API_OWNER_EMAILS` and first sign-in approval. Follow [environment owner setup](owner-onboarding.md#environment-owner-setup) for bootstrap or [production activation](owner-onboarding.md#production-activation-on-a-mac) for a first rollout. The browser flag report owner is configured separately.
2. **Confirm owner access.** Sign in to Lantern once through JFP One, then log in to the owner entry above with that same account. In a fresh chat, ask it to call `departments.list` with `{}`. An empty list is valid. Check for `agentAccess.listGuideRead` and `agentAccess.listFocusRead` before trying to manage grants.
3. **Approve the person if needed.** Using that owner entry, call `approvals.check` with `{"email":"member@example.test"}`. Substitute the exact approved test identity. Only if intended, call `approvals.add` with the same input. Approval allows initial sign-in. The person must then sign in to Lantern in that environment to create and link the account.
4. **Check enrollment.** A career lead enrolls a registered person in the department through the Lantern UI. Use `accounts.find` with the exact email. For member reads, check `approved: true`, `suspended: false`, the right `departmentId`, `former: false`, `departmentArchived: false` and role `member` or `career-lead`. Stop on an ambiguous identity or unexpected department.
5. **Grant only the intended reads.** Use the **account** `id` from that lookup, including when authorizing your own account. Each grant or revoke takes `{"id":"<account UUID>"}`. Recheck `accounts.find` after each change.
6. **Have the person consent.** Use their member or lead entry and a fresh chat. A person can consent before a grant exists, but the tool stays unavailable until both checks pass.

| Grant field | Grant | Revoke | List active grants with `{}` |
| --- | --- | --- | --- |
| `agentAccess.focusRead` | `agentAccess.grantFocusRead` | `agentAccess.revokeFocusRead` | `agentAccess.listFocusRead` |
| `agentAccess.guideRead` | `agentAccess.grantGuideRead` | `agentAccess.revokeGuideRead` | `agentAccess.listGuideRead` |

For example, to add Guide for one synthetic account, replace the email and department before using this **staging write** prompt.

> Use only lantern-staging. Find member@example.test with accounts.find. Stop unless the account is approved, unsuspended and an active member or lead of Synthetic Engineering. Match the department ID using departments.list. If guideRead is false, call agentAccess.grantGuideRead with the account ID. Repeat accounts.find and verify only guideRead changed. Make no other changes.

Grant returns `active: true`. A repeat keeps the original grantor and time. Revoke returns `active: false` and preserves history. The next call checks the new state even with the same token. A grant applies across that person’s clients in this environment. Logging out of one entry leaves the account grant in place. [REST equivalents](inventory.md#agent-access)

## Audit grants

Paste one prompt into Codex or Claude. Use your exact owner entry name. The first prompt reads one person and the second reads **all registered accounts in this environment**, including suspended or unenrolled people and those with no grants.

> Use only lantern-staging. Call accounts.find with {"email":"member@example.test"}. Show role, approval, suspension, membership and agentAccess. Make no changes.

> Use only lantern-staging. Call accounts.list with no arguments. Show email, role, department ID, suspended and one column for every agentAccess field. Count each active grant. Make no changes.

For department names, also ask for `departments.list` and match IDs. To see who granted access and when, use the corresponding grant list above and match `accountId`. On an older release without `accounts.list`, use both grant lists. They omit people with no grants. The booleans describe Lantern grants. They cannot tell you which scopes someone approved for a particular client.

## Switch people or scopes

- **Different environment or role.** Keep separate entries and name exactly one in every prompt. Close old chats, use the intended browser profile and check the email during JFP One sign-in. The consent page may show only the resource and permissions. A new terminal or prompt alone cannot switch the signed-in person.
- **Different person on the same entry.** Log out of that entry in the CLI you are using. Repeat its login with the new browser profile. Start a fresh chat and use `/mcp` to check the entry. For simultaneous tests, give each person a distinct entry name.
- **Adding Guide to an existing focus login.** First check the Guide grant. If consent is missing, log out. In Codex, edit the entry’s `scopes`. In Claude, remove the old user entry and rerun the matching `add-json` line with the new scopes. Log in and confirm both permissions. If an old registration rejects the new scope, create a fresh entry under a new name.
- **Browser opens in the wrong profile.** Append `--no-browser` to the login command and open the private authorization link in the intended profile. If prompted, paste the full redirect URL only into that same CLI prompt. Keep credentials, callback URLs and private account details out of chats and reports.

## Test access

Use a fresh chat in either CLI. Record the original grants before any staging changes and restore them afterward. Substitute the matching production name only for authorized production checks. Keep grant changes, role changes and denial tests on synthetic staging accounts.

| Test as | Prompt or check | Expected |
| --- | --- | --- |
| Owner | Use only lantern-staging. Call departments.list with no arguments. Report success and field names only. | Active department IDs and names, or an empty list. An admin-only login has no member tools. |
| Member | Use only lantern-stage-member. Call focuses.list and guide.get with no arguments. Report only which calls succeeded. | With both grants and scopes, own focuses and the current department’s Guide. An empty focus list is valid. |
| Career lead | Use only lantern-stage-lead. Call focuses.list with no arguments. Report only the count. | Only the lead’s own focuses. Check against the same person’s workspace. |
| Single permission | Give a staging member only Guide and consent to both scopes. | `guide.get` works. `focuses.list` and `focuses.get` stay unavailable. |
| Revocation | With both grants and scopes, revoke only Guide. Repeat the two member calls with the same login. | Guide fails immediately and focus read still works. Restore the original grants. |

Follow the [owner denial check](owner-onboarding.md#sign-in-with-codex-on-a-mac), [focus isolation walkthrough](member-focus-reads.md#open-my-focus) and [Guide walkthrough](member-focus-reads.md#prepare-my-draft) for release evidence.

## Troubleshoot

| Symptom | Next check |
| --- | --- |
| Missing entry or wrong environment | Compare the CLI’s `mcp list` and `mcp get` with the URL and name above. Reopen the chat after registration or consent. |
| HTTP 401 or consent fails | Check the resource, account and app registration. Log in again. Public discovery lists supported scopes only. |
| Owner gets HTTP 403 | Verify `lantern:admin`, the linked browser identity, suspension and the environment’s owner allowlist. Resolve [ambiguous identities](../operations/identity-cutover.md) before continuing. |
| Missing member tool or HTTP 403 | Check that account’s grant, active membership, approval, suspension, preview eligibility and the scopes consented to on this entry. A combined login can still connect with one permission. |
| HTTP 404, missing `agentAccess` or unknown tool | Check release, URL, both flags and the relevant preview list. A missing grant field means unknown. Only an explicit `false` means no active grant. Start a fresh chat to refresh discovery. |
