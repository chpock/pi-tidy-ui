# Make shortcuts

[Testing](../testing.md) · [Prepare inputs](prepare.md) · [Local limits](containment.md)

## Local checks

Use GNU Make with a POSIX shell. `make` prints help only.
After [preparation](prepare.md#ordinary-feature-work), export the absolute `INPUTS` path once per shell
or pass `INPUTS=...` to each test target. Targets neither prepare missing inputs nor discover helpers.
Use the runner directly for [group/layer filters](selection.md#focused-runs) or
[network isolation](harness.md#sanitized-process-trees-and-network-isolation); Make cannot pass those options.

| `make` target | Scope |
|---|---|
| `deps PI_VERSION=1.0.1 PREPARE_OUTPUT=...` | Exact Pi graph, no implicit native build |
| `check` | Strict selected-host TypeScript |
| `test-focus TEST_FILES=... TEST_PATTERN=...` | Comma-separated unique basenames or structural paths; optional regex; GC and truecolor retained |
| `test-feature FEATURES=footer` | Refresh, types, product baseline, physical smoke, affected Node and CLI checks |
| `test-product` | Product baseline without native, shared or profile inputs |
| `test` or `test-gc` | Same unit/SDK suite with mandatory GC, same-source helper and locked profile |
| `test-terminal` | Main physical CLI/replay subset; locked profile required |
| `test-syntax` | Native/shared and other syntax CLI entries; helper and shared host required |
| `test-native` | Real same-source helper |
| `check-native` | Offline Rust formatting, then strict all-targets Clippy for the workspace and the [grammar compiler](native.md#native-suites-and-inputs) |
| `test-rust` | Offline workspace tests and doctests, then a separate run with the [grammar compiler](native.md#native-suites-and-inputs) enabled |
| `test-rust-harness` | Native-build discovery and real Cargo ancestry/isolation; [separate descriptor](inputs.md#pi-free-native-build-inputs) |
| `test-release` | Inert packaging and release regressions |
| `test-installed` | Same-source consumer with prepared archives and fixture-local registry/download |
| `test-published RELEASE_REF=refs/tags/pi-tidy-ui-vVERSION` | Explicit external verification for extension releases only |
| `pack-check` | Development npm archive dry run, no publication |

Consumers install in disposable projects. For [file concurrency](selection.md#file-concurrency),
ordinary test, feature, focus, product, native, CLI and release targets accept `JOBS=N`;
fixed type, Rust and consumer targets reject it. Make's `-j` does not bound the runner's pool.

## Build, install or inspect the development helper

- `make dev-check`: inspect the installed helper and source fingerprint with Node, without Cargo.
- `make native-build RUST_ROOT=... CARGO_HOME=...`: compile only, leaving the installation and record untouched.
- `make build RUST_ROOT=... CARGO_HOME=...`: build and install from current native sources **only with explicit approval**.

Before building, [provision the grammar sources](../occipital/grammar-maintenance.md#provision-and-check-a-checkout).
Make and `dev-check` use the same selected files from `vendor/bat/`, never an unrestricted walk of that submodule.
Changing a selected definition changes the native source fingerprint; changing an unrelated bat benchmark does not.

Neutral native snapshots and `nativeTree` also cover the Rust workspace, pinned Cargo/toolchain/config
files and shared `protocol/` inputs. The protocol JSON vectors are compiled into Rust tests with
`include_str!`; they must survive GNU/Make snapshot creation and changes to them invalidate native
input provenance even when `.rs` files are unchanged.

This does not add Pi or `node_modules` to native inputs. Repository JSON uses
`*.json text eol=lf`: Git retains text diffs while every checkout preserves the LF bytes required
by raw-hashed protocol-vector fixtures.

The extension has no TypeScript bundling step. Both build targets use offline locked Cargo, the
pinned `RUST_ROOT` sysroot, and an owned prefilled `CARGO_HOME` without user config. They do not
stamp a release, download inputs, install tools, or start Pi. `CARGO_TARGET_DIR` selects the Cargo
output directory and `RUST_TARGET` an explicit target triple.

`make build` must be able to execute the resulting helper locally; use `make native-build` for a
target that cannot run on the build host. Native calibration examples are not implicit
prerequisites.

The colocated `occipital` (`occipital.exe` on Windows) is a live input for every Pi loading that
checkout. Get explicit approval to install it or reload user Pi sessions. Install only with
`make build`; test and CI binaries, including `--build-native` output, belong in isolated
runtimes. Conversely, the installed development helper is not test provenance.

`make build` checks the new helper's `--version` is `occipital 0.0.0` and the checkout's native
inputs still match the compiled snapshot. It replaces the binary by rename, without writing to the
old executable inode. It then renames the Git-ignored `.occipital-build.json` into place with the
native snapshot fingerprint and SHA-256 of the installed bytes.

A failed build or validation leaves the old installation intact. If the record update fails after
replacement, rerun `make build`; a mismatched record cannot certify the new bytes. Use one build
at a time per checkout and Cargo output directory. If the platform refuses to replace a running
executable, the install fails rather than overwriting it in place.

`make dev-check` distinguishes a missing helper, missing or invalid record, changed binary and
changed native sources. It runs neither Cargo nor the helper and does not touch Pi. A
TypeScript-only edit does not invalidate the native fingerprint. A successful check describes the
file on disk, not a helper already running: reload or restart Pi to use the new file.

An older installation without a build record needs one `make build` to establish it. The record
detects accidental changes; it is not a signature or a reproducible-build guarantee.

## Focused checks

```sh
export INPUTS=/absolute/path/to/prepared/inputs.json
make check
make test-focus TEST_FILES=product/tool-adapters/aft/bash/result-service.sdk.test.ts TEST_PATTERN='^bash timeout'
make test-focus TEST_FILES=syntax-work.test.ts,syntax-host-presentation.test.ts,syntax-host-work.test.ts
make test-release
```

See [syntax host SDK suites](host.md#syntax-host-sdk-suites) for the two host test scopes.

## Validate Make and the development install

`tests/harness/delivery/makefile.test.ts` executes the actual Makefile and GNU wrapper in
disposable trees with inert executors. It covers arguments, phase order, failure propagation, ABI
decisions, development install rejection, preservation of the previous executable inode, failed
record publication and read-only freshness checks.

For changes to the development install path, also run `make build` and `make dev-check` with real
pinned tools in a disposable checkout and verify v4 `describe` and SOURCE over stdio there. The
live checkout helper is not a test target. POSIX/GNU Make applicability is reported separately;
platform inapplicability is not missing-input acceptance. `NODE`/`NPM` select existing
executables, not runtime installers.
