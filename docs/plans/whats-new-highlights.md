# What’s New · Monthly full entries

Implementation contract · [Issue #406](https://github.com/JesusFilm/lantern/issues/406) · [Implementation PR #409](https://github.com/JesusFilm/lantern/pull/409)

Help returning members discover what they can now do, or how familiar work has become easier. Publish new capabilities and substantial improvements. Leave fixes out of browsing.

## Design reference

Combine the complete entries in **A · Timeline** with the monthly grouping in **D · Highlights** from [prototype PR #407](https://github.com/JesusFilm/lantern/pull/407). This specification supersedes D’s collapsed previews, “See how” and “Show less” interactions. PR #409 contains the updated visual evidence.

Keep D’s standalone header, month rail, centred page, typography, dividers and spacing. Show the entire story in reading order without an expansion step.

## Monthly timeline

- Follow **Account → Appearance**. Light deliberately retains the original pure white design (`#FFFFFF`) in place of Lantern’s usual blue-grey canvas (`#F4F6F8`). This exception applies only to What’s New. Dark uses Lantern’s shared canvas, text, links and dividers. System follows the device as it changes. Keep published images in their original colours. See [#423](https://github.com/JesusFilm/lantern/issues/423).
- Centre the page within 69rem including its gutters. Show Lantern and **Back to Lantern** above a fine rule, then **What’s New in Lantern**.
- Group by the authored month and year in descending date order, preserving ascending ID order for ties. Calendar dates must not shift with the reader’s timezone. Omit empty months.
- At desktop widths reserve 13rem for each month label and its teal dot and line. Separate entries with fine rules and 2rem of space on either side.
- Each entry shows its full date and type, linked title and link icon, benefit-focused summary, formatted explanation and every illustration in authored order.
- Place full images beside their relevant instructions in the article’s vertical reading flow. Preserve their aspect ratio and meaningful alternative text. Failed images retain their descriptions. Text-only entries remain complete.
- At 920px and below, place the month above its entries and retain the narrow rail. Allow long titles and metadata to wrap at 320px.
- No expansion controls, teaser thumbnails, category filters, search, hero, fixes archive or unread indicators.

## Optional CTA

An author may include one labelled action after the body when there is a useful destination where members can try the change. For example, **Open My week**, **Open the Guide** or **Open Account**. Omit the entire action when there is no useful destination.

The action is optional for both features and improvements. Authors choose it explicitly in the existing action metadata. Confirm the intended readers can use the destination. Its own access and feature settings still apply.

## Read and share

Members reach `/whats-new` through **What’s new** above the sidebar collapse control or in the phone menu, as described in [WN-01](../rules/whats-new.md#wn-01--read-and-share-an-update). A plain visit renders every eligible entry in full. Selecting a title copies its `/whats-new#<id>` link and briefly shows “Link copied”. Following a shared link or reloading it focuses the article without a visible focus box and keeps its heading visible as earlier illustrations load. Other entries remain readable. A missing or withdrawn ID shows the existing unavailable message without revealing content.

Keep the existing signed-out return to the fixed page path, session and membership checks, private caching, image authorization and distinct loading, empty, retry, expired-session and denied states.

The v1 feed and authored format stay compatible. Historical fixes remain readable by an authorized direct link but are omitted from browsing. Do not delete historical content or narrow the schema.

## Writing and delivery

Follow the [writing guide](../development/whats-new.md). Write the title, summary, steps and images once. No duplicate thumbnail or new metadata is needed. Leave experimental layouts, sample entries and the switcher on the prototype branch.

## Acceptance evidence

- Provide current desktop and phone captures in the implementation PR. Compare the month rail and spacing with D and full reading flow with A. Explain departures from the original prototype.
- Check 1280, 390 and 320px, both sides of the 920px transition, long titles, full images and text-only entries. Check Light and Dark against opposite device settings, then switch device appearance in System without reloading. Verify shared links, reloads, copy feedback and errors in both palettes.
- Test multiple months, a year boundary, equal dates, a single entry, no entries, optional action present and absent, missing media and unavailable IDs.
- Verify all bodies are immediately readable, title links and reload retain focus, actions go to the right destination, and access is denied after membership or session loss. Use isolated PostgreSQL and Chromium.
- Preserve feed ordering, image and access regressions. Regenerate and review the QA manual with the revised instructions and captures. Run catalogue validation, typecheck, build and the appropriate tests.
