# Lantern agent guide

For changes intended for `main`, work on a feature branch. Open a draft pull request targeting `main` with your verification results, then hand it to a maintainer for review and merge.

Keep exploratory prototypes and previews local on the VM by default. Push a prototype branch only when the user explicitly asks for a push or a pull request. Open a pull request for a prototype only when the user explicitly asks for one.

Use TDD for application changes: choose public behavior, write and run a failing test, implement the smallest complete change, then verify it passes before the next slice. Test browser workflows and HTTP interfaces against isolated real PostgreSQL schemas. Cover persistence, validation, access isolation and failure paths. Preserve existing regressions; update assertions only when an approved behavior changes.

Keep responsibilities separate: React presents data and captures intent; HTTP modules resolve identity and validate requests; domain/storage modules enforce ownership and persistence. Use explicit typed contracts, parameterized SQL, dependency injection at external interfaces, and cohesive modules with small public surfaces. Prefer composition and straightforward code over speculative abstractions. Follow SOLID principles where they reduce coupling and clarify ownership.

Server-resolved identity and active department membership are authoritative. Never accept ownership or role grants from client input. Preserve history and department scope when membership ends, except for explicitly requested data removal. Keep local access explicitly configured and unavailable by default; production requires authenticated sessions.

Before posting GitHub issue or PR comments, review the entire comment, including links, logs, screenshots and linked artifacts. Remove secrets, credentials and tokens; private network addresses or hostnames (including Tailscale); and machine-only links such as localhost URLs and local file paths. Share useful verification instead: the checks or journeys run, environment, outcome and limitations, with sanitized output or an accessible GitHub Actions run link where appropriate. Never imply an unrun or failed check passed. If sensitive information was posted, also remove the affected revisions from the comment's GitHub edit history; editing the comment alone leaves them visible.

Link tracked issues in PR descriptions with `Refs #123`, not GitHub's automatic closing keywords. Include a `## QA checks` section with concrete checks and flag names when known. QA owns issue verification; engineers handle closure under the [QA handoff](docs/development/qa-issue-workflow.md#engineering-closure). Release and production promotion do not wait for QA's issue verification. The manual checks required by [Releasing](docs/operations/releasing.md), including real staging sign-in for auth, OAuth and admission-policy changes, still apply.

## What’s New

Consider announcing a new capability or a change that makes a familiar task noticeably easier or more useful. Skip fixes, maintenance, refactors and minor wording changes. An announcement may be a separate PR.

When authoring an entry, you own the writing. Follow the [What’s New guide](docs/development/whats-new.md). Check the PR, linked issues, relevant rules and actual behaviour. Use `npm run whats-new:generate -- --pr NUMBER` for supporting context and a fictional screenshot when available. Write original member-facing copy in `whats-new/<id>/index.md`. Write as a colleague sharing what’s changed and why it helps. Use a warm, clear, quietly enthusiastic voice. Let the explanation flow without forcing a hook or a story. Keep simple tips in the feed and link to a separate guide for detailed instructions. Verify every claim and destination. Keep QA instructions and the generated brief out of the post.

Illustrate visual changes with the reviewed WebP or use `npm run whats-new:capture -- <id>` with fictional data for custom shots. Check public safety and legibility, write descriptive alt text and commit reviewed images beside the entry. Preserve historical images. Run `npm run whats-new:check` and report results. Keep the QA manual current separately.

## Read for the task

Load the relevant guide when its task applies; follow its source links only for implementation details.

| Task | Start here |
| --- | --- |
| Run/write tests, explain coverage, or assess what a green check proves | [Testing](docs/development/testing.md): local commands, staging journeys, production checks and limits |
| Change what the AI coach says or how guided authoring proceeds: prompts, Guide principles, response contract, coach turn, model or flow | [Coach benchmark](docs/development/coach-benchmark.md): add a scenario for reported problems, run before and after, meet the gate, report it and update the baseline |
| Link issues in a PR, hand work to QA, or handle QA results and issue closure | [QA issue workflow](docs/development/qa-issue-workflow.md): labels, release evidence, checks, retesting and engineering closure |
| Triage issues or choose the next issue to work on | [Prioritizing work](docs/development/prioritizing-work.md): priority levels, adjustments, triage goal and triage routine |
| Merge, release, change schema or delivery switches, or recover a failed release | [Releasing](docs/operations/releasing.md): automatic/manual paths, evidence and recovery |
| Review a change or modify workflows, release tooling or agent instructions | [Change review](docs/operations/review-gate.md): independent inspection, protected changes and owner authority |
| Find, document or change intended product behavior | [Business rules](docs/rules/README.md), [PRD](docs/PRD.md), [domain terms](GLOSSARY.md), [product priorities](docs/ROADMAP.md) |
| Add behavior users would notice, or release or remove a flagged feature | [Feature flags](docs/development/feature-flags.md): when to flag, guarding routes, testing both states, release and removal |
| Add or change a route, data operation, API credential or MCP tool | [API and MCP](docs/api/README.md): direction, credentials and the operation inventory row to update in the same change |
| Change product source or prepare a QA hand-off | [QA manual](docs/development/manual.md): check coverage and wording, update affected slides and screenshots, then regenerate |
| Choose/change an architectural approach or record a decision | [ADR instructions](docs/adrs/AGENTS.md) |

Agents may draft and maintain business rules; only the owner approves their meaning. Record mismatches and unresolved decisions rather than silently choosing.

Keep guides focused on current instructions. Replace obsolete guidance and remove completed plans; keep execution history in PRs/CI evidence and historical decisions in ADRs with links to their replacements.
