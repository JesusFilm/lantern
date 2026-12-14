# Lantern product release notes

[Lantern release notes](../../.github/workflows/release-notes.yml) runs separately after a successful [Deploy production](../../.github/workflows/promote.yml) on main. A failure here leaves the deployed app and its promotion checks alone. The workflow starts in preview mode. [QA manual editions](../development/manual.md#releases) keep GitHub’s Latest link.

## Review the first archive

1. From **Actions → Lantern release notes → Run workflow**, select `main` and **backfill**. This reads the full history of successful production runs. Run it while the production evidence is retained (currently 90 days). An expired, missing or inconsistent artifact stops the backfill. Recover verified evidence before retrying. A merge date alone cannot establish production delivery.
2. Review the job summary, including skipped PRs. Download the artifact for the exact `feed.json`, release bodies in `plan.json` and `preview.md`. Check wording, omissions and any changes later reverted. The archive groups the history into a single release. The feed preserves individual dates.
3. To publish the approved result, select **publish** on `main` and enter the summary’s preview reference (`runID-attempt`). Publication uses that exact successful preview without calling Qwen again. A preview produced before the first archive using **preview** covers only the latest deployment interval and cannot initialize the feed.
4. Check [Releases](https://github.com/JesusFilm/lantern/releases), the [manual PDF](https://github.com/JesusFilm/lantern/releases/latest/download/lantern-manual.pdf) and the [JSON feed](https://raw.githubusercontent.com/JesusFilm/lantern/release-feed/feed.json). The feed link starts working after first publication. Use **preview** again to collect anything deployed during review.

## Ongoing operation

- The read-only job uses the existing `coach-eval` environment, `COACH_EVAL_QWEN_KEY`, optional `COACH_EVAL_GATEWAY_URL` and the Qwen gateway’s `coding` model. It sends bounded PR titles and descriptions, related issue titles, changed file names, PR numbers and deployment identifiers. It has no production environment access. Never put secrets or private member information in PR descriptions.
- Qwen drafts one sentence per product change, up to 100 characters. Related PRs from the same deployment may share a bullet. Maintenance and internal-only changes are skipped. Apply `skip-release` to a PR to exclude it before generating a fresh preview. Malformed or incomplete responses are retried and must pass validation.
- To correct one draft, add a single line such as `Release note: The form explains why a review request is unavailable.` to the PR description. Apply the `release-note-approved` PR label after review, then generate a new preview. The same length and text checks apply. Check the complete new preview because model output can vary between runs.
- **Feature flags do not control release notes.** Include implemented features and fixes with the PR’s first verified production deployment, even with the flag off or in preview. Describe what changed without promising access to everyone. For example, use “Added a date picker for SMART goals.” The rollout labels on PRs and issues have no effect. Changing a flag later does not produce a second note.
- **preview** covers all outstanding verified deployments since the last published feed. Review and publish each batch as above. To opt into automatic publication after the archive has been published and the wording has been evaluated, the owner can set repository variable `RELEASE_NOTES_AUTO_PUBLISH=true`. Only successful production workflow events publish automatically. Remove the variable to return to preview mode. Manual previews always require an explicit publish run.
- Preview artifacts are retained for 30 days. An interrupted publication can be retried with the same preview reference. Matching releases are reused. Conflicting tags, changed release bodies, stale feed revisions and rollbacks require inspection. If GitHub rejects a historical tag because workflow files changed, have a maintainer verify and create that exact tag at the approved deployed SHA before retrying. Keep the workflow token’s existing permissions.

## Evidence and feed contract

The reader checks the production workflow identity, run and artifact timing, selected SHA, target, deployment ID and readiness. It walks main’s first-parent history to include PRs shipped together. It ignores closed unmerged PRs, duplicate deployments and the workflow controller SHA. A failed production run can still have changed the serving app. Follow [release recovery](releasing.md#evidence-and-failure-handling) before reporting that change.

The publisher creates `prod-history-<sha>` once, then `prod-<sha>` releases with new bullets. Empty batches update the checkpoint without creating an empty release. The publisher writes only `feed.json` on the separate `release-feed` branch. Leave that branch under workflow control.

Consumers read [JSON Feed 1.1](https://www.jsonfeed.org/version/1.1/) and upsert by item `id` (the primary PR URL). Each item has `content_text`, `date_published`, and a Lantern extension with all contributing PR numbers, deployed SHA and evidence link. Release headings use the New Zealand calendar date. Feed dates use the first verified production evidence timestamp in UTC. The top-level extension tracks the last processed deployment.

## Local checks

Run `node --import tsx --test tools/release/notes.test.mjs` for offline regression coverage. For a read-only live preview use a full checkout of current main, authenticated GitHub CLI, Python 3 and the [local Qwen configuration](../development/coach-benchmark.md). Run `node --import tsx tools/release/notes/run.mjs preview` or use `backfill` for the initial archive. Results go to the ignored `output/release-notes/` directory. Publication runs only through Actions on main.
