# What’s New feed v1

`GET /whats-new.json` returns the [What’s New](../rules/whats-new.md) announcements in the current deployment. All departments read the same list. The server checks the Lantern session, admission, suspension and active department membership on **every** page, feed and screenshot request. Copying a URL grants no access. There is no rollout flag or machine credential.

## Browser page

Open `/whats-new` directly. An authorized request returns the standalone HTML client with `Cache-Control: private, no-store`. The timeline groups features and improvements by publication month in feed order. Every listed entry includes its full body and images immediately on a white reading surface. The v1 feed still includes any published `fix` entries. A signed-in member can open them by direct link.

Visiting `/whats-new#<id>` focuses that article in the timeline. An optional labelled action follows its body when the author supplies a useful destination. Unknown and withdrawn IDs show the same unavailable message.

Hosted signed-out requests enter JFP One sign-in before receiving the application. The server binds a fixed page return to the single-use login attempt. The fragment and query are discarded during sign-in. Once signed in, follow the original link again to jump to the entry. Ordinary sign-in returns to `/`. A suspended or unenrolled account gets HTTP 403.

## Response

A successful request returns HTTP 200 and `application/json`. The empty result is `{"version":1,"product":"Lantern","entries":[]}`. The [shared types](../../shared/whats-new.ts) describe the same contract.

```json
{
  "version": 1,
  "product": "Lantern",
  "entries": [
    {
      "id": "collapsible-sidebar",
      "type": "improvement",
      "title": "More room to write",
      "summary": "Collapse the sidebar while you work on a position focus.",
      "date": "2026-12-15",
      "url": "https://lantern.example.test/whats-new#collapsible-sidebar",
      "body": [
        { "type": "markdown", "markdown": "Select **Collapse sidebar** above your profile." },
        { "type": "image", "index": 0 },
        { "type": "markdown", "markdown": "Select the expand control to bring the labels back." }
      ],
      "images": [
        {
          "url": "https://lantern.example.test/whats-new/images/collapsible-sidebar/collapsed.webp",
          "alt": "The collapsed sidebar beside a position focus"
        }
      ],
      "action": {
        "label": "Open position focuses",
        "url": "https://lantern.example.test/?page=focuses"
      }
    }
  ]
}
```

- The pair `product` and `id` identifies an announcement. Keep the immutable lowercase slug across corrections and restorations. The absolute permalink uses `/whats-new#<id>`.
- `type` is `feature`, `improvement` or `fix`. The title and summary are plain text. Display the author’s `YYYY-MM-DD` calendar date without timezone conversion. Entries sort by descending date, then ascending ID in ASCII order. Future dates appear immediately.
- Read `body` in order. A `markdown` block contains restricted Markdown with paragraphs, headings, lists, line breaks, emphasis, strong emphasis and inline links. An `image` block contains a zero-based integer `index` into that entry’s `images` array. Each image has an absolute URL and descriptive `alt` text. Text-only entries have `images: []`.
- Resolve root-relative links against the permalink origin. Preserve absolute HTTPS file links to `github.com/JesusFilm/lantern/blob/<ref>/<file-path>`, including any fragment. [ADR 0037](../adrs/0037-whats-new-file-links.md) limits this exception to inline links without query strings. Actions remain internal.
- Only `action` may be absent. Its label is plain text. The server builds the absolute permalink, screenshot and action URLs from the configured application origin. The action destination applies its own permissions.

## Screenshots and errors

`GET /whats-new/images/<id>/<filename>` returns HTTP 200 with `image/webp` only for a screenshot listed under that exact entry. Both endpoints send `Cache-Control: private, no-store`, including on errors. Errors return a JSON object with an `error` string.

| Status | Meaning |
| --- | --- |
| 401 | Missing, expired or unadmitted session, or an Authorization header even alongside a valid session |
| 403 | Suspended account or no active department membership |
| 404 | After authorization, an unknown entry, malformed image path, unlisted filename or missing screenshot |
| 503 | Temporary service failure, including an unreadable catalogue |
