# Owner department operations share limits and transactional receipts

Date: 2026-12-02

Status: Accepted by the owner in [#252](https://github.com/JesusFilm/lantern/issues/252) for the departmental scope of [#256](https://github.com/JesusFilm/lantern/issues/256).

REST and MCP call the same domain operations with a linked account and a server-generated request reference. The environment owner allowlist supplies the administrative grant under the existing JFP One scope. PostgreSQL coordinates rate limits across clients and replicas. Each successful operation and its audit receipt commit together. The audit target survives deletion. A dedicated maintenance role expires eligible receipts on the [retention schedule](../api/department-lifecycle.md#monthly-retention). An operator verifies receipts through trusted read-only access.

Creation keys scoped to the owner preserve retry identity. Revision checks and the archive precondition serialize changes to the same department. Narrow database functions keep direct departmental writes and deletion of dependent records outside the runtime role’s table grants. The shared database trades a bounded counter write per operation for consistent limits across replicas. A receipt storage failure prevents a successful mutation.

See the [contract, limits and verification procedure](../api/department-lifecycle.md) and [owner identity decision](0018-owner-administration-api.md).
