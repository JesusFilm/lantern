# First general availability of What’s New entries

Date: 2026-12-15

Status: Proposed, awaiting owner agreement

## Proposed decision

For [WN-03](https://github.com/JesusFilm/lantern/blob/3062e99a40ec73b852fc5ea73f9133903eb1a74b/docs/rules/whats-new.md#wn-03--date-an-announcement-once), keep content in Git and first-release timestamps in PostgreSQL. After schema readiness, each production web process submits the stable IDs when the page flag is generally on and any applicable entry flag is also generally on. Local, staging and preview never establish production release times. A single atomic insert uses the database clock and ignores conflicts on ID. Runtime can read the rows and insert IDs only. Preserve rows indefinitely, including when a build omits an entry or retires its flag. Visibility still depends on the current gates and active membership. The table contains no account or department data.

## Rationale and consequences

[Flag changes](0014-feature-flags.md) redeploy the web app. Startup captures eligibility without waiting for a reader, changing Git a second time or dating delayed releases by their authorship. A failed rollout can record a time before anyone sees the change. Verified deployment timing would require a separate activation signal and would couple publication to release tooling. Deployment evidence remains independent.

The proposed [schema change](../operations/releasing.md#manual-release-and-schema-changes) is additive and requires manual production promotion. Keep the table and its rows during rollback. Older applications ignore the table. If recording fails, retry in the background, report only the operation and return temporary unavailability for affected reads. Other pages remain usable. A retry after an outage may record a later time than the first startup attempt.
