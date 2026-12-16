# Run local availability tooling in TypeScript

Date: 2026-12-16
Status: Accepted by the repository owner in the 16 December chat: replace the
availability tooling and tests with TypeScript on Node and remove the previous
implementation.

## Decision

Use strict TypeScript ES modules for the local payroll collector, normalizer, publisher,
scheduled worker, calendar planner and serial connector caller. Tests run through
Node's test runner; the strict compiler checks source and tests through
`npm run availability:typecheck`, also included in the repository typecheck. There are no language compatibility wrappers or duplicate
runtime implementations. This replaces the runtime implementation scope of
[ADR 0033](0033-local-payroll-calendar-publishing.md); its authority boundaries
and [AV-09](../rules/availability.md#av-09--approved-payroll-leave-is-published-to-the-team-calendar)
remain unchanged.

Keep connector operations in the existing Codex automation. The runnable caller
owns collection, pagination, authority, per-action authorization and read-back;
the automation relays complete results. Keep source collection separate from
Calendar publishing and from the web process. No Google OAuth client is added.

Use Node's HTTP, crypto, streams and Intl timezone support. Linux `flock` supplies
the advisory lock; the lock child is held by a private stdin pipe and exits when
the parent closes that pipe or dies. `secret-tool` supplies Secret Service access
using explicit schema/application/service attributes. No credential appears in a
command argument. Retain private JSON snapshot and mapping contracts.

## Rationale and consequences

This matches the repository's Node ecosystem and removes a second language and
test runtime from availability tooling. The supported Node version runs TypeScript directly with native type stripping,
so an immutable release needs neither a loader nor a build step. Ship its
`type: module` package manifest with the source. Typed contracts cover snapshots,
connector operations, session requests/replies and worker dependencies; runtime
validation still rejects malformed external input. Calendar safety remains
executable and independently testable with synthetic connector replies.

The Linux host needs Node, util-linux `flock` and Secret Service's `secret-tool`;
the PTY regression additionally uses util-linux `script`. Missing or locked
keyring access fails closed. Keyring interoperability, real source sign-in and
the actual scheduled connector relay require operator verification before
activation. Preparing this change does not replace installed release pins or
alter a schedule. Remote writes remain non-atomic with local authorization.
