# What’s New layout prototype

Which layout helps a returning member find a change and try it? This branch is for design review only. Keep the prototype out of main.

With [local test prerequisites](../../docs/development/testing.md#run-locally) and the disposable database running, run `npm run whats-new:prototype`. Open the printed address. Use the bottom arrows or the left and right keys to switch layouts. Stop with Ctrl+C to release the fixture.

The preview uses the regular page and authenticated feed in a temporary local workspace. Five fictional examples use existing QA screenshots. Only this preview mixes them into the feed. Links to examples work within the running preview. The normal dev server and production build have no switcher.

| Layout | Try it | Design reference |
| --- | --- | --- |
| A · Timeline | Read two updates in sequence. Follow a title link and reload. | [Linear](https://linear.app/changelog) keeps long explanations and illustrations together in date order. |
| B · Spotlight | Open the latest story, then find a smaller fix under More updates. | [Notion](https://www.notion.com/releases) gives an illustrated release a prominent introduction. |
| C · Reader | Jump between older entries with the index or phone selector. | [Vercel](https://vercel.com/changelog) groups compact links by date. Here the selected story stays alongside the list. |

Try finding the previous week's updates in each layout. Which gives you enough information to choose an entry before opening it? Which makes the next step easiest to spot?
