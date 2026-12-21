# What’s New feed v1

`GET /whats-new.json` returns the [What’s New](../rules/whats-new.md) announcements in the current deployment. All departments read the same list. The server checks the Lantern session, admission, suspension and active department membership on **every** page, feed, screenshot and recording request. Copying a URL grants no access. There is no rollout flag or machine credential.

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
- Read `body` in order. A `markdown` block contains restricted Markdown with paragraphs, headings, lists, line breaks, emphasis, strong emphasis and root-relative Lantern links. Resolve those links against the permalink origin. An `image` block contains a zero-based integer `index` into that entry’s `images` array. Each image has an absolute URL and descriptive `alt` text. Text-only entries have `images: []`.
- An image may also have an absolute `recordingUrl`. Its `url` stays a WebP poster for clients that display only stills. Use `alt` as a visible description, load the recording on request and keep the poster available if playback fails.
- The entry’s `action` may be absent. Its label is plain text. The server builds the absolute permalink, screenshot and action URLs from the configured application origin. The action destination applies its own permissions.

## Screenshots, recordings and errors

`GET /whats-new/images/<id>/<filename>` serves only listed assets for that entry. WebP images return `image/webp`. Recordings return `video/webm` with byte range support. A full response is HTTP 200. A single satisfiable byte range returns 206 and `Content-Range`. An unsatisfiable range returns 416 with an empty body. Both endpoints send `Cache-Control: private, no-store`, including on errors. Access and lookup errors return a JSON object with an `error` string.

| Status | Meaning |
| --- | --- |
| 401 | Missing, expired or unadmitted session, or an Authorization header even alongside a valid session |
| 403 | Suspended account or no active department membership |
| 404 | After authorization, an unknown entry, malformed image path, unlisted filename or missing asset |
| 503 | Temporary service failure, including an unreadable catalogue |
