# What’s New in Lantern

Draft implementation plan · 15 December 2026 · For owner review

The [product specification](../rules/whats-new.md) defines expected behaviour. [Parent issue #384](https://github.com/JesusFilm/lantern/issues/384) tracks delivery.

A member following a link to `/whats-new` can see what they can try in Lantern, recognise it from a screenshot and go straight to the feature. The same announcement travels with the implementing PR and appears in an authenticated JSON feed. Turning on a feature needs no follow-up publishing PR.

## Boundaries

- Lantern only. No sidebar link, badges, notifications, publishing UI, external credentials or cross-product reader. Keep the existing departmental Changelog and its history intact.
- Keep [GitHub product release notes](../operations/release-notes.md) and the workflow-owned `release-feed` branch independent. They describe verified deployments, including hidden changes. What’s New describes availability. Keep announcements out of that feed. The repository itself is public, so commit only public-safe copy and synthetic imagery.
- Start with one illustrated announcement for the page itself. Use fictional entries in tests. Leave historical backfill out of the pilot.
- Register `whats-new` under the [feature flag process](../development/feature-flags.md). It gates the page, feed and all images. An entry can further restrict visibility using its own flag. Use the existing server-resolved account, active department membership and preview rules. All eligible departments read the same product announcements.

## Author once

Keep each stable slug in its own directory. For example, `whats-new/collapsible-sidebar/index.md` could contain the following illustrative entry alongside `collapsed.webp`.

```markdown
---
id: collapsible-sidebar
title: More room to write
date: 2026-12-15
type: improvement
summary: Collapse the sidebar while you work on a position focus.
flag: sidebar-collapse
action:
  label: Open position focuses
  url: /?page=focuses
---

Select **Collapse sidebar** above your profile. Select the expand control to bring the labels back.

![The collapsed sidebar beside a position focus](collapsed.webp)
```

Require a unique, immutable ID matching the folder, title, authored calendar date, type (feature, improvement or fix), summary and body. Flag and action are optional. Allow multiple images in reading order with meaningful alt text. Require a screenshot for visual changes. A text-only fix can explain its effect without an image.

Parse YAML and a limited Markdown subset once at build time. Support paragraphs, headings, lists, emphasis, links and images. Reject raw HTML, unsafe links, unknown flags, incomplete actions, path traversal, symlinks, missing or oversized files and invalid dates. Permit local WebP files only and root-relative Lantern links. Propose a 500 KiB limit per image, checked against the pilot capture before adoption.

Build a typed, server-only catalogue and copy reviewed assets into `dist` outside `dist/client`. The [runtime image](../../Dockerfile) ships that directory. Keep private material out of public assets, browser bundles, source maps and Vite's development file serving. Generate the JSON response from the filtered catalogue on request so dates and visibility stay current.

## Publication and ordering

Use a small PostgreSQL table keyed by announcement ID with a first-release timestamp. Content stays in Git. An authored date alone would misdate a delayed rollout. Writing the release date back to Git would require a second PR. Confirm the persistence choice with the owner and record it under [ADR guidance](../adrs/AGENTS.md) before implementation.

| Production state | Reader experience | Timestamp |
| --- | --- | --- |
| Either applicable flag off | Entry absent, direct image unavailable | Preserve any existing value |
| Preview required | Only eligible preview accounts see it | Show Preview and authored date until released |
| Page on and entry unflagged or on | Available to active members | Record once |
| Disabled and later restored | Hidden, then visible in its original position | Keep first release |

At production web startup after schema readiness, use the resolved deployment states, independent of any user or first page view. Insert eligible IDs in one parameterized transaction using the database clock and conflict-safe inserts. Concurrent replicas, restarts, content corrections and rollbacks must preserve timestamps. Never use build mode alone to identify production. Local and staging use authored dates for examples and never establish production release dates. When retiring a released flag, remove the entry’s flag reference in the same PR and preserve its ID.

**Timing limitation.** Railway variable changes redeploy the app. Startup measures the first production startup with both gates open. A deployment could fail before serving traffic. This is an approximation of availability, separate from verified deployment evidence. Review this tradeoff with the owner. If exact successful rollout time is essential, use a verified activation signal before recording instead. On a recording failure, keep other Lantern pages available, log a sanitized failure, retry idempotently and return a temporary error for affected publication reads until consistent.

Sort released entries by first release descending, breaking ties by stable ID. Show unreleased previews separately above them for eligible testers. Use UTC timestamps in JSON and New Zealand calendar dates on the page.

## Reader and feed contract

Mount all three GET routes through [session access](../../server/access.ts) before static and development middleware. Share one visibility operation across them. Use private, no-store responses. Deny suspended and inactive accounts. Signed-out page visits enter existing sign-in and return to the fixed page path on success. Preserve normal sign-in elsewhere and never accept arbitrary return URLs. Feed and image requests return 401 without a session, 403 for ineligible accounts and 404 for hidden or unknown content. Serve only exact image names referenced by a visible entry.

- `/whats-new` renders a standalone responsive page with a link back to Lantern, date, title, summary, formatted body, screenshots and optional action. Support `#<id>` links on direct visits and reloads. Show clear empty, loading and retry states. Keep the announcement readable if an image fails.
- `/whats-new.json` serves JSON using the same ordered entries as the page. Propose version 1 with `version`, `product` and `entries`. Each entry includes `id`, `type`, `title`, `summary`, `authoredDate`, nullable `releasedAt`, `status`, canonical `url`, ordered `body` blocks, `images` with URL and alt text, and optional `action` with label and URL. Reference images by index within body blocks. Derive absolute URLs from configured origin. Keep internal flag names, source paths and account data out. Document example responses and test the versioned contract. A future reader can upsert by product and ID, but still needs approved access.
- `/whats-new/images/<id>/<filename>` streams the approved WebP after the same checks. A copied URL must stop working when the viewer loses access.

## Implementation order and proof

For each slice start with a failing public-behavior test, implement the smallest complete change and rerun it before moving on. Use isolated real PostgreSQL schemas for HTTP and browser journeys per [Testing](../development/testing.md).

1. **Catalogue and build.** Add the parser, validator, typed output and private packaging. Prove valid multi-image entries round-trip, bad input fails with useful file diagnostics and production builds include assets only in private output. Wire `npm run whats-new:check` into the existing PR build without invoking Chromium or capture.
2. **Publication.** Add the versioned migration, scoped runtime grants and schema readiness checks. Exercise concurrent boots, off → preview → on, late entries on an already enabled flag, toggles, removed flags, rollback, database failure and recovery. Verify no production dates arise from staging or preview.
3. **Authenticated delivery.** Add the shared read operation, feed and image routes. Test both flags independently, allowed and excluded preview accounts, signed-out, suspended and former members, forged paths, missing assets, cache headers and attempts to bypass through static or development paths. Update the [operation inventory](../api/inventory.md) and document session-only access.
4. **Page.** Render the feed in React. Test sign-in return, direct links, refresh, desktop and phone, keyboard navigation, image alternatives, action destinations, empty and failure states. Compare visible IDs and order with JSON. Verify there is no sidebar entry and existing Changelog behavior is unchanged.
5. **Capture and pilot.** Reuse the [manual’s synthetic world](../../tools/manual/world.ts) and stable [capture helpers](../../tools/manual/capture.ts) with a named scene per announcement. Add `npm run whats-new:capture -- <id>`. Allow a first capture before referenced files exist by running the scene against a fixture catalogue. Keep normal build validation strict. Render against fictional fixtures, encode WebP and stage writes until every requested shot succeeds. Test unknown IDs, failed scenes, unrelated files remaining untouched and explicit overwrite protection. Use a seeded example for the page’s own screenshot to avoid recursive capture. Review the result on phone and desktop. Manual regeneration and CI must never rewrite historical captures.
6. **Contributor handoff.** Add a short authoring guide with examples and troubleshooting. Apply the guidance below with the working commands. Update the PRD, QA manual slides, screenshots and release instructions. Regenerate the [manual](../development/manual.md). Retire this plan once the living guides cover delivery.

## Proposed AGENTS.md addition

Add this under “Read for the task” when the tooling lands, linking the new guide at `docs/development/whats-new.md`.

> For user-facing changes, consider whether a Lantern member would benefit from knowing what changed or how to use it. For a new capability, meaningful improvement or noteworthy fix, include a What’s New entry in the same PR. Skip internal refactors, routine maintenance and minor wording corrections.
>
> Follow the What’s New guide. Write the benefit and how to try it in `whats-new/<id>/index.md`. Keep the ID stable, use the authored date and include the feature flag when applicable. Leave release timing to Lantern. Remove the flag reference when retiring the flag.
>
> For visual changes, run `npm run whats-new:capture -- <id>` on demand with fictional data. Check that copy and images are safe for the public repository, inspect each image for clarity, add descriptive alt text and commit the WebP files beside the entry. Preserve earlier screenshots unless deliberately correcting that entry. Run `npm run whats-new:check` and report the checks in the PR. Keep the QA manual current separately.

## Release checklist

- Track the implementation with the `feature-flag` issue label and `Flag: whats-new`. Include concrete QA journeys in the PR. Obtain the owner’s decision on agent instructions. Apply [protected review](../operations/review-gate.md) for any workflow or release-tool changes.
- Run typecheck, production build, announcement validation, local tests and manual freshness checks. Exercise real staging sign-in for the return-path change. Check direct image access, JSON parity and both flag states using approved test accounts.
- Follow the [manual schema promotion path](../operations/releasing.md). Deploy hidden, verify preview, then have the owner enable general access. Check the first timestamp and order across a restart. To withdraw the page, turn off `whats-new` and retain timestamp rows. Rehearse disable and restore in isolation before production.
