# Slack daily update bot

Status: product schedule agreed in the 30 November 2026 owner conversation;
notification worker implemented; engineer pilot accepted and team delivery enabled.
Member settings and Slack update entry remain planned.

The [notification worker pilot](../../tools/notifications/README.md) now implements
scheduled reminders and the owner-requested 4:15 pm Auckland daily digest, with
the digest delivered to #engineering-team after engineer acceptance. It uses the read-only
Team API and operator-configured mappings/preferences. Slack update entry,
account linking and member-editable Lantern settings below remain undelivered;
the pilot does not authorize Slack writes into Lantern.

## Agreed behavior

- Send private Slack reminders to active members who have not posted today's
  Lantern update. Unfinished goals do not make an update missing.
- Remind hourly at 10 am, 11 am, noon, 1 pm, 2 pm, 3 pm and 4 pm on the member's
  configured workdays, using their configured timezone for both the schedule and
  the update date. Stop after today's update is saved in Lantern or Slack.
- Default to `Pacific/Auckland`, respecting daylight saving, and Monday–Friday.
- Default Ziwei and Esther to Monday and Tuesday. Resolve their exact Lantern
  accounts before applying these exceptions; do not infer identity from mutable
  display names. Apply defaults only where no saved preference exists.
- Let each member change their notification timezone and workdays in Lantern.
  Preserve their choices across reloads and deployments.
- Accept updates in Slack and save them into Lantern's existing daily updates,
  with the same ownership, department scope, revision history and goal privacy.

## Proposed implementation

Use one Slack app with a bot, signed interaction callbacks and an authenticated
account-linking flow. Start linking from Lantern Account while signed in through
JFP One; complete a short-lived, single-use flow that proves control of the Slack
account and binds Slack workspace/user IDs to the server-resolved Lantern member.
Do not match accounts automatically using Slack names or email addresses.

This introduces a new credential boundary and needs an ADR before implementation,
following [the ADR instructions](../adrs/AGENTS.md). Keep JFP One as the Lantern
sign-in provider ([ADR 0015](../adrs/0015-jesus-film-identity.md)). Verify Slack's
signature and timestamp over the raw callback body, enforce the configured
workspace and resolve the linked member on the server. Recheck approval, active
membership, department and the feature on every operation. Unlinking disables
Slack access and delivery immediately without deleting update history.

A Slack form reached through the reminder collects the daily message and goal
statuses. Share validation and persistence operations with the browser adapter,
as [ADR 0021](../adrs/0021-gradual-api-first-access.md) requires. Preserve the plan
version while a form is open; reject a stale plan with a recoverable message.
Accept a form submission once even if Slack retries it. Explain in the form that
daily messages are shared with the team; private goal details stay in the DM.
The read-only team API credential must not gain write access.

An alternative is a separate Slack service using person-delegated JFP One API
tokens. That requires the currently planned member API scopes, agent-access
grants and token renewal. The integrated adapter is recommended for this first
bot because it reuses Lantern's member operations without first delivering that
broader public API foundation. Its signed callbacks are a separately documented
integration ingress, not session-cookie or team-token routes.

Store notification preferences, workspace/account links and delivery records in
PostgreSQL through additive migrations. Keep Slack signing secrets and bot
credentials in server configuration. Inject the Slack client and clock for tests.
A worker claims durable reminder jobs keyed by member, local date and hour so
multiple instances cannot independently schedule the same reminder. Recheck saved
updates before delivery, respect Slack rate limits, and record outcomes. Define
recovery for an ambiguous send timeout; Slack delivery and PostgreSQL cannot be
committed atomically. Do not send a backlog of missed hourly reminders on restart.

Guard settings, linking, callbacks and worker delivery behind a new
`slack-updates` feature flag, with explicit Slack configuration required before
the worker can send. Preview authorization uses the linked Lantern identity.

## Details to resolve before implementation

- Identify the exact Lantern accounts for Ziwei and Esther.
- Confirm the proposed integrated Slack adapter and account-linking boundary.
- Decide whether an existing status-only autosave counts as posting today's
  update. Currently the browser can save a daily update with an empty message;
  requiring a message would be a new product rule.

## Implementation and verification slices

Use TDD through authenticated settings HTTP routes, signed Slack callback HTTP
routes, the worker's public execution interface with a fixture Slack server, and
the Lantern Account browser workflow. Use isolated real PostgreSQL schemas.

1. Persist per-member settings; cover defaults, explicit empty workdays, invalid
   zones/days, ownership, inactive membership, flag-off and failed-save recovery.
2. Link and unlink identities; cover expired/replayed linking, wrong workspace,
   forged/stale signatures, conflicting links and revoked membership.
3. Schedule reminders; cover Auckland summer/winter offsets, other timezones,
   local midnight, non-workdays, all seven hours including 4 pm, posted updates,
   concurrent workers, restart behavior and Slack failures/rate limits.
4. Submit daily updates from Slack; cover persistence visible in Lantern,
   validation, retries, stale plans, cross-member/department denial and privacy.
5. Add the Account browser journey, update the API operation inventory and QA
   manual, regenerate and inspect the manual, and run typecheck, build and tests.

Real staging JFP One linking and Slack installation/DM/form journeys are required
before release. Local fixtures establish behavior, not hosted Slack delivery.
Follow [Releasing](../operations/releasing.md) for schema changes and the new
authentication boundary. Create the feature tracking issue and record its flag
before the implementation handoff.
