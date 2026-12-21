# What’s New links to files in Lantern’s GitHub repository

Date: 2026-12-21

Status: Accepted by Jaco.

## Context

The [original plan](https://github.com/JesusFilm/lantern/blob/f73f0776460c45f2550407c79146b9e41cc4a12a/docs/plans/whats-new.md#L38) restricted links to Lantern paths. We found no recorded explanation for excluding all external destinations. The original intent remains uncertain.

The Position Focus MCP announcement needs to point members to technical setup instructions. Keeping those instructions in the repository lets members share the guide with their assistant. A short, descriptive link keeps the announcement easy to scan on a phone and takes readers directly to the right section.

## Decision

Allow inline Markdown links to files anywhere in **JesusFilm/lantern** using `https://github.com/JesusFilm/lantern/blob/<ref>/<file-path>` with an optional fragment. Use a branch, tag or commit and a file path. Omit query strings. Actions still take members to Lantern pages and illustrations remain local WebPs.

We considered allowing files in every JesusFilm repository. The first guide lives in Lantern, so we can meet the current need without extending trust to every repository in the organisation. Keeping all links internal would require a second home for the guide or leave readers to copy a URL and find the instructions themselves.

## Consequences

The [catalogue validator](../../server/whats-new-catalogue.ts) checks the URL form offline. Authors verify that the linked file and section exist and are appropriate for members. A branch link follows edits and can break if the file moves. The [v1 feed](../api/whats-new.md#response) keeps its shape and preserves absolute GitHub links in Markdown. Readers must handle both link forms. No access grants or data storage change.

Before allowing another repository, host, URL form or use of external links, obtain owner approval and update this decision (or record a superseding ADR). Update [WN-05](../rules/whats-new.md#wn-05--author-and-validate-once), the [writing guide](../development/whats-new.md#links), feed contract, validator and tests together.
