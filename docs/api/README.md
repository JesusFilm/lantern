# API and MCP

**[Connect Codex or Claude, switch roles and audit grants](mcp-access.md)** · [Owner authorization](mcp-access.md#owner-authorization) · [Missing tool](mcp-access.md#troubleshoot)

This guide is the source of truth for how callers outside Lantern's browser app reach its data: the public API, MCP and the team API. The [operation inventory](inventory.md) lists every data operation, how it is reached today, and whether it has or should get an API or MCP path.

## Intent

Lantern moves toward API-first access gradually. In time, everything a person can do in the interface should also be possible through Lantern's API, so Lantern can be managed headlessly and agents can work with it through MCP. Full parity is a direction, not a deadline: an operation gets an API or MCP path when a need arises or time allows, in the owner's priority order. What matters now is an architecture that keeps every path open.

- Build each data operation once, as a shared operation that takes a server-resolved identity and enforces ownership, validation and permissions. Browser routes, the public API and MCP are thin adapters over it, each accepting its own credential.
- Keep the [operation inventory](inventory.md) current, so anyone can see what is available, what is wanted and what comes next.
- Open new paths on a designed foundation. Layering, errors, observability, fault tolerance and rate limiting are being designed in [#252](https://github.com/JesusFilm/lantern/issues/252).

[ADR 0021](../adrs/0021-gradual-api-first-access.md) records this decision.

## Ways in

| Caller | Routes | Credential | Status |
| --- | --- | --- | --- |
| Lantern's browser app | Internal `/api/...` | Session cookie from JFP One sign-in | Live |
| Unattended integration, such as the office TV | Team routes under `/api/v1` | Team API token | Live, behind the `team-api` flag |
| An owner's app or agent | Department, account and approval resources under `/api/v1` | JFP One access token | Opt-in per environment with `owner-api` |
| A member’s agent | `POST /mcp` | JFP One token with [explicit member scopes](mcp-access.md#choose-a-connection) | Matching grants and `member-focus-mcp`, plus `member-draft-mcp` for edits or `member-send-mcp` for review requests |
| A career lead’s agent | `POST /mcp` | JFP One token with `lantern:lead:read` | [Submitted versions](member-focus-reads.md#discuss-the-focus) with `leadRead`, current authority, `member-focus-mcp` and `lead-read-mcp` |
| A focus owner or career lead discussing a submission | `POST /mcp` | Relevant read scope plus `lantern:review:discuss` | [Read and post notes](member-focus-reads.md#exchange-notes) with the corresponding read access, `reviewDiscussion` and `review-discussion-mcp` |
| An owner's agent | `POST /mcp` | JFP One access token | Opt-in per environment with `owner-api` |

- **JFP One proves identity; Lantern grants authority.** JFP One establishes who is calling, through which client, and which Lantern scopes the person approved. Lantern's approvals, active membership, roles and owner list decide what that person may do. A credential never adds to that authority.
- **Scopes say what a client asked for.** Lantern's scopes are registered in JFP One, and a person approves them when an agent or app signs in. Owners use `lantern:admin` for administration and members use `lantern:focus:read` for their own focuses, add `lantern:focus:write` for draft edits, add `lantern:review:request` to send a chosen version and use `lantern:guide:read` for writing guidance and current department direction. Career leads use `lantern:lead:read` to find active members in their department and read submitted versions. Members and leads add `lantern:review:discuss` to their respective read permissions to read and post review notes. Further capabilities are tracked in [#252](https://github.com/JesusFilm/lantern/issues/252).
- **Agent access decides what each member's agents may do.** Focus reads, draft writes, review requests, submitted focus reads by leads, discussion and Guide reads have separate grants. Draft and Send each require focus read plus the corresponding action grant. Further capabilities are tracked in [#252](https://github.com/JesusFilm/lantern/issues/252). A request for a member's own work or team data made with a JFP One access token needs the token's scope, the person's agent access and the person's own authority over the record. Agent access belongs to the Lantern account and defaults to none. Owners grant and revoke individual permissions, so two members with the same web role can have different agent access. The first owner read uses the owner list and `lantern:admin`, as [ADR 0018](../adrs/0018-owner-administration-api.md) decides. The same allowlist supplies the grant for all department lifecycle operations in schema 26.
- **Each credential has its own routes.** Session cookies work on internal routes, where Lantern rejects bearer tokens. Team API tokens work only on the read-only team routes. JFP One access tokens must be issued for Lantern's API and carry the scope an operation requires.
- **MCP acts for one person.** Every MCP connection signs a person in through JFP One, so the agent works within that person's Lantern authority and approved scopes. Lantern uses a separate consented resource registration in [Forge](https://github.com/JesusFilm/forge/pull/3345).
- **Internal routes serve the browser app only.** They are unversioned and change with the interface. Other callers use `/api/v1`, whose versioning rules come with the foundation design.

## Member focus reads

For Access [#252](https://github.com/JesusFilm/lantern/issues/252) and Find [#332](https://github.com/JesusFilm/lantern/issues/332), follow the [role-specific client setup](mcp-access.md#choose-a-connection), [owner grant and revocation calls](mcp-access.md#owner-authorization), [Open my focus staging walkthrough](member-focus-reads.md#open-my-focus), [Prepare my draft for Guide #364, Draft #365 and Send #366](member-focus-reads.md#prepare-my-draft) and [Discuss the focus for Lead view #367 and Reply #368](member-focus-reads.md#discuss-the-focus). Both MCP tool discovery and calls check authority.

## Owner access administration

See [email approval, career leads, account suspension and the agent-led staging journey](owner-people.md).

## Owner department list

The [department lifecycle contract and verification runbook](department-lifecycle.md) covers the full REST and MCP operation set, request references, limits and retention.

Follow [owner onboarding](owner-onboarding.md) to configure the environment, then [sign in with the owner entry](mcp-access.md#owner-authorization). With `owner-api` enabled, a linked owner can call
`GET /api/v1/departments` or the argument-free MCP tool `departments.list`. Both
return the same collection of active departments in name order.

```json
{"departments":[{"id":"66877b44-9fd7-48ec-862c-d39ecad6c3b1","name":"Synthetic Engineering"}]}
```

An empty collection returns `{"departments":[]}`. The tool returns the result as
structured content and JSON text. MCP uses stateless Streamable HTTP with JSON
responses and supports protocol versions `2025-11-25` and `2025-06-18`.
An owner-only connection requires the owner credential for initialization, tool discovery and tool calls.

### OAuth discovery

JFP One must issue the token for the canonical `APP_ORIGIN/mcp` resource.
Better Auth may also include JFP One's exact `/oauth2/userinfo` endpoint at the
trusted issuer when OAuth includes `openid`. That is the sole allowed extra
audience. The `401` response advertises `GET /.well-known/oauth-protected-resource`,
which names JFP One and advertises the scopes enabled for the environment. Invalid or missing credentials
yield `401`. Insufficient scope, an ambiguous linked email or insufficient
owner authority yields `403`. With `owner-api` and `member-focus-mcp` off the canonical endpoints yield
`404` before token validation. Production aliases redirect to the canonical
origin first. Discovery is public when enabled and describes only the OAuth resource.

The [foundation design in #252](https://github.com/JesusFilm/lantern/issues/252)
can build on three seams this read exercised: route-specific verifiers allow two
credentials under `/api/v1`, a signed subject resolves to an existing Lantern
account without an email claim, and the HTTP adapters share one
permission-checked operation. Department administration adds transactional auditing, limits and stable errors. API-wide contracts and OpenAPI remain foundation work.

## Team API and API-first

The team API is Lantern's first public API, and it already follows the API-first pattern. One team-updates operation serves the web app's **My team** page at `/api/team-updates` with a session and the office TV at `/api/v1/team-updates` with a team API token; the browser requests `?week=YYYY-MM-DD` (Monday) for each member’s latest update within that week, sorted by latest save, while the TV keeps exact-date snapshots using `?date=YYYY-MM-DD`.

The team API token stays as Lantern's integration credential for unattended servers: a member issues it, it reads one department, and it never writes. See the [team API contract](../development/team-api.md) and [ADR 0020](../adrs/0020-team-api-bearer-tokens.md). A member who wants the same team data in an agent uses MCP with their own JFP One sign-in.

## MCP goals

The owner's current goals, reflected in the inventory's MCP column:

1. **Owner administration.** Manage departments, career leads, members and sign-in approvals through an agent, with validation and audit, instead of changing the database directly, and use agent skills to avoid mistakes such as typos. The [owner administration plan](../plans/owner-administration-api.md) approves the first scope.
2. **Members' own work.** Members read and update their own position focuses and weekly goals from a terminal or IDE, and their own agents use Lantern context to give guidance.
3. **Team updates.** Members read their department's team updates through MCP.

## Changing this area

- When a change adds, removes or changes a route, `access:ops` command, operator script or other data operation, update its inventory row in the same change.
- To add an API or MCP path, check that the inventory marks it as wanted, put its logic in a shared domain operation, keep the adapter thin, and test it like other HTTP interfaces: isolated real PostgreSQL schemas, access isolation and failure paths. Update the inventory and the relevant contract document.

## Availability imports

A separate department-scoped credential accepts complete source snapshots; the existing read-only Team API serves dashboard availability. See [availability](availability.md) for setup, identity mapping and snapshot contracts.
