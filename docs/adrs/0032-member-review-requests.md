# Delegated review requests for an owned focus

Date: 2026-12-16

Status: Proposed for owner review in [#366](https://github.com/JesusFilm/lantern/issues/366). Extends [account grants](0028-member-focus-read-access.md) and [draft editing](0029-member-draft-access.md).

The existing rules apply unchanged. See [RC-01](../rules/review-and-confirmation.md#rc-01-confirmation-needs-a-request-for-the-current-saved-version), [RC-02](../rules/review-and-confirmation.md#rc-02-saving-after-a-request-needs-a-new-request), [RC-03](../rules/review-and-confirmation.md#rc-03-review-and-confirmation-need-a-contribution-objective-with-a-goal) and [RC-04](../rules/review-and-confirmation.md#rc-04-saving-requesting-and-confirming-are-separate-actions) for version selection and eligibility, [RC-06](../rules/review-and-confirmation.md#rc-06-career-leads-review-and-confirm-their-own-focus) for self-review, [RC-11](../rules/review-and-confirmation.md#rc-11-review-notes-belong-to-the-review) for notes and [RC-16](../rules/review-and-confirmation.md#rc-16-development-objectives-are-shared-and-agreed-with-the-whole-focus) for the contents of the snapshot.

## Authority

Require `lantern:focus:read` and `lantern:review:request` with separate active `focusRead` and `reviewRequest` account grants. Sending makes a saved version eligible for confirmation. Reusing Draft consent would give existing editing clients that authority without a new choice by the person or owner. A member can prepare the draft entirely in the browser and delegate only reading and sending. Neither lead nor admin status expands ownership.

Apply the same flag, grant history and transaction pattern as Draft. After the separate Changelog retirement, schema 33 adds an initially empty grant table. The schema 32 application can continue reading its existing data. This costs a manual schema release and another consent step, and lets the owner withdraw sending independently. Recheck membership, identity, scope, grants and rollout under the membership write lock. The account grant follows a transfer while the focus lookup stays in the active department. The shared lock serializes sends and saves across departments.

## Persistence and retries

Both interfaces use [one review operation](../../server/review-request.ts) and the existing [versioned review store](0009-coaching-and-review.md). Lock the owned draft and require the exact selected version. The unique focus and version pair already identifies one request. A client-generated key would introduce a second identity for the same submission.

Only the transaction that inserts the snapshot can attach the initial note. A repeat for the same current version returns the existing request ID without attributing any note to this attempt. The discussion also accepts later replies and soft deletions, so inferring the initial question from the first visible note could misreport delivery. After a lost response check the discussion in Lantern. A newer version requires a fresh choice.

See [consent and recovery](../api/mcp-access.md#add-send-to-an-existing-login) and [release checks](../operations/releasing.md#review-requests-through-mcp).
