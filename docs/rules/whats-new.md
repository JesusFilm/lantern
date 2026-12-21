# What’s New in Lantern

Monthly timeline · [Implementation #409](https://github.com/JesusFilm/lantern/pull/409) · 16 December 2026 · [Parent issue #384](https://github.com/JesusFilm/lantern/issues/384) · [Specification PR #383](https://github.com/JesusFilm/lantern/pull/383)

What’s New replaces the department Changelog for sharing product updates. Engineers publish one set of announcements for all departments. Older departmental entries are excluded from What’s New.

A member following a shared link can see what to try, recognise the change and open it. Engineers decide when to announce a change.

The [Highlights specification](../plans/whats-new-highlights.md) describes the monthly full-entry design in [#406](https://github.com/JesusFilm/lantern/issues/406).

## WN-01 — Read and share an update

Open **What’s new** at the bottom of the sidebar, immediately above **Collapse sidebar** when that control is available. The link remains accessible in the collapsed icon rail and phone menu, and when sidebar collapse is disabled. Show it only to members with active department membership. Members can also open `/whats-new` directly or follow a permanent `/whats-new#<id>` link. Give the link a softly twinkling sparkle icon, with a quicker twinkle on hover. Keep it still for reduced-motion preferences. Do not add notifications or unread indicators. Provide a way back to Lantern.

After sign-in, return to the fixed page path. Reach a published entry on direct visits and refresh. Unknown or removed IDs reveal no details. Show the date, title, summary, formatted explanation and screenshots in reading order, with an optional labelled action. Support keyboard, phone and desktop navigation. Use meaningful alternative text and keep the explanation readable if an image fails. Distinguish loading, no updates and a failure with a retry action.

Follow **Account → Appearance** on every visit, including shared links and reloads. Light keeps the original pure white reading page (`#FFFFFF`) as a deliberate design exception to Lantern’s usual blue-grey canvas (`#F4F6F8`). Dark uses Lantern’s dark canvas and palette. System follows device changes while the page is open. Preserve the original colours of screenshots and illustrations. Revisit the white exception explicitly if page backgrounds are standardised. See the [appearance decision in #423](https://github.com/JesusFilm/lantern/issues/423).

Read complete entries grouped by month. Every entry shows its date, type, title, summary, instructions and images immediately. Include an optional labelled action after the body only when there is a useful destination. Selecting an entry title copies its permanent link and shows a single temporary “Link copied” chip. Each new copy attempt replaces the previous feedback. Report copy failures without claiming success. Opening a shared link focuses and scrolls to the matching article without a visible focus box; keyboard focus on the share control remains visible. See the [updated specification](../plans/whats-new-highlights.md).

## WN-02 — Apply the same audience everywhere

Only a signed-in, admitted, unsuspended account with active department membership can read announcements. All eligible members across departments see the same entries. The page, JSON feed and screenshots have no rollout flag, per-entry flag or preview audience. Knowing the URL grants no access. A linked destination still enforces its own permissions and feature settings.

Check access on every request. Signed-out page visits enter sign-in. Data and image requests return 401 without a session, 403 for a suspended or inactive member and 404 for unknown resources after authorisation. Prevent shared caching and unauthenticated access through static or development assets.

The GitHub repository is public. Commit only public-safe copy and fictional screenshots. Keep confidential material out of these files.

## WN-03 — Choose when to publish

An engineer prepares an announcement when the change is ready for members. It may ship with the change or in a later PR. Running the capture command creates local files. The entry becomes visible when a build containing it is deployed. There is no publication database, startup recording or automatic connection to feature rollout.

The Markdown `date` is the publication date chosen by the engineer. Display the calendar date without timezone conversion. Sort newest first, with stable ID ascending for ties. A future date does not schedule publication. Keep the ID and date when correcting or restoring an entry. To withdraw it, remove its directory and deploy. Disabling a linked feature does not remove the announcement.

## WN-04 — Provide a reusable feed

`/whats-new.json` returns version 1 with `version`, `product` (Lantern) and `entries`. Browsing shows features and improvements in feed order with the same content. The feed also retains historical fix entries, which are omitted from browsing and remain readable by authorised direct links. Return an empty array when there are no published entries. Product and immutable entry ID identify a record.

Each entry carries `id`, `type`, `title`, `summary`, `date` (YYYY-MM-DD), an absolute permalink `url`, ordered `body` blocks, `images` with absolute URLs and alt text, and an optional `action` with label and absolute URL. Image blocks reference the image list by index. Exclude rollout state, source paths and account information. Document and test the exact block vocabulary with the first feed.

Preserve the v1 `fix` vocabulary for compatibility. The current catalogue contains no fixes.

## WN-05 — Author and validate once

Publish new capabilities and substantial improvements that make a familiar task easier or more useful. Skip fixes, routine maintenance, internal changes and minor wording corrections. Use `whats-new/<id>/index.md` with a stable unique slug matching the folder. YAML frontmatter supplies `id`, `title`, `date`, `type` (feature, improvement or fix), `summary` and optional `action`.

Make the title and summary explain the task and benefit. Explain how to try the change in the body. Support paragraphs, headings, lists, emphasis, links and multiple local WebP screenshots. Illustrate visual changes. Keep full screenshots legible on a phone. The v1 validator still accepts `fix`. Reject invalid metadata including flag fields, unsupported markup, unsafe links, missing alt text, inconsistent IDs and invalid, missing, oversized or escaping assets with file-specific diagnostics. CI validates every PR without refreshing historical images.

Actions and inline links use root-relative Lantern paths. [ADR 0037](../adrs/0037-whats-new-file-links.md) allows one exception for inline links so readers can reach technical guidance directly. Use `https://github.com/JesusFilm/lantern/blob/<ref>/<file-path>` for any file in Lantern’s repository, with an optional section or line fragment. Query strings on GitHub links and other external destinations are excluded. Widening this exception requires an owner-approved decision update.

## WN-06 — Preserve the release illustration

Follow the [contributor guide](../development/whats-new.md). Run `npm run whats-new:capture -- <id>` for a named scene on a real Lantern screen with fictional fixtures. Inspect the WebPs, run `npm run whats-new:check` and commit the reviewed files beside the Markdown. A failed capture leaves prior files intact. Replacement requires explicit intent. Capturing another entry or refreshing the QA manual leaves historical images untouched.

## WN-07 — Pilot boundary

Ship one illustrated entry introducing the page. Leave historical backfill, an editor, machine credentials and cross-product collection for future decisions. [GitHub deployment notes](../operations/release-notes.md) continue to describe verified deployments independently.
