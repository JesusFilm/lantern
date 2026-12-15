# Local availability collection with a separate import credential

Date: 2026-12-14
Status: Accepted by the repository owner in the 14 December chat.

Partially superseded: 2026-12-15 — career-lead sponsorship is replaced by
[ADR 0031](0031-operator-provisioned-availability-token.md). Other decisions remain current.

## Decision

Collect approved leave from iPayroll and availability notices from Slack on the
owner's machine, independently of Lantern's web process. Keep iPayroll credentials
and its authenticator setup key in the local encrypted system keyring. Use the
team account for collection; the personal account remains separate. Collection
does not change leave requests or approvals.

Use a separate, revocable, expiring availability-import token, scoped to the
associated account and its original department. Lantern stores its digest and
checks the account's approval, active membership and department on
every import. A token may submit availability only; it cannot change goals,
updates, membership or credentials. The existing Team API remains read-only as
decided in [ADR 0020](0020-team-api-bearer-tokens.md).

HTTP adapters call shared operations that validate records and enforce membership
and explicit source-identity mappings, following [ADR 0021](0021-gradual-api-first-access.md).
Retain source-specific import history in PostgreSQL. Atomic complete snapshots
with declared date coverage support retries and cancellations; a failed or partial
collection cannot clear previously imported data. Keep Slack availability separate
from approved payroll leave. The [implementation plan](../plans/team-availability.md)
describes the requested behavior and remaining source-verification work.

## Rationale and consequences

The owner chose the separate token over manual imports through Lantern sign-in.
A web-hosted collector would need payroll credentials on another host. Granting
write authority to existing Team API tokens would widen every consumer's access.
Separate collection and a narrow credential limit both boundaries, at the cost of
local keyring availability, token renewal, explicit staff mapping and monitoring
for expired sign-in or failed collection. Browser login and date semantics must
be verified against iPayroll before scheduling. A schema change requires manual
release; the feature ships hidden behind `team-availability`.
