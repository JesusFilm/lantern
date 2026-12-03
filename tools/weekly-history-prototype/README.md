# Weekly history discovery trial

Open Rowan Vale’s **Caption review · discovery trial** and choose **Add objective → Suggest objectives**. Pick the objective you would actually pursue. To inspect the reasoning first, expand **Why this idea?**. Picking fills the ordinary Objective field. Review the suggested wording, type and initiative, then choose **Save objective**. Each is editable. If no initiative fits clearly, select one or **Other** before saving. **Change idea** reopens the picker, and **Undo replacement** restores text you had already written.

The same picker is available in **Write myself** and **Guide with AI**. In guided authoring, picking skips the blank Your work step and opens Objective. The coach can then help check wording and develop SMART goals. Browsing earlier weekly plans is available in **My week**.

Each request reads the signed-in member’s latest weekly plans for the current and three preceding calendar weeks in their active department. It uses goal titles, up to 600 characters of details, completion marks and the most recent posted goal status, including Only me goals. The model also gets the member’s objectives in focuses whose end date has not passed. It is asked to exclude equivalent outcomes. A server-side wording comparison filters close matches against both saved objectives and the other suggestions. Matching different wording to the same intended outcome still depends on model judgment.

The server verifies activity and checks for changes before returning the ideas. Only cited goal titles and dates are displayed beside the short explanation. Selecting an idea carries only its objective sentence into the editor. The career lead sees the saved wording.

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

## Optional personal export after UX review

The read-only psql script in this directory exports the current version of every weekly plan for one member in their active department. It includes titles, descriptions, visibility, completion flags and dated posted statuses. Earlier revisions, daily prose, unpublished drafts, names of other members and linked records are omitted. Use your authorized read-only connection on your own machine. Keep the resulting JSON private for review. A missing or ambiguous identity returns an empty list.

```sh
PGOPTIONS='-c search_path=lantern' psql -XqAt --set=ON_ERROR_STOP=1 \
  --set=member_email='your sign-in email' \
  --file=export-my-weekly-goals.sql > weekly-goals.json
```

The active trial uses fictional records. The export was checked against Rowan’s local data.
