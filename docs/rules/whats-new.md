# What’s New in Lantern

Proposed product specification · 15 December 2026 · [Parent issue #384](https://github.com/JesusFilm/lantern/issues/384) · [Review #383](https://github.com/JesusFilm/lantern/pull/383)

These rules describe the intended pilot. They await owner review and do not establish that the feature is live. Each rule applies to the pilot unless marked as a future decision.

A returning member should be able to answer “What can I try today?” from a single link. A contributor should be able to explain the change once, in the same PR that delivers it.

## WN-01 — Read and share an update

A member opens `/whats-new` directly or follows a permanent `/whats-new#<id>` link. After sign-in the member returns to the page. A visible entry can be reached on initial load or refresh. A hidden or unknown ID reveals no title, image or other details. There is a way back to Lantern and no new sidebar item.

Show the date, title, summary and formatted explanation with screenshots in reading order. An optional labelled action opens the relevant Lantern destination under its usual access checks. Members can read and navigate by keyboard, on a phone or on a desktop. Every image has meaningful alternative text. A missing image leaves the explanation usable. Distinguish loading, no visible updates and an error with a retry action.

## WN-02 — Apply the same audience everywhere

Only a signed-in, admitted, unsuspended account with active department membership can read announcements. Eligible members across departments see the same Lantern content, subject to their own preview access. Use [Lantern’s flag rules](../development/feature-flags.md) for both the page flag `whats-new` and any entry flag. An absent entry flag adds no restriction.

| Page flag | Entry flag | Who sees the entry and its images |
| --- | --- | --- |
| Off | Any | Nobody. The whole page and feed are unavailable. |
| Preview or on | Off | Nobody. Omit the entry even for preview accounts. |
| Preview | Preview, on or absent | Eligible preview members only |
| On | Preview | Eligible preview members only |
| On | On or absent | All eligible members |

The page, JSON and every direct image request use the same current decision. A copied link grants no access. Signed-out page visits enter sign-in. Data and image requests return 401 without a session, 403 for a suspended or inactive member and 404 for hidden or unknown resources after authorisation. Prevent shared caching and unauthenticated access through Lantern’s static or development assets.

**Repository visibility.** Lantern’s GitHub repository is public. Committed copy and images can be read there before release. Only publish material suitable for that exposure, including fictional screenshot data. Keep confidential changes out of these files. Confidential pre-release authoring would need a separate private source.

## WN-03 — Date an announcement once

The authored date records when an entry was written. The first production startup containing the entry with the page and all applicable flags generally on sets its release time automatically. No reader visit, second PR or manual date edit is required. This measures eligibility at startup. A failed deployment can record a time before anyone sees the update. It is not evidence of successful deployment.

- Local, staging and preview never establish the production release time. Show the authored date for unreleased examples. Mark entries requiring preview access as Preview.
- Put unreleased previews first, then released entries newest first. Use the authored date for undated examples and stable ID ascending to break ties. Display calendar dates in New Zealand time. Keep authored calendar dates unchanged.
- Preserve the first timestamp across restarts, concurrent starts, corrections, rollback, withdrawal, re-enabling and flag retirement. Visibility still follows WN-02. A new entry for an already released feature receives its own timestamp.
- On a recording failure, retry safely. Affected reads show temporary unavailability until consistent. Keep other Lantern pages available.

**Example.** An entry written in December is previewed in January and enabled for everyone in February. Its release date is in February. Hiding and restoring it in March returns it to its February position.

## WN-04 — Provide a reusable feed

`/whats-new.json` returns version 1 with `version`, `product` (Lantern) and `entries`. Use the same visible IDs, ordering and content as the page, including an empty array when appropriate. Consumers can identify a record by product and immutable entry ID.

Each entry carries `id`, `type`, `title`, `summary`, `authoredDate`, nullable UTC `releasedAt`, `status`, an absolute permalink `url`, ordered `body` blocks, `images` with absolute URLs and alt text, and an optional `action` with label and absolute URL. Image blocks reference the image list by index. A consumer can reconstruct interleaved text and screenshots without parsing the page. Exclude internal flag names, source paths and account information. Document and test the exact block and status vocabulary with the first feed.

## WN-05 — Author and validate once

Include meaningful new capabilities, improvements and noteworthy fixes in the implementing PR. Skip routine maintenance, internal changes and minor wording corrections. Use `whats-new/<id>/index.md` with a stable unique folder-matching ID. YAML frontmatter supplies `id`, `title`, authored `date`, `type` (feature, improvement or fix), `summary` and optional `flag` and `action`. Remove a retired flag reference in the same change without changing the ID.

Explain the benefit and how to try it. Support paragraphs, headings, lists, emphasis, Lantern links and multiple local WebP screenshots. Illustrate visual changes. Text-only fixes can stand alone. Give authors a file-specific error for invalid metadata, unsupported markup, unsafe links, unknown flags, missing alt text, inconsistent IDs or invalid, missing, oversized or escaping assets. CI checks every PR without recapturing images.

## WN-06 — Preserve the release illustration

Capture a named announcement on demand against a real Lantern screen with fictional fixtures. Inspect the result and commit the WebP files alongside the Markdown. A failed capture leaves existing files intact. Replacing an existing image requires explicit intent. Capturing another announcement or refreshing the QA manual leaves historical images untouched. The contributor guide and AGENTS.md describe the authoring, capture, review and validation steps.

## WN-07 — Pilot boundary

Ship one illustrated entry introducing the page. Leave historical backfill, notifications, unread indicators, an editor, machine credentials and cross-product collection for future decisions. Preserve the departmental Changelog and its history. [GitHub deployment notes](../operations/release-notes.md) continue to describe verified deployments, including features hidden in Lantern. Their release feed stays independent.
