# Private repository context for changelog drafting

Accepted 9 December 2026, following the owner's explicit request to use private repository supporting context.

Extends [ADR 0022](0022-changelog-github-app.md) for drafting context and read-only Issues access. Its installation, credentials, caching and publication verification decisions remain in force.

Use the organization GitHub App to retrieve descriptions and same-repository linked issues for discovered public and private PRs. Send bounded context to the existing primary Qwen drafting provider. Active membership and the changelog feature remain required. The saved username selects contributions; it does not prove personal repository access. This deliberately permits private source material to inform a member's draft and, after review, its department-visible publication.

Title-only drafting omitted evidence needed to explain a change's intended benefit. Per-member GitHub authorization would introduce a separate consent and credential lifecycle. The owner chose organization-installed access for this drafting purpose. Do not add arbitrary repository browsing or return raw context through the drafting HTTP response.

Request read-only Issues permission alongside Pull requests and Metadata. Approve the new permission on both environment Apps and installations to retrieve linked issues. A 422 when requesting the expanded token falls back to the previous permission set so pending installation approval does not disable discovery, PR descriptions or publication verification. Unreadable issues still mark context partial; no write permission is requested.
