# What’s New in Lantern

[Product rules](../rules/whats-new.md) · [Parent issue #384](https://github.com/JesusFilm/lantern/issues/384)

## Publish when ready

The page is available to eligible members who know `/whats-new`. There is no navigation entry, page flag, announcement flag or preview audience. Membership checks protect each request. Engineers choose when members should hear about a change, independently of the feature implementation PR. Confirm the destination is usable by the intended readers before publishing.

For example, write `whats-new/collapsible-sidebar/index.md` alongside `collapsed.webp`.

```markdown
---
id: collapsible-sidebar
title: More room to write
date: 2026-12-15
type: improvement
summary: Collapse the sidebar while you work on a position focus.
action:
  label: Open position focuses
  url: /?page=focuses
---

Select **Collapse sidebar** above your profile. Select the expand control to bring the labels back.

![The collapsed sidebar beside a position focus](collapsed.webp)
```

Register a named scene and run `npm run whats-new:capture -- collapsible-sidebar`. Review the synthetic images, run `npm run whats-new:check`, then submit the files together. Only deployment publishes them. Keep the chosen date and stable slug across corrections. Remove the directory to withdraw an entry. Never publish confidential text or screenshots to this public repository.

## Delivery and proof

Use failing public-behaviour tests first. Exercise HTTP and browser interfaces against [isolated PostgreSQL](../development/testing.md).

1. **Catalogue #385.** Parse the YAML fields and restricted Markdown. Preserve ordered text and picture references. Reject invalid calendar dates, unknown metadata, raw HTML, unsafe URLs, traversal, symlinks and missing, invalid or oversized WebPs (500 KiB maximum). Validate all entries during builds. Package only reviewed content in private server output and guard both Vite configurations, bundles and maps.
2. **Capture #387.** Reuse the [manual world](../../tools/manual/world.ts) and [capture helpers](../../tools/manual/capture.ts) with pinned Chromium. Support first capture before pictures exist. Stage files until every shot succeeds. Require explicit overwrite and preserve other entries through failure, CI and manual regeneration.
3. **Delivery #388, after #385.** Use [session access](../../server/access.ts) before development and static middleware. Share the current membership decision across the page, JSON and images. Use private no-store responses. Prove 401, 403, 404, forged paths and access loss. Document the v1 feed and [operation inventory](../api/inventory.md). Use configured-origin links. Sort by date descending and ID ascending. No migration, startup write, preview check or deployment signal is needed. #386 is superseded.
4. **Page #389, after #388.** Render the feed on a standalone responsive page. Check signed-out visits, fixed sign-in return, visible anchors on refresh, unknown IDs, keyboard navigation, image alternatives, actions, empty, loading, retry and missing-image states. Compare order with JSON. Keep the sidebar and Changelog unchanged. Regenerate and inspect the [QA manual](../development/manual.md).
5. **Pilot #390, after #387 and #389.** Seed a fictional example to illustrate the page without recursion. Review phone and desktop legibility. Rehearse a second temporary entry, check the first image stayed unchanged, verify access and remove the example. Publish the contributor guide and retire this plan once the living guides cover delivery.

## Proposed agent instructions

For a new capability, meaningful improvement or noteworthy fix, consider whether and when members would benefit from an announcement. Skip internal refactors, routine maintenance and minor wording corrections. Follow the What’s New guide to write `whats-new/<id>/index.md` with a stable slug, chosen date, benefit and steps. An announcement may be a separate PR. For visual changes, run `npm run whats-new:capture -- <id>` with fictional data. Review copy and images for public exposure and clarity, supply descriptive alt text and commit reviewed WebPs beside the entry. Preserve historical images. Run `npm run whats-new:check` and report results. Keep the QA manual current separately.

## Release

Obtain the owner decision for agent instructions under [change review](../operations/review-gate.md). Follow [releasing](../operations/releasing.md) for the auth change, including holding automatic promotion and verifying real staging sign-in. Once deployed, all eligible members with the URL can read the page. Correct or withdraw content through a new deployment. Do not change the separate GitHub release feed or departmental Changelog.
