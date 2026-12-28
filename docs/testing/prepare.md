# Prepare and refresh a Pi test graph

[Testing](../testing.md) · [Optional inputs](inputs.md) · [Local limits](containment.md) · [Selection](selection.md)

## Requirements and commands

- Node.js >=22.19.0. CI selects exact Node 22.19.0 and 26.7.0.

- An explicitly prepared Pi dependency graph. The compatibility matrix selects minimum Pi 1.0.1
  and the exact version resolved once from npm's public `latest` dist-tag during workflow
  planning, never an independently moving tag or an installed CLI. CLI, SDK, TUI, AI/core,
  extension imports, type checks and child probes must use the selected coherent graph; Pi-family
  package version strings need not all be equal.

## Ordinary feature work

Follow the [selection and feature delivery rules](selection.md#test-selection-and-cadence).
Refresh sources before focused runs.

Start with one explicit graph (Linux, Node 22.19.0, Pi 1.0.1), not the operator's Pi or the entire
compatibility matrix. A fresh Git clone with its reachable release history/tags is sufficient: no
historical `.test-artifacts`, repository `node_modules`, installed Pi or personal transcripts are
needed.

The preparer itself uses Node built-ins and installs the selected graph into its owned runtime; do
not install a second graph in the checkout first. Provision Node/npm compatible with each other,
Git and the [platform tools for the selected checks](inputs.md).
Use the [local limits](containment.md) and run each [Make target](make.md) with the selected Node on `PATH`.
Export `INPUTS` once per shell, or pass `INPUTS=...` to Make in each separate Bash tool call.

```sh
make deps PI_VERSION=1.0.1
export INPUTS="$PWD/.test-artifacts/harness/1.0.1/inputs.json"

# Tight edit loop: refresh sources without reinstalling/copying the sealed dependency tree.
node scripts/test/prepare.mjs --refresh-inputs "$INPUTS" && make test-focus TEST_FILES=footer.sdk.test.ts

# Feature acceptance: types + common product SDK/logic/GC + smoke + affected real CLI.
make test-feature FEATURES=footer
```

`make test-feature` refreshes the snapshot itself. `make test-focus` runs only the named files.
For an entire group or a specific layer, use the [group selector](selection.md#focused-runs).
Replace `footer` in `FEATURES` with a comma-separated combination of
`summaries,bash,edit,write,user,queued,editor,footer,layout,lifecycle,activity,settings,terminal-colors,logging,syntax,native,shared,profile,harness,delivery`.
A coupled test belongs to one file but may be selected by multiple domains; the command
de-duplicates it.

`make test-feature FEATURES=` selects the common baseline (`--features ''`).
The runner's `--affected-only` is a local composition/debugging option
that omits the common baseline and default type stage, not a CI selection mechanism or replacement
for feature acceptance. Add `--check-types` to retain types with that local option. CI
independently runs its fixed complete suites; a local feature command is not equivalent to full
CI.

### Refresh or prepare again

`--refresh` and `--refresh-inputs` recheck the selected Node and Pi versions, manifest and lock,
the installed dependency files and the runtime's parent directories.
Before replacing sources, refresh checks the paths it will remove or write in the prepared copy.
If a symbolic link or a directory junction redirects one of those paths, prepare a fresh copy.
Do not point the copy's `build/grammars` directory at the original checkout.

Refresh removes old sources, including deleted tests, before copying current files.
Each runtime owns its list of files. A failed replacement preparation cannot overwrite the previous runtime's list.
An interrupted refresh retains attempted additions for later cleanup.

The runner rejects that incomplete inventory before launching children; successful refresh
restores execution. Legacy unsealed descriptors retain byte-checked execution but cannot refresh
without one fresh preparation. Reports count dependency installations/copies and source copies.
Changed graph inputs require preparation again; changed native inputs require a new verified
helper.

Refresh does not relabel an old helper's provenance or regenerate a source-bound consumer archive
closure; after source changes, prepare that closure again before consumer execution. It requires a
sealed graph from the current preparer; older inputs need one fresh preparation.

### Local development target

The 2–3-minute end-to-end target applies to the **local feature loop only**, not full CI. It is a
guideline, not a timeout or pass condition; justified variation is acceptable. Include preparation
and prerequisite costs, distinguish owned-cache/source-refresh runs from cold setup, and report
longer required integrations rather than hiding them.

Do not run full compatibility acceptance for a local presentation-only edit. The
[structural catalogue](https://github.com/chpock/pi-tidy-ui/blob/main/scripts/test/catalog.mjs)
discovers executable membership; feature subdirectories select local groups, not source-impact CI
routes.

## What preparation records

Preparation owns dependency resolution, allowed public-network acquisition and native building. It
records source commit/tree identity, native-source `nativeTree`, exact Node executable/version,
selected Pi packages/lock, declared tools and required artifact hashes in `inputs.json`. It
materializes a test tree with its own dependency graph without changing repository
manifests/lockfiles or user installations.

Preparation uses owned npm/Cargo stores and clean configuration, not user credentials, proxies,
`.npmrc`, Cargo config or incidental caches. Unsupported Node engines fail preparation rather than
merely warning. Prepared source copies, including Cargo's working directory, live outside the
checkout and its ancestor configuration search; the original checkout is not rewritten.

`npm run test:prepare -- ...` invokes the same preparer. Its default output is
`.test-artifacts/harness/1.0.1` (or the selected Pi version); explicit separate outputs avoid
mixing host/runtime inputs.
For the broader native/Rust/shared/profile/consumer union, prepare the
[compiled grammar set, pinned Rust sysroot and shared host](inputs.md#rust-and-the-shared-host), then
[prepare the broader inputs](inputs.md#prepare-broader-inputs-then-execute).

## Multiple Node and Pi versions

Run the expanded Node/Pi matrix for host or runtime contract changes and for full compatibility or release acceptance.
For broad harness, compatibility or release changes, run the suites and version/platform matrices required by the affected contracts.
For each [complete CLI profile](ci.md#sdk-and-physical-cli-profiles), run `make test-shared` once in addition to the full CLI suite.
Neither `unit` nor `cli` runs these shared integration tests.
An ordinary feature edit does not require the full matrix.

Use separate output directories for each Node/Pi selection. To reuse the verified current-source
helper in a second host graph, set `PI_VERSION` to the exact alternate version recorded by CI (not
a tag/range):

```sh
node scripts/test/prepare.mjs --pi-version "$PI_VERSION" \
  --native-inputs /absolute/path/to/prepared-pi-1.0.1/inputs.json \
  --integration --archives --shared-host /absolute/path/to/ck-subc \
  --output /absolute/path/to/prepared-pi-alternate
export INPUTS=/absolute/path/to/prepared-pi-alternate/inputs.json
make check
make test
```

A → B → A controls detect cross-version contamination.
These examples select checks; they do not establish full compatibility.
Execution rejects a changed tested commit/tree. See [ordinary feature work](#ordinary-feature-work) for source-only refresh.

## Source identity and selected prerequisites

Preparation without native options supports types, product logic/SDK, smoke and affected
UI/card/fallback-logging groups. Requirements come from discovered structural categories, not
source-file impact or suite names alone. The complete `unit` union contains actual native and
installed-profile integration tests and therefore needs their inputs; use `product`, groups or a
feature command for local feature work.

With `--rust-root`, or when `--native-inputs` carries a Rust toolchain, prepare the
[compiled grammar set](inputs.md#rust-and-the-shared-host) first. The Pi test tree needs the ready set, not bat.
Occipital tests run there, not in the separately version-stamped build directory.
Source refresh and admission must use the same selection as preparation.
Pi-only checks and `--native-artifact` without a Rust toolchain need no bat checkout.

Every ordinary executed Occipital helper must match the tested commit and native source snapshot,
not just `--version`. There is no published-binary fallback. A cached artifact is usable only when
its recorded source and bytes still match.
