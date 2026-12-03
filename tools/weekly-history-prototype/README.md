# Weekly history discovery trial

Open Rowan Vale’s **Caption review · discovery trial** focus. Choose **Add objective → Write myself → Look back at my weekly goals**. Read the plans and dated status reports. Write down the direction you would choose before asking for suggestions.

Try **Guide with AI** on another objective. Under **Your work**, choose an objective type and open the same history. Tick relevant entries, write what you want to continue or change, then choose **Add to Your work**. Edit the resulting context before **Next**. To compare synthesis, choose **Suggest directions with AI** before advancing, inspect the dated sources and choose or dismiss a direction. Review the objective wording and select an initiative or **Other** before **Save objective**.

The list covers the member’s current calendar week plus three preceding weeks. It shows the latest plan per week, up to 600 characters of each goal’s details, and its most recent posted goal status. The same records go to the local trial’s configured model only when requested. An edit in **My week** changes the next read. The server asks you to reopen the look-back if records changed since opening it. The member’s chosen wording and selected working context remain editable. Career leads see the saved focus through the ordinary review flow.

## Run locally

Use the repository’s Node version and local Compose PostgreSQL. On a fresh checkout install the locked dependencies, then run:

```sh
npm run history:setup
npm run history:seed
npm run build
npm run history:start
```

Setup creates the dedicated local database `lantern_weekly_history_320`, scoped roles and a private `.env.history` runtime file. Run setup once. Seed prints the focus link and skips weeks that already have plans, including any goals edited during the trial. The demo focus anchors the three weeks. The local coach uses the same private settings as the coach evaluation tool. The app listens on loopback port 45320. Set `APP_ORIGIN` to the browser-facing origin when using a private reverse proxy.

To restart an installed preview service, use `systemctl --user restart lantern-weekly-history-320.service`. To reseed, run `npm run history:seed` from its checkout. The normal start and restart commands retain Rowan’s work.

## Evidence from the fictional trial

On 4 December 2026, live Qwen returned one direction about a speaker/pronunciation cue sheet and cited the weeks of 16, 23 and 30 November. All three records concern the caption handoff. Its wording proposed designing a sheet, although the middle week already planned a trial. Rowan could correct the emphasis to testing the packet. The model left the finished festival loan and paused dubbing dashboard out. After Rowan supplied the intended benefit, the ordinary coach asked what would change and drafted an objective about reviewers finding references without a walkthrough. Both manual wording and an edited guided objective were saved in a separate test focus.

The browser and HTTP fixtures also exercise empty history, a failed model request followed by retry, private source isolation, changed evidence, membership removal and the saved career-lead view. These checks establish trial mechanics. Whether the suggestions help a member choose a real objective is still open.
