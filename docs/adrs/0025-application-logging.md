# Environment-controlled application logging

Date: 2026-12-01

Status: Accepted by the repository owner

## Decision

Lantern owns a catalog of structured application events. Hosted processes send eligible events directly to Datadog's HTTPS logs intake, after applying an environment-specific enable switch, severity threshold and field allowlist. The browser can signal a first-party exception to Lantern after sign-in. Only the server holds intake credentials and generates correlation references.

| Environment | Normal operation | During verification or investigation |
| --- | --- | --- |
| Staging | Disabled | Enable INFO or ERROR for a bounded exercise. Disable on completion. |
| Production | Enabled at ERROR after initial verification | Temporarily select INFO to trace approved actions. Return to ERROR afterward. |
| Local | Disabled | Opt in to a private, append-only JSON Lines file. File rotation is deferred. |

Only a committed review request or confirmation qualifies for INFO. New actions require owner approval and a volume estimate. Capture independent unexpected failures, including repeated occurrences. Each occurrence contributes to the error rate. A fault that propagates through multiple handlers should produce one report. Application errors are best effort. The browser intake has a separate size and rate boundary because clients can generate arbitrary reports.

## Rationale and consequences

Forwarding the service's entire console stream would also ingest polling-related diagnostics, progress-save phases, provider attempts and operational output. A dedicated sink lets the application control exactly what it sends. Local runs can exercise the same event format without an external account or network connection.

Production's normal threshold intentionally leaves gaps in historical activity. An investigation can enable INFO for future actions. Absence of an event cannot prove an action failed. Repeated server faults can increase cost, and a disabled or unavailable sink leaves a gap in error-rate monitoring. The follow-up monitor will bring a sustained production error rate to Slack for triage. [Logging issue](https://github.com/JesusFilm/lantern/issues/281) · [Alert issue](https://github.com/JesusFilm/lantern/issues/297)

Configuration and the deployed evidence procedure are in the [logging runbook](../operations/logging.md).
