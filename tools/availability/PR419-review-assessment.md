# PR 419 Node availability tooling review evidence

The availability runtime and tests are strict TypeScript ES modules, run directly by
Node’s native type stripping. The collector,
normalizer, publisher, scheduled worker, planner and connector caller have one
implementation each; no secondary-language scripts or compatibility wrappers
remain in this directory. Commands and activation instructions are in [README](README.md).
Runtime choice and host prerequisites are recorded in [ADR 0034](../../docs/adrs/0034-node-availability-workers.md).

## Preserved safety boundaries

- A desired identity missing from the bounded collection requires a complete,
  paginated all-date exact-marker lookup before creation. Older moved identities
  update their original connector-generated ID. Lookups do not extend cancellation
  authority beyond complete payroll coverage.
- Calendar normalization excludes payroll projections while preserving independent
  manual absence evidence. The synthetic `check-reader` probe enforces both.
- A held session owns the worker lock across connector calls. Planning, every
  authorization and verification bind the checked Lantern observation to the same
  session, unchanged export and resolved names. Standalone commands cannot authorize.
- Each update/deletion rereads eligibility, recurrence, lock flags and known all-day
  bounds immediately before authorization, including when ETag is absent. Explicit
  unknown ends and timed/missing/reversed/noncanonical bounds stop planning and
  verification. Creates/updates precede cancellations; every write is single-use.
- Complete fresh read-back and another real source-observation check are required
  before a sanitized private success receipt. Failures, malformed/incomplete pages,
  repeated pagination, stale authority and uncertain writes stop the run. EOF,
  interruption and deadlines release the OS lock without reporting success.
- Search previews are not authoritative event details. Every bounded/all-date hit
  is fetched by ID before marker matching; failed/mismatched/incomplete detail
  reads stop collection. Planning refreshes an unknown free/busy setting explicitly;
  write acknowledgments must confirm `transparent`. Read-back checks all exposed
  fields and reports omitted transparency in `unverifiedFields`, including in the
  private receipt. It never substitutes an expected value for a missing read field.

## Synthetic verification

The migrated normalizer and collector regressions ran failing before their Node
executables were implemented. The planner/session suite also initially failed
without its module. During migration the PTY test exposed a split-response framing
bug, and an additional failing source-quantity test exposed JavaScript's conversion
of null/empty values to zero; both now pass after explicit fixes.

- TypeScript tool suites: 44 passed, no failures/skips. Direct invocation is
  `node --test tools/availability/*.test.ts`.
- Four focused server files (collector, iPayroll, scheduled payroll and
  team-calendar wrapper): 10 passed, no failures/skips; the wrapper runs the
  Node tool suites rather than a second-language test runner. These ran using
  the existing shared dependency tree, temporarily linked into the isolated
  worktree and removed afterward; no packages were installed for this fix.
- Tests use synthetic payroll/connector fixtures, temporary private directories,
  loopback HTTP servers and an actual Linux PTY. They cover moved identities,
  all-date/bounded pagination, cancellation coverage, uncertain creates/updates,
  retries, authority replacement/replay, missing ETag, recurrence/lock changes,
  unknown ends, required read-back, large replies, malformed envelopes, timeouts,
  lock contention/release, private receipts and failure preservation of exports.
- The publisher CLI is exercised through real loopback HTTP with a separate private
  configuration pipe: success, idempotent response, incomplete input, redirects,
  authentication/reconciliation/server failures and credential-safe output.
- Synthetic keyring tests use a synthetic executable. A missing adapter returns sanitized
  failure output; its initially unhandled child-process rejection is fixed.
- A separate host `exec_command(tty:true)` / `write_stdin` journey retained the
  actual caller across four synthetic request/reply tool calls, ending with
  `passed`, zero writes and exit zero. Its temporary HOME was removed. No actual
  observation read or connector operation ran in that synthetic journey.
- `npm run availability:typecheck` passes strict checking for every source and
  test, using the existing shared dependency tree. This script is wired into
  the repository typecheck. An isolated release copied outside the repository also runs without a loader
  or build. Runtime contracts are typed without disabling checks
  or adding explicit `any` types.

Release validation used the existing complete dependency tree and installed
Node 26.13.1: full repository typecheck, all 44 tool regressions and all 10 real
PostgreSQL/HTTP availability integration tests passed. The latter includes the
TypeScript publisher through the actual HTTP endpoint with isolated schemas,
credential isolation, stale/partial failure preservation and scoped persistence.
The focused server suite also passed all 10 tests. No software was installed for
these checks; a temporary dependency link is removed after validation.

## Activation and remaining limits

The owner subsequently authorized activation and completion of the real flow.
An immutable TypeScript release with content SHA-256
`55bfc07c4f2de9fdfb78507c76443096c7fe788b6be0b68d75901052207a888f`
is installed. The existing payroll service now runs that release with Node; its
07:00 Pacific/Auckland timer is unchanged. Its actual service invocation exited
zero after collecting/publishing 27 records, including 13 schedules, and verifying
68 dates through the Team API. Coverage is 10 December 2026–15 February 2027.
The full publication initially used Node 24.22.1; service and automation runtime
pins were then aligned to Node 26.13.1 after synthetic and HTTP checks passed.
A real service retry on Node 26 exited zero through the same-day current check.

The installed calendar caller then completed a real serial connector round trip:
14 existing leave events updated, zero creates and zero deletions, followed by
complete detail read-back and a fresh matching payroll source check. It returned
`status: passed`, `writes: 14`, `unverifiedFields: ["transparency"]` and exited
zero. The run performed 162 relay requests, including two searches and 130 event
fetches. Private receipts retain sanitized counts, status and the shared source
observation; no real event payloads were added to the repository.

The existing hourly automation is active on the same installed TypeScript release.
Its source-import and calendar phases fetch full details rather than relying on
search previews. Its cadence, model and failure-only notifications were preserved.
The connected-run and payroll locks were both confirmed released. Historical
release files were retained for recovery; active service/task commands contain
no Python invocation. Repository delivery and its exact CI revision are recorded
on PR #419 separately from these host activation receipts.

The release must include every runtime .ts sibling and its `type: module`
package manifest. The worker's private Team API
token file is supplied through `LANTERN_TEAM_API_TOKEN_FILE`, never a source-coded
host path or token argument. Linux `flock` is required. Payroll/keyring operations
also require `secret-tool` and an unlocked Secret Service keyring. The approved
`libsecret-tools` package is now installed; actual keyring reads, both source
sign-ins, fresh publication and dated read-back passed on the installed worker.

Calendar remote operations remain in the Codex connector relay, without a new
Google client or credential. The installed caller and exact serial relay have
passed live; the next unattended scheduled-model run has not yet been observed.
Multi-page/moved older identities are covered synthetically; this live run needed
only one page per bounded search. All-date connector search semantics must remain
complete on deployment; a host lacking that guarantee must leave publishing disabled.
Remote writes cannot be atomic with local liveness or event rereads. Stop after
uncertainty and reconcile with a fresh complete run; never replay saved requests.
Free/busy cannot be independently verified when omitted by the connector; write
responses must acknowledge it and completion explicitly reports the limitation.
Every search hit requires a detail read, and unknown free/busy causes quiet
updates on subsequent runs. Validate the live task's execution budget accordingly.

## Final TypeScript review follow-up

The subsequent review's fourteen inline findings and two import architecture
findings were reproduced or confirmed from their call paths and corrected:

- Calendar normalization now requires authoritative descriptions on confirmed
  events, shares the publisher's exact marker rule and preserves heading-only
  manual lookalikes. Subsecond midnight overlap remains inside coverage; inherited
  object names cannot select a source reader.
- Sessions require one successful plan before verification and cannot replan to
  restore consumed authorization. Cancellation propagates through framing,
  authority reload, receipt save and caller completion. Framing failures prevent
  even emitting the next relay request.
- Lock survival is checked after the callback and at holder close. Cleanup has a
  one-second EOF grace period, then kills and confirms holder exit, reporting
  failure. Failure cleanup runs before intentional release; receipt cleanup only
  removes a receipt carrying that session's ID. Interrupted private writes clean
  their temporary files and cannot retain an interrupted success receipt.
- Worker read-back queries overlapping leave inside snapshot coverage while
  matching its original evidence dates. Already-current and final status saves
  honor cancellation; the keyring-backed publisher checks cancellation before its HTTP write and propagates it to the request. A verified export interrupted during its atomic rename
  can be withheld; a later run recollects if no matching export remains.
- Origin validation canonicalizes compatible host/default-port spellings while
  retaining path/credential/query/fragment restrictions. Child collectors wait
  for stream close; the nested runner overrides inherited sharding. The source
  write-allowlist test separately checks the initial server receives no POST.

New behavior regressions were observed failing before their implementation.
On Node 26.13.1 the final direct tool suite passed 56 tests; the caller flow
includes actual Linux lock-holder loss during receipt save and a stopped holder
at release, with no success receipt and confirmed lock availability afterward.
The focused server plus isolated PostgreSQL/HTTP availability suites passed 29
outer tests after the final cleanup refinement; the complete CI run at the
pushed head remains the final repository gate. Typecheck, production build, manual
freshness and diff whitespace checks also passed locally. No dependencies were
installed. Existing supplied-manual-capture and bundle-size warnings remain.

The import boundary rejects description-free snapshots instead of converting
payroll projections to full-day evidence. Any preexisting Calendar-source
projection evidence requires a complete authoritative reimport over its covered
dates; source history outside that coverage is not cleared. Hosted Calendar
free/busy omission, non-atomic remote operations and the unobserved next
unattended model run retain the limits described above.
