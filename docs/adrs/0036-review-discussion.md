# Delegated discussion of a submitted Position Focus

Date: 2026-12-17

Status: Proposed for owner review under [#368](https://github.com/JesusFilm/lantern/issues/368). Extends [account grants](0028-member-focus-read-access.md), [review requests](0032-member-review-requests.md) and [lead reads](0035-lead-submission-reads.md).

## Consent and authority

Use one separate `lantern:review:discuss` consent and `reviewDiscussion` account grant to read the conversation and post notes. Extending existing read consent would expose earlier conversations to already connected clients. This choice costs a new registration or consent step. There is no delegated notes-only reader for open reviews.

Require personal read authority for the signed-in member’s own submission or lead read authority for the selected active department member, including self-review. Recheck the relevant permissions and identity in the read snapshot or under the membership write lock. Preserve the [submitted-only projection](../../server/submitted-focus.ts) for both participants. Reading via the browser's full coaching record could disclose later edits and private work. See [RC-02](../rules/review-and-confirmation.md#rc-02-saving-after-a-request-needs-a-new-request), [RC-06](../rules/review-and-confirmation.md#rc-06-career-leads-review-and-confirm-their-own-focus) and [RC-11](../rules/review-and-confirmation.md#rc-11-review-notes-belong-to-the-review).

## Persistence and recovery

Browser and MCP share the [note operation](../../server/review-note-store.ts). The server locks the focus and checks the latest request before inserting. MCP also pins the request ID and requires a caller-generated UUID per intended note. Unlike Send, several notes can belong to the same request, even with identical wording. A unique key per author identifies retries without a second copy of the text. A replay must match the focus, request, version and trimmed wording. A committed replay returns the same receipt after soft deletion, resubmission or confirmation without creating a note or restoring its text. A stale new attempt returns only the caller’s proposed wording with recovery instructions. Discussion reads leave browser acknowledgements untouched.

[Schema 35](../../server/schema.ts) adds an empty grant table, a nullable key on the existing notes and partial unique indexes. Historical notes and browser inserts need no keys. The migration can briefly block note access while it alters and indexes the table. The previous application can continue serving. Keys share the lifetime of their notes. The membership lock serializes competing writes across departments. See [setup](../api/mcp-access.md#add-reply), [contract](../api/member-focus-reads.md#exchange-notes) and [manual release](../operations/releasing.md#review-discussion-through-mcp).
