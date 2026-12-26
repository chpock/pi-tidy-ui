# Local test limits and safe assertions

[Testing](../testing.md) · [Prepare inputs](prepare.md) · [Make shortcuts](make.md) · [CLI and replay](cli.md)

## Ordinary runs in Pi

Use [Make](make.md) directly. In this project's Pi setup, processes in a Bash tool call share a 3 GiB memory limit.
Ordinary tests, CLI experiments and negative controls need no `safe-run.py`, systemd setup or separate scope receipt.
Set the Bash tool's **`timeout` in milliseconds** before starting each run, including background runs.
It is a tool argument, not a Make variable or a flag for Node.

| Run | Limit | Bash `timeout` |
|---|---:|---:|
| Focused check: one test or a small group | 60 s | `60000` |
| Ordinary suite or preparation | 300 s | `300000` |
| Extended acceptance, including full physical CLI checks | 600 s | `600000` |

Choose the limit for the work, not the number of processes or files.
For example, full syntax acceptance gets one extended limit for refresh, types, Node and CLI together.
The [2–3 minute local development target](prepare.md#ordinary-feature-work) still includes preparation.
The table gives upper limits, not performance targets.
If a successful run is unexpectedly slow, check the [stage and test durations](harness.md#diagnostic-test-performance-results)
before running more tests.

Keep [network isolation](harness.md#sanitized-process-trees-and-network-isolation) when required.
Make does not forward `--network-isolated`. For full syntax acceptance with the native and shared inputs, use:

```sh
npm run test:feature -- --inputs "$INPUTS" --features syntax --refresh --network-isolated --jobs 2
```

## When the time limit expires

Stop and report the timeout (Bash exit `124`). A later passing test event does not make the run pass.

1. Preserve the [runner reports](harness.md#reports-interruption-and-cleanup) beside `inputs.json`.
   By default, look under `runs/` or `feature-runs/` for the current step in `report.json`,
   the last progress event and any test start without a completion in `*.tests.jsonl`.
   A hard stop can leave the report at `running`.
2. Check for surviving workers, terminals and helpers before reusing or refreshing the prepared tree.
   A timeout can leave descendants running, especially processes that started a new session.
   If you cannot confirm cleanup, leave the tree alone and report the gap.
3. Identify where the time went: preparation, build, runner setup, test or code under test.
   Compare the same selection and inputs. Do not retry automatically or split a run to evade the limit.
   Explain the cause and get approval before raising a limit.

## Outside Pi and specialized checks

Neither Make nor the test runner supplies Pi's memory cap or command deadline in a regular terminal.
Provide those limits externally. On a graphical Linux desktop without equivalent containment,
use the verified scope below. A shell timeout alone does not limit memory.

Keep the dedicated procedures for [screenshots](../screenshots.md#prepare-and-capture),
[highlighting comparisons](../highlighting-comparison.md#current-execution-boundary),
[benchmarks](../performance-testing.md#execution-environment),
[AFT producer checks](ci.md#reproduce-the-aft-job-locally) and
[the physical AFT Edit check](ci.md#local-aft-edit-terminal-check).
Do not wrap commands that already create their own scope.

## Verify the scope

For checks that explicitly require a verified Linux scope, `scripts/test/safe-run.py` checks
the systemd user scope outside the compositor before starting the command.
It requires 2 GiB aggregate RAM, a 1.5 GiB high watermark, zero swap, group OOM termination and
128 tasks. It preserves CPU affinity and handles whole-scope cleanup. Stop if verification fails.

Use a new absolute receipt path in an existing directory and an absolute executable.
The target gets only the receipt locator unless you supply an explicit environment.
See the [scope and receipt details](../performance-testing.md#execution-environment).

## Type checking

The strict `check` entry launches only its TypeScript Node child with fixed
`--max-old-space-size=1024`. Checking the complete selected SDK and regression sources can exceed
Node's automatic heap allowance. This **1024 MiB V8 old-generation** allowance is not a whole-heap,
process-RSS or process-tree bound. Young-generation, native and other process memory still count
toward the launcher's memory limit.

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
