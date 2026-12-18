# Select tests and feature acceptance

[Testing](../testing.md) · [Prepare and refresh](prepare.md) · [Local guard](containment.md) · [Affected subsystems](coverage.md)

## Test selection and cadence

During the edit–test–fix loop, use affected node/CLI groups and strict types as relevant. Before
delivery use common product checks plus affected integrations (`test:feature`); run offline Rust
checks when native behavior is affected. `npm test` remains the complete ordinary Node/SDK/GC
union, excluding separately executed inert delivery and native-build controls; `test:product` is
the native/profile-independent product baseline.

`test:native-release` is the inert delivery/release/Make union, not Pi-sensitive packaging or
actual helper acceptance. The complete physical union is `--suite cli`; `terminal` and
`syntax-terminal` remain local subset aliases. GC and truecolor are supplied by construction; a
missing actual `global.gc` or required native/shared/integration input fails instead of dropping
checks.

Feature tags come from test-directory components: root-level `tests/integration/native/*.test.ts`
cases are tagged `native`, not `syntax`, and root-level `tests/cli/shared/*.test.mjs` cases are
tagged `shared`, not `syntax`. A syntax-only feature selection therefore misses those integration
boundaries; select `native` and/or `shared` explicitly when changing their executable or fixture
contracts.

```sh
node scripts/test/run.mjs --inputs /absolute/path/to/prepared/inputs.json \
  --suite groups --groups bash --layer node --pattern '^bash timeout'
node scripts/test/run.mjs --inputs /absolute/path/to/prepared/inputs.json \
  --suite unit --files queued-cards.test.ts,spinner-scheduler.test.ts
node scripts/test/run.mjs --inputs /absolute/path/to/prepared/inputs.json \
  --suite groups --groups footer --layer cli
node scripts/test/run.mjs --inputs /absolute/path/to/prepared/inputs.json \
  --suite groups --groups editor --layer cli
```

Local `--groups` composes feature domains and `--layer node|cli` limits execution. `--files`
accepts comma-separated **unique basenames or structural paths relative to `tests/`** (for example
`product/footer/footer.sdk.test.ts`), not globs or checkout paths; ambiguous basenames fail. Fixed
type/Rust/consumer commands cannot be replaced with unrelated files, and native-build controls
require their dedicated runner.

Prerequisites follow discovered categories even through a local alias. `--pattern` selects test
names; `--skip` forwards an explicit skip regex. Prefer `--skip` for exclusions: a negative name
pattern can match a parent test and include the supposedly excluded child. Focused/excluded
coverage must be reported, not called a full run.

Ordinary Node and CLI suites default to file concurrency **2** and retain `--expose-gc`.
Controlled physical suspend pairs established real stopped-interval overlap and lower wall time;
jobs=4 exceeded the unchanged aggregate 128-task limit in both full Node and suspend trials, and
the intermediate Node jobs=3 also exhausted that envelope.

Neither is a supported default. An explicit larger job bound is an experiment within the same
resource envelope, not permission to raise its limits. `--jobs N` overrides the positive-integer
file-worker bound through direct, npm group and feature entry points. It does not enable
concurrent subtests or parallel feature stages and does not bound the number of PTYs/helpers a
file starts.

Feature types → Node → CLI remain serial; the same requested jobs reaches only its ordinary
Node/CLI stages. Fixed type/Rust/consumer entries reject `--jobs`; the separate native-build
runner retains jobs=1. Reports retain requested and effective jobs. Explicit jobs=1 is a focused
diagnostic/control configuration.

Full physical CLI execution is time-expensive. For local work, use affected groups during editing
and relevant integrations before delivery, not automatically every terminal case after every edit.
Documentation-only work needs links/claims/diff checks, not product execution. Harness/workflow
changes need checks appropriate to their execution and coverage contracts, not only workflow lint.
These local choices do not narrow CI.

When adding or renaming a testing chapter, update the scenario links and the explicit `files` list
in `package.json`. Check both the checkout and the staged npm archive: release staging copies the
listed paths, not every Markdown file in the repository.

## Test layers

The existing runner reads all `.test.ts` and `.test.mjs` files recursively from
**five execution roots** in the prepared source snapshot. Adding a test under the right folder
needs **no filename-list edit**. `fixtures`, `helpers` and `support` directories are
non-registering support. Unknown execution roots fail selection.

Feature subdirectories determine local groups; execution folders determine prerequisites, not
source-impact routing. Structural `linux` and `posix` directories declare applicability. Explicit
files outside their platform scope fail; automatic suite/group/feature exclusion is retained in
`platformExclusions`, not counted as performed or passing integration coverage.

Directories without a selection role can group related cases.
For example, `tests/cli/native/syntax/follow-pi/` groups Follow Pi scenarios that still belong to the `native` and `syntax` groups and require the native helper.

Owned suspend's six cases belong to the `native` feature, shared suspend's six to `shared`;
`syntax` and complete CLI retain all twelve. The separate `--suite native` Node/integration alias
is unchanged.

**Root under `tests/` — purpose and prerequisite subdirectories:**

- **[product/](https://github.com/chpock/pi-tidy-ui/tree/main/tests/product)**: Logic/SDK/GC,
  presentation and lifecycle contracts, including pure native/protocol contracts under `native/`.
  No real service prerequisite; controlled subprocesses and GC probes remain legitimate.

- **[integration/](https://github.com/chpock/pi-tidy-ui/tree/main/tests/integration)**: `native/`
  requires the verified same-source helper (`native`); `profile/` requires the locked third-party
  packages (`integration`).

- **[cli/](https://github.com/chpock/pi-tidy-ui/tree/main/tests/cli)**: Physical Pi tests under
  feature directories. `native/` requires the helper, `shared/` requires helper plus explicit
  Subconscious host, and `profile/` requires the locked installed profile. Ordinary feature
  directories need none of those services.

- **[harness/](https://github.com/chpock/pi-tidy-ui/tree/main/tests/harness)**: Preparation,
  bootstrap, source/environment authority, selection, PTY/parser/observer and cleanup controls.
  `packaging/` is Pi-sensitive ordinary coverage on every required Node/Pi profile, including
  nightly latest and daemon regressions. `delivery/` contains inert delivery/release/Make
  controls, separately once per Node/minimum Pi.
  The `runner/`, `terminal/`, `native-harness/`, and `scenario-support/` subdirectories group checks
  for test execution, PTY and terminal observation, the Rust test harness, and support for product
  and CLI scenarios. These groups do not change selection or prerequisites.
  `harness/native-harness/` contains Node controls for the separate `tests/native-build/` runner.

- **[native-build/](https://github.com/chpock/pi-tidy-ui/tree/main/tests/native-build)**: Pi-free
  Node tests requiring pinned native tools, including the real Cargo ancestry control; uses the
  existing native descriptor/bootstrap and runs before stamping.

`unit` includes all `product/`, `integration/` and non-delivery `harness/` tests. `compatibility`
includes all product/integration tests plus `harness/packaging/`; `daemon-regression` includes
`integration/native/` plus `harness/packaging/`. `native-release` includes `harness/delivery/`.
`cli` includes every physical test under `cli/` before partitioning.

`cli-compatibility` is only the fixed smoke/editor physical union described in
[Fixed CI obligations](ci.md#sdk-and-physical-cli-profiles), not the nightly Node `compatibility`
suite. These folder unions, not a per-file registry, define CI coverage.

The two fixed consumer scripts remain explicit interfaces outside test-file discovery:
`tests/fixtures/installed-occipital.mjs` (`consumer`, requiring `native,registry`) and
`tests/fixtures/published-occipital.mjs` (`published-consumer`, requiring explicit
extension-tag/public-network authority).

Shared support under `tests/fixtures/` does not register tests on import.
`terminal/` holds the PTY bridge, frame observation and terminal color controls.
`pi-drivers/` holds shared interactive fixtures, including the offline provider and editor drivers.
Specialized drivers stay with their scenarios: `presentation/` for cards and cache,
`syntax/` for highlighting and palettes, and `performance/` for measurement.
`native/` holds helper and transport controls. `contracts/`, `packaging/`, and
`integration-profile/` keep their own inputs and helpers.
The guard and the two fixed consumer entry points stay at the fixture root.

Presentation and counter obligations are listed [by subsystem](coverage.md) rather than duplicated
as a filename inventory.

The unit runner invokes the SDK cache probes in separate Node processes with `--expose-gc`. Forced
GC and diagnostic instrumentations are test-only; none run in the extension.

## Producer and feature directories

Producer-specific format and SDK tests live under
`tests/product/tool-adapters/<producer>/<feature>/`; saved examples and drivers live under
`tests/fixtures/tool-adapters/<producer>/`. Real producer CLI cases use `tests/cli/tool-presentation/tool-adapters/`
or `tests/cli/native/tool-adapters/` according to their native prerequisite.

The [local AFT Edit terminal check](ci.md#local-aft-edit-terminal-check) requires separately prepared AFT inputs.
Select it only with `--suite aft-edit-terminal`, not by filename, group, shard or name filter.
Its fixed entry `tests/cli/tool-presentation/tool-adapters/aft/edit/terminal.mjs` stays outside
ordinary test discovery so other CLI runs do not require AFT.

Retain feature components such as `syntax` and `bash` below the producer directory; discovery
still includes these tests in the corresponding feature groups and fixed CI unions. Common
geometry, source authority, budget recovery, renderer ownership and lifecycle controls stay common
rather than being copied for each producer.

A test's use of representative wire data alone does not transfer ownership of its shared rendering
invariant.

## Changing behavior

Start with a failing regression for the contract being changed. Keep native/data controls strict,
run the affected gates, and use an independent fresh-file review for substantive
behavior/integration changes. Reviewers should read the current source and authoritative
SDK/reference sources; summaries and an earlier green run are not a substitute.

Record findings and final execution evidence locally, explicitly separating reviewer source
inspection from parent-run compiler/tests.

Maintained documentation describes the current architecture, accepted behavior and reproducible
verification method. Historical run counts, superseded proposals and agent handoffs are working
artifacts, not new project contracts.
