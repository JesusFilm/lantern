# Production Lantern owns the Slack bot

Date: 2026-11-30
Status: Accepted; production delivery is active behind slack-updates.

## Decision

Production Lantern owns the bot's settings, identity mappings, scheduling, signed
Slack input and delivery records. Keep durable state in PostgreSQL and inject
Slack and digest transports. A scheduler in the application claims dated delivery
jobs through PostgreSQL so overlapping application instances cannot independently
send the same job. Signing and bot credentials stay in server configuration.
The existing AI gateway supplies digest inference only; it holds no Lantern or
Slack write credential.

This replaces the long-term independent-worker approach in
[ADR 0023](0023-independent-slack-notification-worker.md). The independent pilot
timer is disabled; production owns scheduling and retains the imported delivery
receipts. Do not run both schedulers.

Automatically match active, admitted Lantern members to active human Slack
accounts by exact normalized email in the configured workspace. The owner
explicitly rejected a separate linking journey for onboarding. Fail closed for
missing or ambiguous matches. Existing mappings verified by the owner can be
imported without rematching aliases. Stable workspace/user IDs resolve signed
Slack input to a Lantern member; client input never supplies ownership or roles.
Recheck admission, membership, department and feature state for every operation.

Use the existing weekly domain operations for Slack publication, with the same
validation, private drafts, history, plan-version checks and posting points.
Use an expiring nonce bound to author, workspace, department, local date and the
opened plan/draft/publication versions. Recheck them on submission; stale forms
retain their text. Make form submission idempotent inside the same database
transaction as posting, including posting-point awards. A reused form with changed
text must reopen rather than overwrite its earlier publication.
Native child modals edit weekly goal fields through the same membership-scoped
weekly store. Preserve saved links, focus snapshots and completion rather than
re-resolve them during a text/detail/privacy edit. A generated goal ID and the
append-only plan version identify retries without another storage table. Advance
the parent nonce version in the same transaction as a goal save. Refresh the
parent with stable input IDs so Slack retains unsaved update/status input; a
failed refresh can be retried after the database commit. Include Slack’s parent
view hash so a delayed retry cannot replace a newer view.

Signed Slack ingress has its own raw-body verification and replay checks; it
neither accepts session cookies as Slack proof nor extends Team API credentials.

See the [weekly work rules](../rules/weekly-work.md) for personal calendar dates
and notification behavior. Guard the new interfaces with `slack-updates`.

## Rationale and consequences

The pilot proved delivery quickly but left control on a separate operator host.
The owner requires production to control the bot. Shared PostgreSQL state also
makes member settings and multiple app instances coherent. Requiring each person
to connect accounts would add onboarding work despite verified directory matches;
automatic matching accepts a narrower dependency on the workspace's email
identity. Exceptions need explicit owner resolution rather than name matching.

A schema release, runtime privilege updates, signed ingress configuration and
focused staging verification precede production cutover. Slack/SQL cannot form
one transaction: reserve before send, retain ambiguous outcomes for reconciliation,
and never blindly resend them. Model failure may retry before delivery; validated
excerpts prevent invented digest text. No leave/payroll integration is added.
