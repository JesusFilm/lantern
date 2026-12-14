# Account-level delegated reads of a member’s position focuses

Date: 2026-12-11

Status: The owner approved account grants carrying over between departments and reads limited to the member’s own focuses in their current department. First implementation slice of [#252](https://github.com/JesusFilm/lantern/issues/252) for [#332](https://github.com/JesusFilm/lantern/issues/332).

Use the existing Lantern MCP resource. JFP One owns consent to `lantern:focus:read`. An owner grants the corresponding capability to a linked Lantern account. Lantern stores the granting and revoking actors and times in PostgreSQL. A partial unique index permits one active grant per account. Owner operations commit the grant change and existing audit receipt together.

At the MCP entry point Lantern verifies the token and resolves the signed subject. Discovery exposes tools permitted by its scopes and current Lantern authority. A focus call checks grant, approval, suspension and active department membership and reads the owned document in one database snapshot. Existing owner administration has its own scope and owner check. The member feature can serve reads with the owner API disabled.

Binding a grant to a department would require owner intervention after every transfer. An account grant follows the person while the focus lookup always includes their current department. Ending membership pauses all delegated focus reads. Revocation takes effect on the next request even with the same token. Writing needs a separate consent and capability decision. See [proposed ADR 0029](0029-member-draft-access.md) for own-draft editing. [Member contract and walkthrough](../api/member-focus-reads.md)
