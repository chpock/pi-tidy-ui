# Make shortcuts

[Testing](../testing.md) · [Prepare inputs](prepare.md) · [Local limits](containment.md)

Use GNU Make with a POSIX shell for local checks. `make` prints help only.
After [preparation](prepare.md#ordinary-feature-work), export the absolute `INPUTS` path once per shell
or pass it on the command line. Test targets do not prepare missing inputs or discover helpers.
The consumer checks install packages in disposable projects to verify installation.
Use the runner directly for [group and layer filters](selection.md#test-selection-and-cadence)
or [network isolation](harness.md#sanitized-process-trees-and-network-isolation); Make cannot pass those options.

Optional `JOBS=N` forwards the same file bound for ordinary
test/feature/focus/product/native/CLI/release targets; fixed type/Rust/consumer targets reject it
instead of silently ignoring it. GNU Make's own `-j` is not a substitute for the runner's single
bounded file pool.

**Target — scope:**

- **`make deps PI_VERSION=1.0.1 PREPARE_OUTPUT=...`**: Prepare exact host dependencies; no
  implicit native build

- **`make build RUST_ROOT=... CARGO_HOME=...`**: Build and install the development helper from
  current native sources

- **`make native-build RUST_ROOT=... CARGO_HOME=...`**: Compile only; leave the installed checkout
  helper and its build record alone

- **`make dev-check`**: Read-only check of the installed helper and native source fingerprint;
  requires Node, not Cargo

- **`make check INPUTS=...`**: Strict selected-host TypeScript

- **`make check-native INPUTS=...`**: Offline Rust fmt, then strict all-targets Clippy

- **`make test INPUTS=...`, `make test-gc INPUTS=...`**: Same unit/SDK suite with mandatory GC,
  same-source native inputs and the locked integration profile

- **`make test-focus INPUTS=... TEST_FILES=... TEST_PATTERN=...`**: Local comma-separated unique
  basenames or structural paths and optional regex; GC/truecolor retained

- **`make test-feature INPUTS=... FEATURES=footer`**: Refresh sources, check types, then run the
  common baseline and affected Node and physical CLI checks

- **`make test-product INPUTS=...`**: Product baseline without native, shared or profile inputs

- **`make test-rust INPUTS=...`**: Offline workspace tests and doctests

- **`make test-rust-harness INPUTS=...`**: Native-build discovery including real Cargo
  ancestry/isolation; requires the [separate native-build descriptor](inputs.md#pi-free-native-build-inputs)

- **`make test-native INPUTS=...`**: Real same-source helper controls

- **`make test-syntax INPUTS=...`**: Native/shared and other syntax CLI entries; requires the
  prepared helper and shared host

- **`make test-terminal INPUTS=...`**: Main physical CLI/replay subset; required locked
  integration profile

- **`make test-release INPUTS=...`**: Inert packaging/release regressions

- **`make test-installed INPUTS=...`**: Same-source clean consumer with prepared archives and
  fixture-local registry/download

- **`make test-published INPUTS=... RELEASE_REF=refs/tags/pi-tidy-ui-vVERSION`**: Explicit
  external published-delivery verification, extension releases only

- **`make pack-check`**: Development-package dry run, no publication

## Build, install or inspect the development helper

Neutral native snapshots and `nativeTree` cover the Rust workspace, pinned Cargo/toolchain/config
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

`tests/harness/delivery/makefile.test.ts` executes the actual Makefile and GNU wrapper in
disposable trees with inert executors. It covers arguments, phase order, failure propagation, ABI
decisions, development install rejection, preservation of the previous executable inode, failed
record publication and read-only freshness checks.

For changes to the development install path, also run `make build` and `make dev-check` with real
pinned tools in a disposable checkout and verify v4 `describe` and SOURCE over stdio there. The
live checkout helper is not a test target. POSIX/GNU Make applicability is reported separately;
platform inapplicability is not missing-input acceptance. `NODE`/`NPM` select existing
executables, not runtime installers.
