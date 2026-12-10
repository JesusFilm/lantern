# Read my position focuses through MCP

The member client connects to the environment’s existing Lantern `/mcp` URL and explicitly requests `lantern:focus:read`. JFP One must register this scope for that exact resource. Use a freshly authorized client registration if an older dynamic registration lacks the new scope. The member consents to **Read my position focuses**. Their verified JFP One subject must already be linked to an approved, unsuspended Lantern account with an active department membership.

## Grant access

Enable `member-focus-mcp` for the intended accounts. It defaults off in all environments. A linked owner using `owner-api` and `lantern:admin` can manage grants. With preview enabled, include the owner administering grants and the intended readers in the respective flag audiences.

| Owner action | MCP tool | REST route |
| --- | --- | --- |
| List active grants | `agentAccess.listFocusRead` | `GET /api/v1/agent-access/focus-read` |
| Grant a linked account access | `agentAccess.grantFocusRead` | `PUT /api/v1/agent-access/focus-read/:id` |
| Revoke an account’s access | `agentAccess.revokeFocusRead` | `DELETE /api/v1/agent-access/focus-read/:id` |

Use the account ID returned by the owner’s existing account lookup. Grant and revoke accept an `id` in MCP. Repeating the same change preserves the active state. The member may read while the owner API is disabled if they already hold their grant.

## Open my focus

1. Use two similarly titled focuses covering different periods in a synthetic member account. Grant access, sign in through the member client and check consent names the read permission.
2. Call `focuses.list` with no arguments. Choose the intended title, period and status. Call `focuses.get` with its `id`. Read the document, submitted state and one-based objective and goal numbers. Refresh and redisplay numbered choices when the ID or version changes.
3. Check that another member’s focus is unavailable. End the member’s membership and check the same token is denied. Re-enroll them in another department. Only their focuses there are readable. Revoke the grant and repeat a previously successful call with the same token. Access must be denied.

## Release

Hold automatic promotion before merge. Use the manual schema-change procedure for schema 28. The migration adds a grant table and runtime permissions. Older instances can keep serving owner operations during replacement. Keep the member flag off during replacement, verify Forge’s resource registration, and run this walkthrough on staging with a real sign-in and consent before releasing the SHA to production. Disabling the member flag stops member reads and hides grant administration. It retains the grants for a later re-enable. [Release procedure](../operations/releasing.md#manual-release-and-schema-changes)
