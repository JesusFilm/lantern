# Delegated career lead reads of submitted focuses

Date: 2026-12-16

Status: Proposed for owner review under [#367](https://github.com/JesusFilm/lantern/issues/367). Extends [account grants](0028-member-focus-read-access.md) and [immutable review storage](0009-coaching-and-review.md).

Use a separate JFP One scope and Lantern account grant for reading submissions. Reusing personal read consent would expose other members’ work to existing clients. This costs a new registration or consent step and an additive migration. Schema 34 stores grants and revocations in `lead_read_grants`. Role changes affect eligibility immediately and preserve the account grant for future assignments.

Recheck the linked identity, approval, suspension, grant, flags, current career-lead role and department in the same read-only snapshot as the selected member and submission. Resolve exact member matches before accepting IDs. The [lead reader](../../server/lead-read.ts) projects content from review requests only. Reusing the browser's live member document would reveal later edits. Requiring an explicit submitted version lets retries keep the original selection when a new request arrives. Legacy agreements without a recorded submission are omitted because there is no immutable request to return. The current focus supplies ownership, department, confirmation and a comparison for unsent changes. No discussion reads, acknowledgements or writes.

See [RC-01 and RC-02](../rules/review-and-confirmation.md#rc-01-confirmation-needs-a-request-for-the-current-saved-version), [RC-06](../rules/review-and-confirmation.md#rc-06-career-leads-review-and-confirm-their-own-focus), [RC-08](../rules/review-and-confirmation.md#rc-08-confirmation-locks-the-agreement-and-discussion), [RC-10](../rules/review-and-confirmation.md#rc-10-confirmation-removes-private-coaching-checkpoints) and [RC-16](../rules/review-and-confirmation.md#rc-16-development-objectives-are-shared-and-agreed-with-the-whole-focus). [Tool contract and staging checks](../api/member-focus-reads.md#discuss-the-focus) · [Release](../operations/releasing.md#lead-view-through-mcp)
