# Review a Pi release for pi-tidy-ui

A compatibility review answers two questions: what could break, and what can pi-tidy-ui now do better?
Nightly exercises a single resolved Pi release and only the behavior that its assertions cover.
Review the requested releases without changing pi-tidy-ui, Pi, supported versions or CI unless the operator separately authorizes implementation.

## 1. Pin the comparison

- Record the pi-tidy-ui commit and any local differences, the supported floor from `package.json`, and the exact requested Pi versions.
  Resolve a moving target such as `latest` once.
- Check [Pi releases](https://github.com/earendil-works/pi/releases) against the published `@earendil-works/pi-coding-agent` versions.
  For each requested release, identify its immediate predecessor, including the first release in a range.
  Compare **each adjacent pair** in order: a change introduced and reverted inside the range disappears from an endpoint diff.
- Follow [test preparation](prepare.md#requirements-and-commands) to prepare each exact Pi version with `--pi-version` in a separate output directory on the same extension snapshot.
  Record OS, architecture, Node, `inputs.json` package identities (especially `pi-tui`, `pi-ai` and `pi-agent-core`) and lock digest per graph.
  Read installed manifests and the lock for indirect dependencies; a CLI version does not identify every package.
  Flag missing refs, mismatched published code or unavailable graphs instead of substituting the installed Pi.

## 2. Account for each release

Start a record for each pair with the release URL, tags and resolved commits.
In a checkout of [Pi](https://github.com/earendil-works/pi), set `before` and `after` to those refs:

```sh
git rev-parse "$before^{commit}" "$after^{commit}"
git diff --name-status "$before" "$after"
git diff "$before" "$after" -- packages/coding-agent packages/tui packages/agent packages/ai
```

Use the full path list to extend the inspection beyond those starting points.
Reconcile release notes and package changelogs with source, tests, defaults, generated data and install locks.
Compare published export maps, declarations, runtime exports and resolved dependency changes separately.
An unchanged export list says nothing about new methods on an existing object or changed callback order.
Account for every group of changed paths, including those outside the CLI packages.
State why excluded groups cannot affect the extension and what remains unexamined.

## 3. Trace effects in both directions

Follow changed Pi behavior to current consumers, including indirect callers and test fixtures.
Then work backwards from [the hooks and their native responsibilities](../host-integration.md#what-is-hooked-and-what-remains-native):
which private assumptions can a new public feature remove, and which assumptions no longer hold?
Check actual call sites on both sides, not just matching names.

| Start in Pi | Follow into pi-tidy-ui | Questions to settle |
| --- | --- | --- |
| `packages/coding-agent/src/core/` extension API, loader, session, tools; `packages/coding-agent/src/extensions/` and `packages/agent` | `src/index.ts`, `src/host/pi/`, `src/tool-adapters/`, `src/presentation/routing/` | Do registration, renderer identity, streamed arguments, results, errors and saved replay still select the intended path? Does a new tool lose useful progress when collapsed? |
| `packages/coding-agent/src/modes/interactive/` and `packages/tui/src/` components, renderers and terminal | `src/host/pi/`, `src/host/widgets/`, `src/host/terminal/`, `src/presentation/` | Check inspected fields and prototypes, tree mutation, visibility, editor input, status placement, renderer transfer, reload, stop/start and restoration under a later owner. |
| TUI text, Markdown, image and frame processing | `src/rendering/`, `src/cards/`, `src/highlighting/`, `src/menu/` | Who measures, wraps, invalidates or retains rows? Check Unicode, clipping, overlays, image placement, hit regions and whether native work still stays deferred. |
| Model, provider, usage and event changes in `packages/ai` and the session | `src/index.ts`, `src/application/`, `src/host/widgets/` | Distinguish selected versus served model, per-request versus cumulative usage, and visible metadata versus prompt-only changes. |

For each effect, cite the Pi ref and symbol, local file and consumer, trigger, expected behavior and observable consequence.
Distinguish public contracts, inspected internals and dependency behavior.
For each opportunity, name the code or work it could remove, the first usable version, any missing guarantees and the path for older hosts.
Check whether the new behavior is automatic, requires opting in or still depends on private fields.
Include new user-facing capabilities even if they replace no code.

## 4. Check what CI actually proves

Compare the [CI profiles](ci.md), `.github/workflows/ci.yml` and `scripts/test/ci-plan.mjs` with actual run URLs, attempts, source SHAs, Node/Pi versions, suites and shards.
Treat a pass on another revision or release as historical evidence, not coverage of the requested pair.
Inspect assertions in `tests/` and setup in `tests/fixtures/terminal/` and `tests/fixtures/pi-drivers/`.
A preconfigured profile can suppress first-run behavior, and a working native fallback can conceal a disabled feature.

Use [test selection](selection.md#test-selection-and-cadence) and [subsystem checks](coverage.md) to fill gaps on exact isolated versions.
Follow [local containment](containment.md) and [physical CLI and replay requirements](cli.md).
For affected UI paths, compare the predecessor and target on the same inputs in each affected mode (`regular` and `fullscreen` can differ).
Verify that pi-tidy-ui actually takes the intended path, for example by checking a card’s frame and its work counters.
Compare terminal cells or protocol output, actual tool traffic, model context and saved-session replay where applicable.
Use a launch **without pi-tidy-ui** as the native control; turning appearance off after loading tests a different boundary.
On failure verify the invocation, isolate the failing phase and repeat matched controls without changing the deadline.
Keep the original failure alongside retries and distinguish cold starts from reuse of compiled code.

For performance claims, separate Pi work from extension work.
Count cold, unchanged, one-change and invalidated work on identical inputs with a control that must do work.
Use [performance measurements](../performance-testing.md#running-performance-measurements) for latency or memory claims;
retained layout estimates, process memory and upstream benchmark numbers are not interchangeable.

## 5. Deliver findings and a response plan

- Give a verdict per release.
  Separate confirmed regressions, plausible risks (including silent fallback), intentional behavior and test-only failures.
- Report new capabilities, simplification, speed and RAM separately.
  Distinguish measured gains from hypotheses.
  If there is no worthwhile change, identify the closest candidates and why they fall short.
- Prioritize each action or justify leaving the code unchanged.
  State the effect on older hosts and specify exact versions, checks, controls and success criteria for each proposal.
  For speed or RAM proposals, specify the workload, baseline and metric that would demonstrate a gain.
- List evidence, failures, skips, unrun checks and remaining uncertainties.
  Stop at the recommendations; obtain approval before implementing them.
