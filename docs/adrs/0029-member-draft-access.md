# Delegated editing of a member’s own drafts

Date: 2026-12-14

Status: Proposed for owner review in [#365](https://github.com/JesusFilm/lantern/issues/365). This extends [ADR 0028](0028-member-focus-read-access.md). The read decision remains in force.

## Authority

Keep the same MCP resource. Require both `lantern:focus:read` and `lantern:focus:write` in the JFP One token, and separate active read and write grants on the linked Lantern account. Draft editing needs the member to see the exact content they are changing. Reusing read consent or an administrator role for edits would expand existing access without a new decision by both the person and a Lantern owner. The separate grants let an owner withdraw editing immediately while preserving reads.

Follow [ADR 0021](0021-gradual-api-first-access.md). The MCP adapter resolves the linked person, rechecks access under the membership write lock and shares [draft persistence](../../server/focus.ts) with the browser. The account grant follows a transfer. Each operation still requires active membership and the signed-in person’s own record in that department. The lock serializes competing writes and revocations at the cost of contention across departments. [RC-04 and RC-08](../rules/review-and-confirmation.md) apply through both interfaces.

## State and retries

A number only identifies a row in one saved version. Lock and compare the focus before applying [numbered changes](../../server/draft-changes.ts). A later version requires a fresh selection, even after a harmless title edit. This avoids maintaining permanent row IDs or guessing from wording.

Schema 30 stores a creation key per account and request UUID with the input hash, department and resulting focus ID. It distinguishes retries from deliberately identical drafts. It also keeps one pending removal preview per focus with an opaque ID, version, change hash and 15-minute expiry. A client-supplied confirmation bit alone could bypass the preview. Server state lets cancellation and replacement invalidate earlier previews across processes. A second preview supersedes the first. Confirmation consumes the preview in the save transaction so a rollback permits a retry. These rows contain no draft wording and are removed with the focus.

## Interface and rollout

Use Zod for [strict input schemas](../../server/draft-input.ts) and generate MCP discovery from them. This adds a runtime dependency but avoids maintaining parallel JSON Schema and parser definitions. The shared focus operations remain responsible for content and ownership rules.

Release the [Forge Auth scope](https://github.com/JesusFilm/forge/pull/3698) before enabling draft tools. Apply the [schema release procedure](../operations/releasing.md) and verify the [staging walkthrough](../api/member-focus-reads.md#prepare-my-draft). Both member flags must allow the author. Hiding `member-draft-mcp` preserves the grants and read tools.
