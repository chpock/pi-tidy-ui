# Validate the test harness

[Testing](../testing.md) · [Local limits](containment.md) · [Physical CLI](cli.md) · [Fixed CI](ci.md)

## Clean-state harness acceptance

For changes to the harness itself, use a separate **real Git clone**, including the history/tags
needed for native version stamping. Start with no generated artifacts, installed dependency tree,
Pi settings or operator caches. Follow the
[ordinary preparation](prepare.md#ordinary-feature-work) and
[local limits](containment.md), run types plus representative product/harness and real
offline-provider CLI, then explicitly provision/build the optional native/shared lane and run it.

Repeat prepared execution with `--network-isolated` on Linux. First installation may acquire
declared public inputs; clean clone is not an air-gapped install.

The maintained tiny admitted-fixture controls exercise the **actual** `execute` API and runner CLI
at jobs=1/2, including production resource preloads. Parent-held peer gates prove
serialization/bounded overlap without speed thresholds; rejection, cancellation, abrupt startup
and SDK-bootstrap failure preserve peer evidence.

POSIX SIGINT/SIGTERM controls start two workers with real descendants and verify interruption
reports, reaping and root cleanup; they do not establish Windows signal acceptance. Native-build
fixture controls remain fixed jobs=1 and use inert Rust, not compiler acceptance.

This is a standalone acceptance procedure, **not** a discovered `tests/harness` case, automatic
feature prerequisite or extra CI job. Never recursively clone/download/build native dependencies
from a network-isolated ordinary test. A clone of HEAD cannot prove uncommitted candidate changes:
before commit authorization, overlay only the reviewed intended source files/deletions, record the
resulting exact source identity and label it prospective-clone evidence.

Do not copy generated state or create a commit just for that proof. Final committed-clone evidence
needs the separately authorized source commit.

## Sanitized process trees and network isolation

Execution starts a fresh sanitized process tree **before** importing host/production modules, with
owned HOME, agent/config/session/temp/cache roots outside the tested checkout and controlled tool
PATH. Node startup controls, credentials, proxy settings, user Git/npm configuration and
service-discovery state are not inherited.

This guarantee concerns the spawned test tree, not the caller's already-running shell/npm process.
The bootstrap validates actual Node identity, host manifests, CLI location and SDK/TUI class
identity. Ordinary entries executed by Node's test runner import `tests/fixtures/test-guard.mjs`
first so direct execution fails before any product or host module is evaluated.

The harness checks this import order across the catalogue; Pi-free native-build tests use their
separate bootstrap. Direct `node --test` or fixture invocation without the harness context is not
a supported shortcut.

This is reproducible-input isolation,
**not a security sandbox against malicious dependency code**. Environment allowlists, sentinels
and network namespaces do not deny all host filesystem access. npm installation lifecycle scripts
are disabled. Kernel memory/process containment is a separate safety boundary; neither it nor a
passing hermeticity check certifies arbitrary dependency code as safe.

On Linux, append `--network-isolated` to `scripts/test/run.mjs` (or through npm's `--`) to use
declared bubblewrap with a real network namespace, for example
`npm run test:harness -- --inputs /absolute/path/to/prepared/inputs.json --network-isolated`.
Local fixture endpoints remain real; public egress is denied for children too.

`test:harness` checks trusted connection-file ancestry, exactly one successful local HTTP request
and a public socket failure of `ENETUNREACH`. This is not a `fetch` mock. Elsewhere the built-in
flag fails explicitly: equivalent OS/container enforcement requires platform-specific
verification.

Prepared-local inputs and sanitized environments alone do not establish OS-enforced egress
isolation; current non-Linux CI has that verification gap.

## Caller and graph isolation

For changes to preparation, bootstrap, environment sanitization or child-launch boundaries,
compare the relevant checks using identical prepared inputs under clean and deliberately polluted
caller environments. Pollute fixture-owned HOME/Pi settings/extensions/auth, competing Pi/PATH
entries, Node startup/module lookup, terminal/locale, Git/npm configuration, proxies, service
discovery and caches as applicable.

Use observable startup/configuration sentinels; require unchanged selected coverage and semantic
results, no unintended execution/access effects inside the spawned test tree, and unchanged
fixture configuration. The caller's already-running process is outside that guarantee. Compare
outcomes and concrete counters, not timestamps, PIDs, temporary paths or timings.

Exercise A → B → A when host-graph isolation is affected. This is harness validation, not a
requirement to execute these controls for documentation-only changes.

## Reports, interruption and cleanup

Reports retain selected files and explicit filters, every observed test case, counts,
runtime/host/source identities and setup/harness/product failure classification.
On normal exit the runner removes disposable execution environments and retains the report directory.

After validating the selected inputs, the runner schedules one [observer planning step](cli.md#frames-and-input)
if the resolved selection contains CLI files. This includes mixed selections and each individual CLI partition.
Node-only selections, including `make test-shared`, need no such step.
Planning uses the selected Node executable and the run's isolation settings.
It contributes to whole-run resource measurements but not to test counts or file-worker statistics.

The planning process returns the SHA-256 digest of its output to the runner.
Before starting workers, the runner checks the file against that digest and the selected CLI.
Each worker checks the same information when it opens the plan.
If planning fails or is interrupted, the runner does not start test workers.
If the file disappears or changes later, terminal startup fails without another parse.
Both invalid plans and failed terminal plan reads are harness errors (`terminal-observer`),
distinct from bootstrap runtime mismatches and test assertions.
The runner removes the shared plan with its temporary directory, including after a handled interruption.
It never reuses the plan across invocations.

Each `scripts/test/run.mjs` invocation writes an atomically replaced `report.json`, a
`*.progress.jsonl` stream for run/step start and completion, and—when Node's test runner executes
cases—a `*.tests.jsonl` event stream. After an interruption, use the last valid checkpoint and
complete progress records, if present. The runner may not have written a final summary.

A POSIX regression holds a test with a real live timer, force-kills its separately owned whole
process group and verifies the persisted start event remains readable and is reconstructed as an
unfinished case. A never-settling Promise alone is not a valid hold: Node may cancel it when the
event loop has no live work.

The Node event reporter records test dequeue/completion with workspace-relative file, test name,
nesting/line where supplied by Node, status and Node's measured `duration_ms`. The final run
report includes every completed case, currently active cases, the 20 slowest tests and 20 slowest
suites; the console prints the top 10 slowest tests.

A trailing incomplete JSONL record is identifiable and does not invalidate preceding events.
`make test-feature` additionally keeps its own `report.json` and `progress.jsonl`, atomically recording
the currently running stage, its start/end time, status and selected child report/progress
filenames.

When a child runner throws after writing a classified report, the feature report preserves that
child failure status/reason; only an exception without a classified child report becomes
`harness-failed / runner-exception`. Native-build test runs use the same per-case reporter. For
stable Rust `libtest`, individual cases and the Cargo step duration are recorded, but libtest does
not expose reliable per-case elapsed times; the report states this limitation rather than
inventing timings.

Durations are measured on the current machine/run and locate bottlenecks; they are not portable
performance thresholds.

### Interruption and job control

On POSIX, the runner forwards `SIGINT` and `SIGTERM` to the test process group.
This cannot reach a descendant in a separate session. Windows uses explicitly declared `taskkill /T`.
A hard stop can prevent the runner's own cleanup. Follow the [timeout procedure](containment.md#when-the-time-limit-expires)
before reusing inputs. Failed preparation normally removes only its newly allocated runtime tree;
earlier successful inputs and explicit caches remain available.

Runner cancellation controls explicitly abort a started child test through its public `AbortSignal`;
they do not rely on Node cancelling a never-settling Promise when the event loop becomes idle,
which differs between supported Node versions.

Runtime ancestry is checked again before execution, so later parent Git/Cargo configuration cannot
become an undeclared test input. Physical selected-CLI/Python-startup controls belong to the
harness CLI group, not the portable node layer. The optional `PiTerminal({ jobControl: true })`
fixture uses the declared Bash and Python tools to launch Pi as a real foreground job after the
shell prompt.

Suspend checks must observe Bash's stopped-job state before `fg`, not rely on signaling an
orphaned PTY group. Cleanup resumes/terminates the separately owned job group as well as the
shell; complete validated group-ID records prevent empty/partial startup files from becoming
process-group-zero signals.

Reports explicitly distinguish inapplicable platform entries from performed checks; missing
required inputs never become green skips.

After input/host validation, the runner writes machine-readable
source/host/Node/selection/network/status reports under the preparation directory's `runs/`,
including failures during suite setup, and removes disposable runtime roots in `finally`.
Physical captures remain under the materialized project's `.test-artifacts/terminal-<pid>-<uuid>/`.
The UUID separates independent harness instances even if a worker PID is reused.
Use scenario labels and ordinals to identify repeated observations inside that directory.

### Terminal permissions

Only terminals with [controlled fixture pauses](cli.md#hold-and-release-a-fixture-operation) use a fourth child descriptor.
The PTY bridge passes it to the child and closes its own copy.
With job control, Bash would keep a copy open and hide a disconnect in Pi.
The bridge instead queues the descriptor on a private Unix socket before starting Bash.
The foreground job takes it once with `SCM_RIGHTS` before it starts Pi.
Check that closing the driver's end is visible while the PTY and interactive shell are still alive.

The Pi preload opens one two-way stream on descriptor 3, separate from keyboard input, terminal output and frame receipts.
The offline driver and the separately staged syntax driver share one reader, including after `/reload`.
It does not keep an idle Pi process alive.

`PiTerminal` holds permissions locally. Releasing an unused name sends no bytes.
Each wait requests permission with a fresh number and a name.
The reply carries the number, so a late grant cannot release another wait for the same name.
Cancellation or expiry withdraws only that wait.
The driver uses the real `awaitFixture` deadline and withdraws its own request on failure.
Losing the stream before an expected exit or deliberate cleanup fails the terminal as well as the waiting driver.
Verify this separately from normal exit with an unused permission and cleanup while a driver is waiting.
For job control, check the real transport deadline independently of the permission to continue.
After `fg`, verify the expected tool result before starting another turn.
Pi can report `agent_end` and retain a colored command prefix even if the provider failed before calling Bash.

### Event journals and terminal receipts

Live `events.jsonl` reads consume only newline-terminated records: an unfinished tail remains
pending, while malformed completed JSON still fails immediately. Every JSONL author uses the
shared publisher, which emits a nonprinting PTY notice only after appending a complete record.
Editor, foreign-editor, footer, queued-card and terminal-color diagnostic authors likewise notify
only after a complete JSON write, so their readers await actual file publication rather than 30ms
polling; each physical observation still retains its final frame fence.

Event and geometry waits check the journal or matching ioctl receipt at subscription and on each progress notice.
The notice alone does not prove completion.
These waits keep the 12-second failure deadline without polling every 30 ms.
The `CLI event journal:` harness tests exercise these reads with small inputs.

The end of synchronized output wakes screen observers, not journal readers.
Both kinds of observer receive bridge failures and exit notifications.

Pure journal, popup, comparator, paging and completion-gate controls live in
`tests/harness/terminal/terminal-helper.test.mjs`, not the physical CLI entry point.
Physical captures are local execution evidence only.
CI uploads no captures or reports, only the one-day grammar and native transfers described in
[Fixed CI obligations](ci.md#producers-artifacts-and-caches).
Safe summaries remain in job logs.

### Capture and review records

Captures include invocations, dumps, terminal output/screens, tool events, model contexts,
sessions and coverage/counter packets. Standalone experiments and review reports also belong under
ignored `.test-artifacts/`. Record the tested source baseline, exact command, executed versus
skipped coverage, findings and unresolved limits there. Do not append run histories or local
agent-session paths to project specifications.

## Local artifact retention

After a task is explicitly closed, its reproducible dependency trees, npm/Cargo caches and build
outputs under `.test-artifacts/` may be removed with operator authorization. Check live processes
and active prepared-input/tool paths first: another task can still borrow a completed task's
Node/Rust installation or cache.

Do not infer closure from age or a directory name. Preserve plans, reviews, test reports, source
identities, custom scripts/fixtures and non-reproducible evidence such as physical captures or
performance observations. Retained `inputs.json` files describe historical runs; after their
generated inputs are removed, prepare a fresh graph before executing checks again.

Artifact cleanup does not authorize changes to maintained fixtures, operator research, public
release assets or active task directories.

## Terminal cleanup

Physical presentation tests close and reap completed native/reference/replay processes at their
final live interaction/event read, before independent variants or modes start.
`PiTerminal.close()` retains session/workspace files; defer `dispose()`/`closeTerminals()` until
the last borrower finishes and keep outer `finally` registration for failures.

Later comparisons use detached real captures/traffic, never synthetic controls or post-close
`events()` reads. Required simultaneous native/live active comparisons, normal quit/release checks
and atomic same-session transitions remain intact. Keep references live when later checks actually
resize/recolor/recapture them (for example shape-write and user Markdown controls); passive
replay/native captures, including actual expanded states, can be retained after shutdown.

Close each independent mode before the next starts, attempt every grouped cleanup and surface
failures. Closing completed processes is a resource-ownership boundary, not a second scheduler or
a reduction of semantic coverage.

## Diagnostic test performance results

Ordinary runner results include diagnostic performance data, not only pass/fail. Existing
`durationMs`, `slowestTests`, `slowestSuites` and stage/whole-run elapsed times locate slow cases
without double-counting parent/child durations. Native consumer geometry controls compare complete
source-work observer snapshots across theme/rollback, not a duplicated hand-maintained subset that
drops newly added counters.

Their dense finite-file workload explicitly selects the full view before attachment: it requires
all 255 newline-terminated records and one provisional tail, not a bounded preview prefix.
`report.resources.files` adds per-file worker elapsed time, user/system CPU milliseconds and
maximum RSS bytes, plus `largestWorkers`, `slowestFiles` and observed file-worker overlap.

Feature stage records retain the child jobs/resources; the Pi-free native-build runner retains
fixed jobs=1 and the same worker observations.

### Worker and process-tree measurements

The worker collector uses Node's public `process.resourceUsage()` (CPU microseconds converted to
milliseconds; maxRSS KiB converted to bytes). It checkpoints a private per-PID record at
admission, once per second and at ordinary process exit. These records remain beside the report
under the named `resources.observations` directory even on interruption.

Final/partial/missing observations are distinct: an abrupt death may leave only the last
checkpoint, and a worker that never reached admission has null metrics with an explicit reason. A
checkpoint's high-water value covers that worker's lifetime **through its observation**, not an
individual test phase. Collection adds no product instrumentation, signal handlers, heap dumps or
automatic retries.

Worker CPU/RSS **exclude descendants**: Pi PTYs, helper and shared-host processes may consume
substantially more RAM. Do not interpret the worker ranking as an exact ranking of complete test
trees. Ordinary Pi Bash runs retain per-worker observations but report aggregate collection as
unavailable. Only in a dedicated verified Linux scope do `aggregateBefore`/`aggregateAfter` and
step snapshots record kernel `memory.peak`, `memory.events`, `pids.peak/events`, `cpu.stat`,
effective affinity and limits.

These are **scope-lifetime** measurements; a feature's types/Node/CLI stages share that scope. Do
not subtract cumulative peaks or sum workers' independent peaks to invent per-case or aggregate
memory. The outer scope receipt's `preCleanup` is sampled after the target command exits and
before whole-scope teardown; `finalLifetime` is sampled after teardown.

A removed cgroup can make final counters unavailable, so a pre-cleanup peak is not relabeled as a
measured final cleanup peak; unavailable counters stay explicit. Non-Linux or non-dedicated scopes
report aggregate collection unavailable, not zero.

### Reproduce a slow or memory-intensive run

To investigate a slow or RAM-intensive file, keep the same prepared Node, Pi and helper.
Use `make test-focus TEST_FILES=... JOBS=1` with the [focused time limit](containment.md).
Preserve the original filters and network policy. Use the Pi runner's `rerun` arguments if Make
cannot express them. Add a name pattern only if it preserves the necessary setup and ordering.

The Pi-free native-build runner has a fixed selection and does not supply `rerun` arguments.
Use `make test-rust-harness` with the [native-build inputs](inputs.md#pi-free-native-build-inputs).
To reproduce an isolated Linux run, use the same inputs with
`npm run test:rust-harness -- --inputs "$INPUTS" --network-isolated` instead.

Examine `activeTests`, the persisted test event stream and partial worker records if the run died.
Regular reports have no automatic machine-dependent anomaly threshold. Detailed product
CPU/allocation/GC profiling remains the separate opt-in
[performance framework](../performance-testing.md); it changes measurement identity and is not
silently enabled for ordinary tests.
