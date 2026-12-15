# Operator-provisioned availability import credentials

Date: 2026-12-15
Status: Accepted by the repository owner in the 15 December chat: generate the
integration credential administratively and associate it with the owner if needed.

## Decision

An authorized database operator may provision the existing department-scoped
availability import credential for an approved active member. The associated
account sponsors the integration; it need not hold the career-lead role or
complete browser sign-in for operator setup. The token remains bound to that
account and its original department. Every import still checks account approval,
suspension, active membership, department, expiry and revocation.

This replaces only the career-lead sponsorship requirement in
[ADR 0030](0030-local-availability-import.md). Web token issuance, settings and
mapping routes remain restricted to career leads. Ordinary members cannot issue
themselves import credentials. Read-only Team API tokens keep their permissions.

## Rationale and consequences

The local collector is a department integration. Its setup should not depend on
an interactive lead session, and the owner may be an ordinary department member.
Operator provisioning uses existing database access, stores only the token's
digest in Lantern and keeps its secret in the local encrypted keyring. No new
route, database role or schema change is needed. Operators must verify the
sponsor and original department before provisioning and validate explicit source
identities before enabling imports. Loss of the career-lead role alone no longer
invalidates an existing import credential; loss of active membership still does.
