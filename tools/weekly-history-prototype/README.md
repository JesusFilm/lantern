# Weekly history discovery trial

Open Rowan Vale’s **Caption review · discovery trial** and choose **Add objective → Suggest objectives**. Pick the objective you would actually pursue. To inspect the reasoning first, expand **Why this idea?**. Picking fills the ordinary Objective field. Review the suggested wording, type and initiative, then choose **Save objective**. Each is editable. If no initiative fits clearly, select one or **Other** before saving. **Change idea** reopens the picker, and **Undo replacement** restores text you had already written.

The same picker is available in **Write myself** and **Guide with AI**. In guided authoring, picking skips the blank Your work step and opens Objective. The coach can then help check wording and develop SMART goals. Browsing earlier weekly plans is available in **My week**.

Each request reads the signed-in member’s latest weekly plans for the current and three preceding calendar weeks in their active department. It uses goal titles, up to 600 characters of details, completion marks and the most recent posted goal status, including Only me goals. The model also gets the member’s objectives in focuses whose end date has not passed. It is asked to exclude equivalent outcomes. A server-side wording comparison filters close matches against both saved objectives and the other suggestions. Matching different wording to the same intended outcome still depends on model judgment.

The server verifies activity and checks for changes before returning the ideas. Only cited goal titles and dates are displayed beside the short explanation. Selecting an idea carries only its objective sentence into the editor. The career lead sees the saved wording.

On the guided SMART goals step, choose a suggestion or write your own goal. A suggested action opens with its target date. **Draft goal** places the wording in the objective. **Refine this goal with AI** opens a separate proposal beside the goal and its feedback. **Use this wording** applies it. **Keep original** and **Review draft** leave the current wording in place. The final step shows the objective, its initiative alignment and its SMART goals together before **Save draft**.

## Run locally

Use the repository’s Node version and local Compose PostgreSQL. On a fresh checkout install the locked dependencies, then run:

```sh
npm run history:setup
npm run history:seed
npm run build
npm run history:start
```

Setup creates the dedicated local database `lantern_weekly_history_320`, scoped roles and a private `.env.history` runtime file. Run setup once. Seed prints the focus link. Original weekly plans are created only for empty weeks. Supplemental engineering goals use stable IDs and respect edits and removals. The demo focus anchors the three weeks. The local coach uses the same private settings as the coach evaluation tool. The standalone app listens on loopback port 45320. The registered viewer uses its configured service port. Set `APP_ORIGIN` to the browser-facing origin when using a private reverse proxy.

To restart an installed preview service, use `systemctl --user restart lantern-weekly-history-320.service`. To reseed, run `npm run history:seed` from its checkout. The normal start and restart commands retain Rowan’s work.

## Replay the accessibility report

With local PostgreSQL running and the coach evaluation key configured, run the same gate as CI.

```sh
node --env-file=.env.example --import tsx tools/weekly-history-prototype/trial-objective-ideas.ts
```

Each of five cases needs at least three passes in five live requests. The two mixed cases check accessibility evidence across weeks and plan-only rationale with and without Contribution selected. The controls cover an existing objective, a finished one-off and a recurring thread that has ended. The [coach benchmark guide](../../docs/development/coach-benchmark.md#weekly-history-objective-ideas) describes the contracts, setup and PR evidence.

## Team planning pilot

Ellis Lane's trial has eight weekly goals for 23 November 2026 and four for 30 November, with daily reports about assistant tools, a planning kickoff, maintenance and feedback. These fictional records live in a separate local database. Use **Add objective → Write myself** or **Guide with AI**, then **Suggest objectives** to try either flow.

Run `npm run history:setup -- --planning` once, then run `node --env-file=.env.history-planning --import tsx tools/weekly-history-prototype/seed.ts`. The seed prints the focus link and preserves existing weeks on reruns. Use the same runtime file with `tools/weekly-history-prototype/start.ts --production` to start the trial. Suggestions follow the app's normal four-week lookback.

## Optional personal export after UX review

Open [the export query](export-my-weekly-goals.sql) in your PostgreSQL console using your authorized read-only connection. Replace `you@example.com` with your Lantern sign-in email and run the query. Copy the single `weekly_goals` cell to a private file named `weekly-goals.json`.

The result includes the latest plan for each week in your active department, with goal titles, descriptions, visibility, completion flags and dated posted statuses. A missing or ambiguous identity returns an empty list.

The active trial uses fictional records. The export was checked against Rowan’s local data.
