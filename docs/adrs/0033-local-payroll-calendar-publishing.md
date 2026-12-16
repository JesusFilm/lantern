# Publish payroll leave through the existing connected Calendar task

Date: 2026-12-16
Status: Accepted by the repository owner in the 16 December chat: sync everyone
and use Codex's existing Calendar integration without another Google client.

## Decision

Keep the local payroll collector from [ADR 0030](0030-local-availability-import.md).
After publishing and verifying a complete payroll snapshot in Lantern, retain
only the latest normalized snapshot in a private local file. Extend the existing
hourly Codex availability task to publish that snapshot through its connected
work Calendar account. The destination remains JF Solutions Team. Product
behavior is recorded in [AV-09](../rules/availability.md#av-09--approved-payroll-leave-is-published-to-the-team-calendar).

The Python worker has no access to chat's connector tools or tokens. It exports
verified data, while the Codex task performs calendar operations. Do not extract
connector tokens or introduce a second OAuth client. Keep the existing morning
payroll timer and hourly availability task, including its model and notification
settings. No second scheduler is required.

Use the tested local planner to validate snapshot freshness, explicit payroll
member mappings and complete Calendar collection before producing operations.
Identify managed events by a stable digest in their description; never take
ownership of a manual event by display-name matching. Read every calendar page
in the snapshot's bounded coverage, apply creates/updates before cancellations,
and read the calendar back through the planner before recording success. Published
payroll projections are excluded from Calendar-to-Lantern normalization.

## Rationale and consequences

The owner already has a working Calendar connection in the existing local Codex
task. Reusing it avoids new Google credentials and consent setup. The Python
worker still runs independently of Codex; calendar publishing additionally
requires the desktop app and the local scheduled task to run.

Calendar writes are not transactional with Lantern imports, and the connector
does not expose conditional If-Match writes. The task rereads each managed event
before changing it, checks its planned identity/version, and stops on visible
conflicts. It cannot eliminate a simultaneous edit after that check. A partial
failure may leave some changes applied; marker-based retries and complete
read-back make the next run converge without blindly repeating creates.

A failed or stale source snapshot cannot generate cancellations. Historical
events outside complete source coverage remain untouched. The private export
contains normalized identities/dates/durations, not credentials or leave reasons.
This needs no web schema, route or application deployment.
