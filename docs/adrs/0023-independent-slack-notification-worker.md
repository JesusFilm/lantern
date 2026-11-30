# Independent read-only Slack notification worker

Date: 2026-11-30
Status: Live pilot. Superseded for the production design by
[ADR 0024](0024-production-slack-bot.md), accepted 2026-11-30. Retire this worker
after verified production cutover.

## Decision

Run reminders and the daily AI-selected digest in an independent scheduled worker
using the existing department-scoped read-only Team API credential. The owner
requested engineer testing before team delivery, with the digest in
#engineering-team and the existing model gateway available for a dedicated key.
See [product behavior](../PRD.md#slack-notification-pilot).

The worker calls the model only with daily update bodies and opaque source IDs.
It validates verbatim excerpts before posting attributed plain text to Slack.
Model and Slack clients have bounded requests and separate credentials. No model
gets Slack tools or Lantern write authority. The gateway's management credential
is used only during provisioning, never by the worker.

Keep the delivery journal in a durable local SQLite file. Reserve each dated
recipient/hour or dated digest/destination before posting. Ambiguous sends remain
for reconciliation rather than automatic reposting. Host scheduling checks only
the current local slot, without missed-hour backlog delivery.

## Rationale and alternatives

The existing Team API already enforces active membership, department scope and
team-only goal visibility, consistent with [ADR 0021](0021-gradual-api-first-access.md).
An in-app scheduler would need application lifecycle work, new persistence and
runtime grants before the engineer can test delivery. A model-driven autonomous
Slack agent would also need broader tools and an identity boundary. This worker
can test delivery without either expansion and cannot edit Lantern records.

Python's standard library supplies HTTP, IANA timezone handling and SQLite on the
chosen host without another package runtime. The worker's public CLI is tested
against the real Lantern HTTP interface backed by isolated PostgreSQL schemas;
model and Slack transports use local HTTP fixtures.

## Consequences

Deployment and the `off`/`engineer`/`team` delivery switch belong to the independent
worker, not Lantern's web deployment. Default-off configuration hides the pilot
until explicitly configured. Team delivery needs verified mappings and suitable
Slack channel membership. Expiring integration/model keys require renewal.
SQLite is a single-host deployment choice, not a distributed queue; all runners
must share its durable path. Slack and SQLite do not provide an atomic transaction.

Account-linking, settings editable inside Lantern and writing updates from Slack
remain [separate planned work](../plans/slack-update-bot.md). This pilot does not
change JFP One identity, grant owner/role authority or extend the read-only token.
Model-selected grouping can be wrong or omit material; recipients can read the
originals. Live engineer testing precedes team rollout; local fixture tests do not
prove hosted delivery or useful notification push behavior.
