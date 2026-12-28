# Performance measurement framework

This is an opt-in measurement framework for a Git checkout, not a production profiler or a machine-independent performance gate. Ordinary CI runs its correctness tests; it does **not** run benchmark batches or enforce latency/RAM thresholds. Preparation, identity checking and network isolation reuse [the test infrastructure](testing.md).

## What a result means

Two separate drivers are deliberately retained:

- `sdk`: fixed passes over real Pi SDK components, using the common layout renderer. This isolates component/card/layout work; it is **not** a completed terminal frame or a running Pi session. Readiness uses one useful draw, waits passively while the source controller advances, then confirms with final draws; polling does not keep re-rendering unready history and resetting its work cursor.
- `cli`: a real, fresh Pi process, PTY and synthetic saved session. An opt-in lightweight observer verifies actual native render/layout completion. A fixed batch of requested frames waits for completed native calls; raw observed call/layout/write counts accompany the timing. Idle windows separately observe naturally scheduled frame frequency. A stable screen string is not used as proof that a new frame happened.
- A separate test-only frames precondition launches the real enabled Pi path to verify full prepared-history readiness and Pi-origin paint before comparison work. It selects the canonical quick `frames/on` scenario through the same planner as measured collections and retains its workload hash, parameters and fullscreen mode, so the proof cannot silently cover a different-size history. Its readiness adapter uses prefix-free source checks shared by the frozen baseline and candidate, then independently counts Pi-origin paint for every expected non-read tool card; bounded failure diagnostics do not narrow either check. It bypasses startup and trial phase collection, reports exact work/frame counters, and is not a measurement sample or a selectable benchmark workload. The proof-only result JSON is retained under the selected prepared input's `runs/` directory for inspection.

Variants are `native` (extension not loaded), `off` (loaded, appearance disabled), and `on`. Their visuals intentionally differ. Compare the **same variant** before/after a change; cross-variant deltas are descriptive, not a requirement that enabling the extension be cheaper.

## Execution environment

Every trial uses an exact prepared Node/Pi environment and an owned synthetic history, never a live session or personal transcript. SDK history drivers build finished tool components from their matching full `toolResult` transcript messages, not just the raw payload; this preserves the role metadata used to recognize a completed Bash command. [Performance run procedures](performance-testing.md#running-performance-measurements) cover preparation, launch and comparison commands.

`--inputs` must match both checkout and prepared source bytes; stale snapshots fail before measurement. The selected Node, not necessarily the command's launcher Node, executes each measured target. Each repetition gets a fresh application process and neutral settings/workspace. Dependency installation/native compilation is outside phase timing. Each CLI repetition has a fresh TMPDIR and fresh Node/Jiti application byte-cache directories; `preload-to-native-ready` includes subsequent cold application/extension loading and compilation. It is not isolated rendering time. SDK bootstrap/static modules and the initial extension import precede `cold-build-layout`; the runner installs no shared SDK compilation cache. The two policies are recorded separately rather than inventing a prepared/shared cache. Host filesystem/page caches are not cleared or claimed cold. Kernel group memory can include charged file-cache memory; it is not a sum of process RSS.

Actual launch currently requires Linux, unified cgroup v2 and working systemd user scopes plus the prepared network-isolation tooling. Unsupported containment fails closed; there is no uncontained fallback. Every trial has 2 GiB aggregate RAM, 1.5 GiB memory.high, zero swap, 128 tasks, a bounded lifetime and whole-scope cleanup. It must be outside the compositor's cgroup. Child startup receives only the prepared explicit environment, not inherited Node options, user configuration or provider credentials. A two-second stop grace and bounded kill/reap handle descendants. Do not increase limits to turn a failing benchmark green.

The orchestrator supplies a **120-second** scope limit and fixes affinity to the first two CPUs allowed to its launcher, or the smaller available set. The inner process establishes limits/affinity; the outer owner independently checks the cgroup and CPU set before releasing the measured target. Both stdout and stderr are drained, but at most **1 MiB combined** is forwarded, with truncation recorded. These limits and affinity are measurement conditions, not incidental runner details.

The maintained `scripts/test/performance/scope.py` entry loads the shared guard mechanism in `scripts/test/scope_core.py` by an explicit trusted path, retaining Python `-I -S` isolation. Its direct CLI accepts at most **300 seconds**; the benchmark orchestrator continues to select **120 seconds**. Both entries disable bytecode writes before loading the shared module so launching a guard does not modify an admitted source snapshot. Direct core-import controls also use Python `-B` and verify cold copied sources remain bytecode-free. Extraction does not change the benchmark receipt schema, environment replacement, output cap, cleanup or fixed affinity. Collector hashes include these files, so old and new collector receipts are not relabeled as comparable.

Specialized checks such as the [AFT Edit terminal check](testing/ci.md#local-aft-edit-terminal-check) use
[`scripts/test/safe-run.py`](https://github.com/chpock/pi-tidy-ui/blob/main/scripts/test/safe-run.py).
It shares verification and cleanup with the benchmark guard but preserves the caller's CPU affinity.
Its default is **300 seconds** and its maximum is **600 seconds** for the entire command.
For ordinary tests in Pi, use the [Bash tool time limits](testing/containment.md) instead.

Both launchers preserve the argument list after `--`, including empty arguments, whitespace and literal dollar signs.
For example, `${path}` in a JavaScript template must reach Node unchanged.
Quote arguments for the calling shell first. The guard cannot undo expansions that happened before it started.
When the installed `systemd-run` supports `--expand-environment=no`, the guard uses it to prevent a second expansion.
Older clients that pass scope arguments literally need no such option.
The guard does not retry a failed launch without the option.

Use a label of 1–80 ASCII letters, digits or hyphens, starting with a letter or digit.
For example, use `pi-1-0-1`, not `pi-1.0.1`.
If the guard rejects a request, check `failure` in the receipt for `invalid-label`, `invalid-limit`,
`invalid-command` or `invalid-env-file`. These codes identify the field without recording its rejected value.
`scope-argv-unsupported` means the guard could not establish literal argument handling and did not launch the target.

For `safe-run.py`, the receipt parent must exist and the receipt path must be absolute and new.
The target gets no inherited application environment: by default it receives only `TIDY_TEST_SCOPE_RECEIPT`, an absolute path to the running/final receipt.
Optional `--env-file /absolute/private.json` supplies a complete string map (owned regular non-symlink file, mode `0600`, at most 1 MiB); the guard overwrites that one receipt variable with the actual path.
Use an absolute executable and explicit `--inputs`; the prepared runner constructs its own application environment.
User bus credentials remain only with the outer scope owner, not with the test/application tree.
Benchmark targets receive exactly their supplied environment, without this variable.

Before releasing the target, `safe-run.py` checkpoints `schema: 1`, `outcome: running`, `unit`, `cgroup` (unified `/proc/PID/cgroup` membership), exact `limits` and effective `cpus` to that receipt.
A runner can read `TIDY_TEST_SCOPE_RECEIPT` to locate `/sys/fs/cgroup` plus the membership path after `0::`, and independently compare its own membership and kernel limits before collecting active-scope observations.
The locator alone is not proof of containment for a nested runner, and it need not be forwarded into sanitized application environments.
The final receipt retains `preCleanup`, `finalLifetime`, limit events, target exit/signal, elapsed time, bounded-output accounting and cleanup/failure fields; unavailable final counters stay explicit.
A killed outer owner can leave the last running checkpoint rather than a final successful result.
Receipt data never includes commands, environment values or output bodies.

Disposable runner/trial trees are removed on success and failure after required results are preserved. Cleanup failure is recorded and cannot silently pass or replace an earlier primary failure. Durable evidence stays in the requested output directory.

The output directory must be new. `results.json` is checkpointed after each repetition; failed/interrupted outcomes and guard receipts remain evidence, not successful samples. No results are uploaded automatically. Raw local profiles can contain source paths; keep them private unless intentionally reviewed for sharing.

## Workloads and selection

`quick` uses small representative histories. `standard` includes the 10/100/1000-card render/frame scaling curve and larger remaining cases. `extended` adds a 3000-card point. These are curated profiles, not a Cartesian matrix of every parameter.

| Case | Driver | Purpose |
|---|---|---|
| `render` | SDK | Cold creation/layout, explicit warmup, no-op envelope and unchanged ready passes |
| `stream` | SDK | Pi-ordered Bash argument completion before execution, partial output updates, equal-text result completion and unchanged passes |
| `layout` | SDK | Scroll, height-only resize, width changes/return, expansion/collapse and selected-palette invalidation |
| `lifetime` | SDK | Release history, attach/remove and adapter-reset cycles, post-GC samples |
| `frames` | CLI | Cold restoration, readiness, warmup, idle frequency and completed native frames |
| `syntax` | CLI, On | First source/style preparation, same-source Follow Pi and owned-palette selection, cached rollback in both directions and no-op reselection |
| `arguments` | SDK | Empty-to-partial command argument formation, equal-text completion and ready passes |
| `status` | CLI | Public extension-status updates in otherwise ready history |
| `activity` | SDK | Actual native Loader timer requests, active fixed render passes and stopped-timer proof; not real-Pi FPS |
| `queued` | SDK | Actual native queue construction absent/present and unsupported-prefix fallback in Native/Off/On, without model/queue delivery |
| `source-stream` | SDK, On, real helper | SOURCE append/finalization, committed-prefix reuse, owned local style selection, STYLE readiness and explicit removal |
| `observer` | SDK, Native | Matched light-observer wrappers Off/On on a real regular renderer and in-memory terminal |

The queued fixture initializes both message queues and the native pending-Bash collection before invoking the selected host's real queue-display method. Its empty pending-Bash state does not simulate running commands or queue delivery; the Native/Off/On controls share that same host construction.

The source-stream fixture installs a valid local generic-rule and palette binding before observing cards. SOURCE acknowledgement alone does not publish a `displayBasis`; readiness therefore requires current STYLE publication as well. The actual-helper regression at [performance-source-stream.native.test.mjs](https://github.com/chpock/pi-tidy-ui/blob/main/tests/integration/native/syntax/performance-source-stream.native.test.mjs) exercises this boundary, and its native integration placement makes the same-source helper a required input for the `syntax` group.

The first useful SOURCE phase may legitimately parse a file that initially used Follow Pi fallback; it is not labeled pure STYLE computation. After the semantic contexts and generic expressions are available, changing only the selected palette must send zero SOURCE or STYLE work. A later source revision can require ordinary incremental SOURCE or newly missing-context STYLE work. Cached palette rollback and unchanged reselection reuse the same syntax data; repainting changed colors is allowed and measured separately from these work invariants.

Histories mix Bash, write, edit and read cards with normal messages, Unicode and bounded source/output. Their seed, digest, dimensions, action counts and scenario version are recorded. They do not execute the historical shell commands or call a live model. `--cases frames,render`, `--variants native,off,on`, `--cards`, `--iterations`, `--warmup`, `--seed`, `--width`, `--height`, `--mode regular|fullscreen`, and `--repetitions` select bounded workloads. Explicit `--cards` replaces a profile's size list. Repetitions are serial; every other repetition reverses the **whole planned scenario sequence**, not merely variants within one case, to reduce simple ordering bias. No slow samples are silently discarded or rerun until green.


Selection omits unsupported case/variant pairs (`syntax` and `source-stream` are On-only; `observer` is Native-only). Invalid names or an entirely empty resulting plan fail rather than creating an empty successful measurement. Defaults and supported numeric ranges are:

| Parameter | Default | Inclusive range |
| --- | --- | --- |
| Cards | quick: 10; standard/extended non-scaling cases: 100; scaling lists above | 1–3,000 |
| Iterations | quick: 10; standard/extended: 50 | 1–1,000 |
| Warmup | 5 | 1–100 |
| Repetitions | 3 | 1–15 |
| Width / height | 100 / 40 | 24–240 / 10–150 |
| Seed | 1 | 0–2,147,483,647 |
| CLI mode | `fullscreen` | `regular` or `fullscreen` |

The workload parameter model also fixes Unicode coverage on and idle observation to 500 ms by default (the internal idle parameter admits 100–5,000 ms); these are not additional CLI switches. Explicit card counts replace the profile's entire scaling list, not one point in it.

Native-required workloads (enabled CLI cases and SDK `source-stream`) require the actual native build configuration in `--native-build-policy`, particularly when comparing different binaries; do not copy the example label if the helper was built differently. No build configuration is invented from a hash. Helper-free SDK cases and native/Off CLI trials record `not-used` because they do not launch the helper. `product.source` identifies loaded runtime extension inputs (`not-loaded` for the native control); helper bytes/tree identify the native product. Full tested commit/tree and collector/workload hashes are separate provenance. A simultaneous extension/helper change permits combined-product attribution only.

## Metric boundaries

- Elapsed time is monotonic milliseconds. User and system CPU cover all threads in the measured target process, including V8 compilation, optimization and garbage collection during the phase. Child-helper CPU is not attributed to Pi. Native SOURCE/STYLE wall time includes IPC, queueing and helper work, not pure Rust compute time.
- `allocatedBytes` is the raw delta of V8's cumulative **main-isolate heap** `total_allocated_bytes` counter, not exact JS-object allocation traffic. In Node 26.7, V8 counts the installed capacity of linear allocation buffers (LABs), including unused capacity that can be freed, reused and counted again. `v8.getHeapStatistics()` and `process.memoryUsage()` release main-thread LABs, so boundary sampling itself can influence this accounting. A delta alone therefore does not prove additional or equal object allocation or attribute it to the extension. The counter is not retained memory and excludes other isolates and native malloc. Node 26.7 exposes it; Node 22.19 does not. Availability describes the counter, not object-level accuracy; unavailable means `null` plus a reason, never zero, `heapUsed` growth or a sampling estimate.
- `heapUsed`, `heapTotal`, `external`, `arrayBuffers` and RSS are distinct before/after snapshots. External and ArrayBuffer values overlap; do not sum them. A difference in live heap is not allocated volume, and positive `heapUsed` growth does not prove that no GC occurred.
- `maxRssKiB` is a process-lifetime high-water mark. Subtracting two such maxima does not produce a phase peak.
- A fresh trial's `preCleanup.memoryPeakBytes` is the kernel whole-scope accounted peak through that observation, including launcher/PTY/helper descendants and accounted file/kernel memory. It is not target RSS. `finalLifetime` separately records values observable through teardown; a removed cgroup can make them unavailable. Never relabel the earlier peak as an exact final one.
- Post-GC snapshots and lifecycle accounting participate directly in summaries/comparisons as `retained.<field>` and `lifecycle.<id>.memory.<field>` / `.accounting.<numeric-leaf-path>`. Kernel scope observations use `scope.preCleanup.<field>` and `scope.finalLifetime.<field>`; unavailable final values remain unavailable, not zero. Optional observation-shape mismatches are not comparable. These selectors are distinct from an ordinary phase's heap growth.
- GC is natural during ordinary timing. Explicit three-turn GC/yield happens at recorded retention boundaries, outside timed operations. Post-GC snapshots and logical cache/resource accounting are not proof of a complete live-object census or leak freedom.
- `operations` names completed scripted work; accompanying native call/layout and requested-work counts remain available. Keep raw totals, normalized values and actual frame counts together. Do not assume a target FPS or identify render invocations with unique visible frames.
- Real-Pi readiness primes one actual frame, then waits for exact current prepared history and no pending source jobs/lease closes without injecting full-history frames on every poll. Per-card readiness compares the prepared palette/input identity (effective palette ID, terminal palette revision and color mode) and considered theme revision with the current `CardPaletteSelection`. The numeric terminal revision alone is not that identity. For every supported shape, readiness separately requires that the paint returned by an accepted visit uses the requested terminal color mode. A refused replacement can leave the prior paint readable even after the requested palette input was considered; that paint does not certify readiness for a different mode. The test-only collector also recognizes the older root `currentPalette`/`inputIdentity` pair and the frozen B baseline's numeric `preparedPalette`, checked against `state.pi.paletteRevision` for Pi-origin paint. Partial, mixed, missing-current-input or unknown shapes fail closed; an ordinary missing prepared value remains not ready. Current collectors read the narrow `sourceWork` and `sourceStatistics` views and the separate stable `pi` capability. The readiness observer also accepts the earlier combined `sourceWork` and the frozen baseline's broad `sources` shape, whose Pi reads remain on that same owner. Its harness controls execute all three shapes; this compatibility is confined to test observation. This adapts observation only and adds no production compatibility path or retained source owner. The frames precondition checks exact current source independently from paint origin, then counts Pi-origin paint on every expected non-read tool card. Readiness must survive two final actual frames before warmup. Its timeout is a failed trial, not a partial warm baseline.
- Warm correctness assertions are strict for every repetition: unchanged frames must not cause new parsing/style RPC or product-body/layout construction where the workload requires reuse. Counters and visual/data integrity controls are separate from numerical performance tolerances. The `warmup` parameter primes the selected UI workload. It does not wait for V8 optimization to finish, and `warm-frames` does not claim to measure compiler-free rendering.

The real-Pi observer identifies the selected CLI's actual layout binding (including published bundled TUI copies), verifies its source hash and counts the layout entry; an independently installed SDK copy is not accepted as proof of work in the CLI. Source/binding ambiguity fails instead of producing a silently empty denominator. These test-only loader hooks never affect ordinary Pi or ordinary CLI observation.

The observer counts actual `requestRender` calls separately from scripted actions, coalesced completions, layout entries and writes. `observer` is a matched SDK-only wrapper calibration on one prepared row (100 native render passes per requested iteration), with wrappers actually removed/reinstalled. Both arms warm up on the real renderer; their execution order alternates between repetitions and is recorded separately from the stable named phase order. It is not PTY throughput and does not measure every asynchronous frame-wait cost in the real-Pi driver. Preserve its raw arms; do not subtract their difference from unrelated workloads.

SDK component inputs are independent of their expected-data baseline; neither the initial handoff nor intentional streamed results alias that oracle. These synthetic input preparations are outside measured batches. Representative row bounds derive from admitted input size, including valid long SDK output without native collapsed renderers, not a universal preview-row cap.

Untimed integrity controls before and after workload actions compare exact tool arguments, content/details/error fields and bounded representative renders appropriate to each variant. Real native Bash shows its tail; the extension shows a prefix; read summaries intentionally differ. Actual Pi also checks the bounded viewport and unchanged saved-session bytes across actions/shutdown. Normal startup changes, if any, have separate generated/ready hashes. Correctness sampling is outside timed batches and followed by warmup.

Ordinary timing avoids per-frame JSON, full transcript retention, screenshots and diagnostic instrumentation inside the measured loop. No-op envelopes calibrate instrumentation separately; do not blindly subtract an arbitrary constant. Setup, first cold work, warmup, warm work, changed work and cleanup/retention are separate observations.

## Diagnostic passes

`--gc-profile` enables V8 GCProfiler. `--allocation-profile` uses direct V8 allocation sampling for the warm phase; it requires a supporting selected runtime and otherwise fails explicitly. SOURCE streaming records raw V8 allocation-counter deltas where available, with the accounting limits above, but not allocation-stack sampling; select `render`/`frames` for stack diagnosis. Both settings change measurement identity: never compare a profiled run to an ordinary run as if instrumentation were free.


Allocation profiles include sampled objects collected by both minor and major GC. Self weights and sample totals are independent estimates; do not sum inclusive ancestor weights or infer object/call/frame counts from sample counts. Raw profiles are local files, not heap snapshots, and no TCP Inspector endpoint is opened. Compare matched profile-Off/On passes to see observation overhead. Diagnostic repetitions are not ordinary timing repetitions.

## Saved results and comparison

The collection contains every planned/completed trial, exact selected-host lock/runtime/native identities, workload and collector hashes, environment/limits, ordered repetitions, phase metrics, resource receipts and failures. `summaries.json` and `summary.txt` preserve all samples and show median/min/max/spread. Three samples enable a selected threshold policy; they do **not** establish statistical confidence or universal latency bounds.


Without a policy, comparison is descriptive (`observed`), not a green performance guarantee. Environment, workload, capabilities, profiling/GC policy and phase/work shape must be compatible. Source/helper identities may differ because they are the products being compared. Missing/failed repetitions cannot pass. Incompatible runs say `not-comparable`, not improved.

Collector identity hashes the paths and bytes of all `scripts/test/` files and test fixture, support and helper inputs, even if a scenario does not use them.
A move alone changes this identity. Collect a new baseline before comparing results with the new layout.

Environment equality includes hashed machine identity, kernel/CPU information, memory size, selected Node executable bytes, exact host lock/package identities, affinity and limits. Matching Node/Pi version strings is insufficient.
Measurement, scenario and capability records must also match.
Phase/work compatibility compares phase IDs, operation totals, counter-name sets and GC method, **not equal counter values**: counters remain measured observations and correctness assertions.
Optional observation structure must be compatible as well.

Optional `--policy FILE` maps case IDs to phase/metric thresholds, for example:

```json
{
  "frames": {
    "warm-frames.metrics.allocatedBytes": { "absolute": 1048576, "relative": 0.1 },
    "retained.heapUsed": { "absolute": 1048576, "relative": 0.1 }
  }
}
```

Omitting the whole-process `cpuUserMs` and `cpuSystemMs` selectors leaves their distributions and deltas in the report, but does not test CPU spent processing cards. The framework does not currently collect card CPU separately from compiler CPU. Do not infer it from a warm-up count, from a trace that lacks compiler coverage, or by subtracting compiler time measured in a different run. Keep cold readiness elapsed time if the policy checks how long a user waits: warming that path first would measure a different workload. Record the policy version or digest alongside the comparison. Applying another policy to unchanged collections computes a separate verdict; it does not change the earlier result or collect new samples.

Count policies such as `warm-frames.counts.dispatches` with zero tolerances and `minRepetitions: 1` apply only to collections where that counter exists (for example enabled-only runs). Selecting an extension counter for a Native control fails rather than inventing zero. Post-GC heap uses `retained.heapUsed`; lifecycle samples and kernel scope boundaries remain separate selectors.

Metric units are bytes, milliseconds, KiB or counts as named; relative tolerance is a fraction. A regression exceeds **both** absolute and relative tolerances. Timing/allocation/memory policies need at least three repetitions; deterministic count policies can use one, but do not replace per-repetition driver assertions. For each selected metric, `delta = afterMedian - beforeMedian`; regression requires both `delta > absoluteTolerance` and `delta > abs(beforeMedian) × relativeTolerance`. Equality with either tolerance is not a regression. Zero baselines have no finite reported relative ratio but still undergo this threshold evaluation. Negative retention deltas remain signed, and a negative baseline uses its absolute magnitude only for the relative tolerance. Metrics without a selected policy remain descriptive even when other selected metrics pass. Unknown selectors/policy fields fail. Do not select a percent from a single noisy observation and call it a statistically justified budget.

## Module boundaries

Bounded performance modules and fixtures own versioned workload identity, warm/readiness proof, observed-work denominators, deterministic correctness assertions and failure receipts. They add no unconditional product counters, profiler listeners, live-session attachment or separate dependency installer. Workload modules are not `.test` files, so the ordinary catalogue does not run benchmark batches accidentally.

Framework correctness controls live under `tests/harness/performance/`; real-Pi frame-proof controls live under `tests/cli/native/harness/performance/posix/` and require prepared native inputs. The dedicated readiness precondition verifies Pi-origin paint and completed frames without creating timing phases or a benchmark result. These controls check correctness and cleanup, not machine-dependent thresholds. In the SDK driver, Native uses raw stock renderer definitions; Off and On use the same lazy renderer resolver that the public extension entry registers, because the isolated `installTidyUi` adapter does not perform extension API registration. The resolver preserves each variant's actual behavior: Off restores the installed adapter while retaining native renderer identity, and On exercises owned file-card preparation. Raw stock definitions can still exercise compatible saved-data presentation, but they are not the public resolver pair and therefore do not measure its deferred stock-callback ownership or native-work savings; do not substitute them for On/Off comparisons of the public stock path. When interpreting an existing SDK `On` result, use its recorded source/fixture identity and observed workload to determine whether it exercised the public resolver-backed file owners. A result using raw definitions remains evidence for that recorded compatible-presentation workload, but not for resolver-owned native-work savings; collection date alone does not invalidate it. Benchmark output describes the selected workload and measurement conditions, not a general product-performance guarantee.

## Running performance measurements

This framework measures performance with the opt-in `test:perf` command, prepared inputs,
synthetic SDK/real-Pi workloads, raw V8 counter/CPU/retention metrics, bounded process-tree peaks,
profiling and saved-result comparison. The [metric boundaries](#metric-boundaries) explain
allocation-buffer accounting and the influence of boundary sampling: cumulative counter deltas are
not exact JS-object allocation traffic, and heap growth is neither allocated volume nor proof that
no GC occurred.

Normal CI runs framework correctness controls only; it does not run benchmark batches or enforce
machine-dependent performance thresholds. Never interpret cumulative counter bytes as live
heap/RSS, a sampled profile as an exact object count, or a kernel whole-tree peak as target-Pi
RSS.

The [workload and measurement contract](#what-a-result-means) defines metric meanings, workload
identity, containment and comparability. Run only against owned prepared inputs and generated
histories, never personal transcripts. Refresh source snapshots after changes. Native-required
workloads need a same-source helper and its actual build policy; the label below is an example,
not an inferred property of a binary hash.
[Prepare the compiled grammar set](testing/inputs.md#rust-and-the-shared-host) before preparing a Rust-enabled test tree.

```sh
npm run test:prepare -- --node /absolute/pinned/node --pi-version 1.3.0 \
  --tools /absolute/tools.json --rust-root /absolute/pinned/rust --build-native \
  --output /absolute/new-inputs
# Or replace both Rust options with --native-inputs /absolute/native-inputs.json.

npm run test:perf -- --inputs /absolute/new-inputs/inputs.json \
  --output .test-artifacts/perf/baseline --profile quick \
  --native-build-policy cargo-release-rust-1.99.0

npm run test:perf -- --inputs /absolute/inputs.json \
  --output .test-artifacts/perf/frame-scaling --profile standard --cases frames \
  --repetitions 3 --native-build-policy cargo-release-rust-1.99.0

npm run test:perf -- --inputs /absolute/node26-inputs.json \
  --output .test-artifacts/perf/diagnostic --cases frames --cards 100 \
  --variants on --repetitions 1 --allocation-profile --gc-profile \
  --native-build-policy cargo-release-rust-1.99.0

npm run test:perf -- compare \
  .test-artifacts/perf/before/results.json .test-artifacts/perf/after/results.json \
  --output .test-artifacts/perf/comparison.json
```

Keep all repetitions and failures. Compare the same variant under compatible
environment/workload/observer identities; do not combine SDK passes with terminal frames, infer
allocated volume from heap growth, treat unavailable metrics as zero or subtract unrelated
observer overhead. Required Linux cgroup/systemd containment fails closed; do not raise resource
limits to turn a failing run green.

Diagnostic profiling changes measurement identity. Numeric threshold policies require the
framework's repetition and matching rules; they do not replace deterministic work/data assertions.

Add scenarios only in the bounded workload modules/fixtures with versioned inputs, explicit
readiness/warmup proof, actual completed-work counts and cleanup. Run ordinary framework
correctness tests and affected actual-Pi frame controls; ordinary CI does not run benchmark
batches or impose machine-dependent latency/RAM thresholds. Product optimizations remain separate
from measurement-tool changes.

Test post-GC memory sampling against the values Node returns at the sampling point. A live buffer
contributes at least its own size to the aggregate `arrayBuffers` value. Do not use a change of
that size or larger between snapshots as proof that a particular buffer was collected: other
allocations and frees also change the total.

Use a separate bounded `WeakRef` check for collection of a specific JavaScript object. That check
does not establish when the native backing memory is freed.

## Readiness adapter compatibility

The test-only performance readiness adapter supports the current split `sourceWork`/`pi`
capabilities, the earlier combined `sourceWork`, and the frozen baseline's combined `sources`
shape. `tests/harness/performance/readiness.test.mjs` executes all three with their genuine
palette/source identity formats and unchanged readiness/invalidation checks.

This harness file is not selected by ordinary `syntax,settings` groups: select it explicitly when
changing the shared observer, in addition to affected product/integration checks.
The FILE regression in `tests/product/syntax/cards/syntax-cards-display.test.ts` requires readiness
with truecolor paint, denies the replacement paint-table grant and observes retained RGB colors
with readiness false, then restores funding and requires readiness with actual indexed colors.

A considered input identity or an accepted visit alone cannot prove that the requested terminal
color mode was installed.
