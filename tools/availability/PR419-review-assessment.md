# PR 419 isolated fixes and verification

Base: f04e56fb8686e6efe1e9bfa078a3cfda2d24b011.
Review: https://github.com/JesusFilm/lantern/pull/419#pullrequestreview-6367860237
Worktree branch: codex/payroll-calendar-window-fix.

## Prepared fixes

Caller integration is included as calendar_caller.py, the sanitized
calendar-caller-automation.md relay template and README installation/migration
steps. The caller owns the held helper session in the same Python process as
its stdio bridge. The model relays serial requests/results; pagination, source
checks, authorization, cancellation and read-back are executable behavior.
No machine-local account identifiers, credential paths or event data were copied
into these new sources. Bind placeholders privately during later rollout.

### Duplicate-event fix preserved

An identity missing from the bounded collection requires a complete lookup across
all dates. Exact markers reuse the original event ID; only a complete lookup with
no active match permits creation. Missing/incomplete/paginated lookups fail closed.
Duplicate, newer and recurring matches still stop planning. Cancellation remains
limited to managed events fully inside complete payroll coverage. Identity lookups
do not give unrelated or uncovered history cancellation eligibility.

### Rollback compatibility

The initial assessment executed the merge-base normalizer
(6ba3d01b564ae3c327a1af06102f412b70c37c3e) and confirmed that a marked two-hour
projection becomes full-day out-of-office evidence. Preserving markers alone
does not protect that reader.

The corrected runbook requires retaining the marker-aware normalizer at its
immutable path when restoring payroll worker/task paths. Collection must retain
descriptions and invoke that reader; restoring the task wholesale is unsafe.
The new check-reader --reader <exact-path> preflight uses synthetic stdin and
requires projection exclusion plus independent manual-absence preservation.
Failed compatibility keeps Calendar imports paused. The regression uses an
external executable fixture reproducing the historical behavior, the real current
normalizer and a reader dropping all evidence. It needs no Git history in CI.

This is a compatibility guard and procedure, not a patch to historical releases.
Already-imported Calendar evidence needs a complete source-scoped reconciliation
through the retained reader over affected dates and read-back in Lantern.
Restoring the reader alone does not remove it. No recovery was run.

### Observation authority through planning and application

A held JSON-lines session acquires the existing run-payroll.lock before preparing.
The scheduled worker already acquires this lock before collecting or publishing,
so a cooperating worker cannot advance the export during the session.
After opening the session, the caller checks the fresh observation in Lantern.
Planning, each authorization and verification must carry that checkedObservedAt
and the unique sessionId.

Every request revalidates freshness and compares the current snapshot and resolved
payroll-name mappings with the captured authority. Same-timestamp content changes
also stop the session. Authorization accepts only the exact next planned action,
checks reread event preconditions for update/delete, and is single-use.
Stale sessions, changed authority, changed Calendar fields and standalone legacy
plan/verify commands fail closed.

Complete fresh read-back must produce no remaining operations before the private
receipt is written and the lock released. Abort, EOF, termination and five-minute
idle expiry release the OS lock without manufacturing success. No daemon, lease
registry, dependency, credential, worker edit or new schedule was introduced.

### Timed or unevaluable managed events

Active managed events require canonical all-day dates, a positive exclusive
interval and no timed bounds. Connector raw start/end strings equal to the explicit
all-day dates are accepted; mismatched/timed strings are rejected. This compatibility
case failed in the initial actual-shape caller regression before the bounds fix.
Timed, missing, noncanonical or reversed bounds
stop planning/verification for review. Dates are never invented and cancellation
coverage is unchanged. Withdrawn timed events no longer generate success receipts.

## Red and green evidence

Each converted finding was run failing before its corresponding implementation:

- Timed event: verify exited 0 where rejection was required.
- Rollback: the required preflight was unavailable; the diagnostic retained proof
  that the earlier reader imported the projection as full-day evidence.
- Authority: the original helper could not supply the required held session.
  The regression rejects a mismatched checked observation and a returned deletion
  after export replacement despite unchanged Calendar preconditions. Earlier
  diagnostics established both unsafe orderings.

Final validation:

- Python discovery with pattern test*calendar*.py: **30 passed** (10 planner/CLI/
  synthetic-worker tests, 8 architecture regressions and 12 executable-caller tests).
- Existing Node 26 focused suite across availability collector, iPayroll,
  scheduled payroll and team-calendar files: **10 passed, 0 failed, 0 skipped**.
  The calendar wrapper includes all 30 Python regressions.
- git diff --check passed; new review/test files also whitespace-checked.
- Separate synthetic preflight against the actual merge-base reader extracted
  from the existing local Git object: rejected as incompatible; the retained
  current reader was accepted. No installation or history download was needed.

Coverage includes observation mismatch, subsequent replacement, same-timestamp
content changes, resolved-name changes, session replay, single-use authorization,
changed Calendar preconditions, required read-back, lock contention and release
after verification/abort/EOF/expiry, unsafe legacy commands, rollback filtering,
manual-event preservation, malformed bounds, duplicate identities and bounded
cancellation. Idle expiry is tested using its termination signal without sleeping.
Calendar mutation is simulated solely in synthetic connector collection data.

Caller tests run the actual executable with synthetic connector replies, including
moved older identities on later all-date pages, unrelated search matches, bounded
pagination, cancellation coverage, failed/unknown-completeness/missing pages,
repeated tokens, stale source reads, export replacement immediately before write,
changed versions, uncertain writes stopping cancellations, convergence on retry,
failed read-back, malformed relay envelopes, a lost create response converging
without a duplicate, and lock release on every error.
The real-PTY test sends replies exceeding 4 KB and asserts no echo/truncation.
EOF, SIGTERM, SIGKILL and deadline-signal termination release the same-process lock.
The first caller test failed before the executable existed; its raw all-day shape
then exposed the bounds compatibility issue. An explicit complete:null page also
failed before tightening unknown-completeness rejection.

A separate host journey used exec_command(tty=true) and write_stdin across four
separate synthetic request/reply tool calls, ending with passed/writes=0 and exit
zero. Its test wrapper supplied a temporary HOME and synthetic observation; no
real connector, source read or calendar was used. The wrapper removes its fixtures.

## Rollout requirements and residual limits

The installed automation must adopt the versioned serial relay with the compatible
caller/helper release. Old standalone commands fail closed. No installed task or
helper was updated. README provides clean-install, migration and rollback steps;
ADR and API inventory describe the caller/interface. Source code and template
are staged in this worktree's review diff, not committed or published on PR 419.

The observation adapter remains the automation's existing authorized Lantern read;
the executable caller enforces its result rather than contacting Lantern itself.
The advisory lock coordinates cooperating local workers, not external publishers
or operators bypassing it. Non-cooperating changes are detected on the next
request, but cannot be made atomic with a remote Calendar call. The caller must
stop when the session exits and use authorizations immediately within that live
session. Calendar version checks cannot eliminate a simultaneous edit after
reread; partial failures still need fresh collection and convergence on retry.

Rollback preflight must target the actual selected reader, and collection must
retain descriptions. A probe cannot enforce future operator path selection or
repair previously imported evidence. No real recovery or connected-calendar
journey was executed. The full PostgreSQL/browser/build suite was not run because
application source and storage contracts did not change.

Current tool declarations support optional search bounds, pagination and the
needed fetch/mutation operations. Host PTY persistence and synthetic executable
behavior are tested. Actual scheduled-model prompt adherence, live response
serialization, correct private bindings and account permissions remain untested;
a complete real scheduled-connector flow cannot be faithfully certified by these
synthetic checks. A host lacking persistent sessions or complete result bodies
must leave publishing disabled. The relay must check liveness before each write
and stop after uncertainty; that check cannot be atomic with a remote mutation.

All checks used synthetic data, temporary HOME directories and existing local
software/dependencies. No downloads/installations, live worker/schedule edits,
real sync/calendar mutations, push, merge, deployment or thread resolution
occurred. The only worker execution was the existing regression against synthetic
loopback HTTP, a temporary HOME and synthetic collector/publisher scripts.
