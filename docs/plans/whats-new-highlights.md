# What’s New · Highlights timeline

Selected design, awaiting implementation · [Issue #406](https://github.com/JesusFilm/lantern/issues/406) · [Prototype PR #407](https://github.com/JesusFilm/lantern/pull/407)

A returning member can scan the last few months, see what they can now do, and try one change without losing their place. Publish new capabilities and substantial improvements that make familiar work easier. Leave fixes out of the timeline.

## Visual reference

Reproduce **D · Highlights** as closely as possible. Use the [pinned prototype](https://github.com/JesusFilm/lantern/blob/57fbba6ba9ce66aa084240186c3d64cd22b02334/tools/whats-new-prototype/README.md) to resolve details of spacing, framing, colour and interaction. Run `npm run whats-new:prototype` on that revision and open D. The [view](https://github.com/JesusFilm/lantern/blob/57fbba6ba9ce66aa084240186c3d64cd22b02334/client/WhatsNewPrototype.tsx) and [styles](https://github.com/JesusFilm/lantern/blob/57fbba6ba9ce66aa084240186c3d64cd22b02334/client/whats-new-prototype.css) capture the selected design.

| State | Desktop, 1280 × 900 | Phone, 390 × 900 |
| --- | --- | --- |
| Browse | [December with screenshots on the right](https://github.com/JesusFilm/lantern/blob/57fbba6ba9ce66aa084240186c3d64cd22b02334/tools/whats-new-prototype/1280.png) | [Month marker and stacked preview](https://github.com/JesusFilm/lantern/blob/57fbba6ba9ce66aa084240186c3d64cd22b02334/tools/whats-new-prototype/390.png) |
| Read | [Look back at last week, expanded](https://github.com/JesusFilm/lantern/blob/57fbba6ba9ce66aa084240186c3d64cd22b02334/tools/whats-new-prototype/1280open.png) | [Expanded entry and return to the timeline](https://github.com/JesusFilm/lantern/blob/57fbba6ba9ce66aa084240186c3d64cd22b02334/tools/whats-new-prototype/390open.png) |

Use the regular Lantern page, feed and appearance settings. Leave the switcher, sample stories, variant parameters and other layouts on the reference branch. No hero, category filters, search, fixes archive, sidebar entry or unread state.

## Browse by month

- Keep the standalone header with Lantern on the left, **Back to Lantern** on the right, a fine rule and **What’s New in Lantern** below. Use a white surface in light mode and corresponding Lantern theme colours in dark mode.
- Centre the page within 69rem including its gutters. Give each month a teal dot on a fine vertical line and a bold month and year. At desktop widths reserve 13rem for the rail and month. Separate stories with fine horizontal rules and 2rem of breathing room either side. Avoid boxed cards.
- Follow the feed’s descending calendar dates and ascending ID order for ties. Group by the authored month and year without local timezone shifts. Omit empty months. A single story uses the same layout.
- Present a mint **New feature** or lavender **Improvement** label beside the short date, then a bold title, one benefit-focused summary and teal **See how →**. Retain the words in both themes so colour is never the only cue.
- Place the first illustration to the right in a softly tinted, rounded frame occupying about 38% of the row. Keep the top of the image visible in the preview crop. Show the complete image in the article. With no usable thumbnail, let the text use the available width. Keep the preview image decorative because the link already describes the update.
- At 920px and below, move the month above the entries and keep the narrow rail. At 660px and below, stack the image below **See how**. Allow metadata and long titles to wrap. Preserve the line, readable text and reachable actions at 320px.

## Open, share and return

1. A plain visit to `/whats-new` shows collapsed previews. Make each entire row one real link with the title in its accessible name and visible keyboard focus.
2. Activating the row or following `/whats-new#<id>` as an eligible member replaces that preview in place with the full article. Only one story opens at a time. Keep its neighbours and month in place. Focus the article and keep the heading visible as earlier images load.
3. Keep the full date, type, linked title and link icon, summary, formatted instructions and illustrations in authored order. Show the optional labelled action after the body. Keep the page usable if an image fails and show its description in the article.
4. **Show less** clears the fragment, collapses the story and returns focus and scroll position to its preview. Browser Back, Forward, reload and copied links must restore the state indicated by the address. A missing or withdrawn ID gives the existing unavailable message without disclosing content.

## Publishing and compatibility

Follow the [writing guide](../development/whats-new.md). The author supplies the title, summary, first illustration and steps once. Derive grouping, labels, thumbnail and **See how** in the client. No new metadata, upload or duplicate image is needed.

Keep the [v1 feed and access rules](../api/whats-new.md). No change to sessions, sign-in return, caching, active membership, destination permissions, image delivery or feature flags. Preserve distinct loading, empty, retry, expired-session and denied states. A signed-out visitor resumes at the fixed page path after sign-in.

The current catalogue has no fixes. Proposed compatibility treatment for WN-04, awaits owner review. Keep `fix` readable in v1 and omit it from browsing. If historical fixes exist, preserve their authorised direct links without adding a fixes view. Do not delete content or narrow the schema. The prototype demonstrates only the browsing policy.

## Acceptance evidence

- Compare the same fictional stories at the four reference states above. Include side-by-side captures in the implementation PR and explain visible differences. Check dark mode, 320px, keyboard order and both responsive transitions. Match the design while preserving accessibility and production behaviour.
- Exercise two months, a year boundary, equal dates, long text, one story, no stories, no action, multiple images, missing media and unavailable IDs. Test deep links, reload, history and return focus with isolated PostgreSQL and Chromium.
- Retain HTTP tests for feed ordering, authenticated assets and denial on lost membership. Keep the existing [business rules](../rules/whats-new.md) and test expectations for unaffected behaviour.
- Update the What’s New QA slide, fictional scenes and desktop and phone captures with the production change. Regenerate and check the [manual](../development/manual.md). Verify the catalogue, typecheck, build and run the full suite.
