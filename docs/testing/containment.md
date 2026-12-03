# Local memory containment and assertion diagnostics

[Testing](../testing.md) · [Prepare inputs](prepare.md) · [CLI and replay](cli.md)

Sanitized HOME/network/process-group cleanup do **not** limit memory consumption. On a local Linux
graphical session, run fallible tests, CLI experiments and negative controls through the tracked
`scripts/test/safe-run.py`, in a separate systemd scope with an aggregate RAM limit, no swap, and
group OOM termination.

After preparation, create a receipt parent and use a **new** absolute receipt path for every
invocation:

```sh
mkdir -p /absolute/test-receipts
/usr/bin/python3 -I -S scripts/test/safe-run.py \
  --label focused --receipt /absolute/test-receipts/focused-scope-01.json -- \
  /absolute/prepared/node scripts/test/run.mjs --inputs "$INPUTS" \
  --suite groups --files cli/footer/footer.cli.test.mjs --jobs 1

# Feature acceptance uses the same aggregate scope around every stage/worker.
/usr/bin/python3 -I -S scripts/test/safe-run.py \
  --label feature --receipt /absolute/test-receipts/feature-scope-01.json -- \
  /absolute/prepared/node scripts/test/feature.mjs --inputs "$INPUTS" \
  --features footer --refresh --output /absolute/test-receipts/footer

# Full syntax acceptance needs one larger time budget for types, Node and CLI.
/usr/bin/python3 -I -S scripts/test/safe-run.py \
  --label syntax-feature --limit-seconds 600 \
  --receipt /absolute/test-receipts/syntax-feature-scope-01.json -- \
  /absolute/prepared/node scripts/test/feature.mjs --inputs "$INPUTS" \
  --features syntax --network-isolated --jobs 2 --output /absolute/test-receipts/syntax
```

## Verify the scope

For full `syntax` acceptance with owned and shared Occipital inputs, use the explicit 600-second
scope. The time limit covers the three sequential stages together, not each stage. Keep the
300-second default for focused runs.

Verify the launched process's `/proc/self/cgroup` is outside the compositor service and that its
cgroup reports the requested `memory.max`, `memory.swap.max`, and `memory.oom.group=1` **before**
running the test. Fail closed if containment is unavailable; a V8 heap flag or JavaScript timeout
is not an equivalent process-tree bound.

These example limits are local test-safety settings, not product highlighting budgets or
measurements of normal Pi memory. The wrapper shares `scripts/test/scope_core.py` with the
benchmark guard and independently verifies membership, all kernel limits and inherited CPU
affinity on both sides of a pre-launch handshake.

It enforces 2 GiB aggregate RAM, 1.5 GiB high watermark, zero swap, group OOM, 128 tasks and
bounded whole-scope teardown. It defaults to 300 seconds and permits an explicit justified
`--limit-seconds 600` without relaxing memory/process limits. Ordinary tests retain the launcher's
allowed CPU set; benchmark-only two-CPU pinning is not ordinary safety policy.

The target gets only the scope-receipt locator by default; use absolute executables and explicit
inputs. Optional `--env-file` is a complete owned mode-0600 JSON map, never automatic
caller-environment inheritance. User systemd bus access stays with the outer supervisor. Both
Python entries disable bytecode writes, so loading the shared guard does not modify a prepared
source snapshot. Other platforms need their own verified isolation.

The strict `check` entry launches only its TypeScript Node child with fixed
`--max-old-space-size=1024`. Checking the complete selected SDK and regression sources can exceed
Node's automatic heap allowance before reaching the aggregate safety limit. This explicit
**1024 MiB V8 old-generation** allowance is not a whole-heap, process-RSS or process-tree bound:
young-generation, native and other process memory still count toward the unchanged aggregate
containment above.

The parent runner, ordinary Node/SDK workers, CLI workers/applications and other suites retain
their existing launch policy; no global `NODE_OPTIONS` is introduced. Compiler options, root-file
coverage and dependencies are unchanged. The tiny admitted-fixture runner regression records
actual child `process.execArgv` and startup environment for check, ordinary test, CLI worker and
CLI application paths, rather than matching runner source text.

## Safe assertions

Do not pass a live terminal, TUI, child process or similar object graph as the actual/expected
value of a potentially failing deep assertion. Assert primitive counts and `===` identity as
booleans instead; failure formatting itself can otherwise traverse and allocate for the graph
synchronously.

Register newly constructed terminals for cleanup **before** the first awaited/fallible startup
operation, and test failure cleanup without serializing the terminal object.
