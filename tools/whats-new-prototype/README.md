# What’s New layout prototype

Use D · Highlights as the implementation reference. A, B and C are earlier explorations. Keep this design reference branch out of main.

With [local test prerequisites](../../docs/development/testing.md#run-locally) and the disposable database running, run `npm run whats-new:prototype`. Open the printed address to start on D. Use the bottom arrows or the left and right keys to switch layouts. Stop with Ctrl+C to release the fixture.

The preview uses the regular page and authenticated feed in a temporary local workspace. Four fictional examples use existing QA screenshots. Only this preview mixes them into the feed. Links to examples work within the running preview. The normal dev server and production build have no switcher.

| Layout | Try it | Design reference |
| --- | --- | --- |
| A · Timeline | Read two updates in sequence. Follow a title link and reload. | [Linear](https://linear.app/changelog) keeps long explanations and illustrations together in date order. |
| B · Spotlight | Open the latest story, then find an improvement under More updates. | [Notion](https://www.notion.com/releases) gives an illustrated release a prominent introduction. |
| C · Reader | Jump between older entries with the index or phone selector. | [Vercel](https://vercel.com/changelog) groups compact links by date. Here the selected story stays alongside the list. |
| D · Highlights | Scan monthly highlights and select See how to open an entry in place. | A shorter timeline focused on new capabilities and meaningful improvements. |

## D · Highlights

Match the month markers, compact summaries, screenshot framing and spacing in these Chromium captures. Select **See how** on **Look back at last week** to reproduce the expanded state. **Show less** returns to the same preview. The layout switcher and example entries are for comparison only.

| State | Desktop · 1280 px | Phone · 390 px |
| --- | --- | --- |
| Timeline | [December highlights with screenshots beside the summaries](1280.png) | [Month and screenshots stacked with the text](390.png) |
| Open entry | [Previous updates with a link to My week](1280open.png) | [Full story with Show less above November](390open.png) |
