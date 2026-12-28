# Make shortcuts

[Testing](../testing.md) · [Prepare inputs](prepare.md) · [Local limits](containment.md)

## Local checks

Use GNU Make with a POSIX shell. `make` prints help only.
For the prepared test harness, [prepare the inputs](prepare.md#ordinary-feature-work) and export the absolute `INPUTS`
path once per shell or pass `INPUTS=...` to each test target. The harness does not discover helpers or fetch missing inputs.
`grammars` and `test-grammars` use [the pinned tools, dependencies and sources](inputs.md#rust-and-the-shared-host), not `INPUTS`.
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
| `test-shared` | Node integration with Occipital and Subconscious, without a Pi terminal |
| `test-syntax` | Physical Pi tests for native, shared and other syntax scenarios; helper and shared host required |
| `test-native` | Real same-source helper |
| `grammars` | Prepare the linked set and its notices in `build/grammars/` without building Occipital |
| `test-grammars` | Formatting, [compiler and grammar-set tests](../occipital/grammar-maintenance.md#test-the-compiler-separately) and strict Clippy for `grammars` |
| `check-native` | Offline Occipital formatting and strict all-targets Clippy |
| `test-rust` | Offline Occipital tests and doctests using the [prepared dump](native.md#native-suites-and-inputs) |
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

Before a local build, [provision the grammar sources](../occipital/grammar-maintenance.md#provision-and-check-a-checkout)
and [prepare the tools and dependencies](inputs.md#rust-and-the-shared-host).
The compiler in `crates/grammars/` and the helper in `crates/occipital/` have separate lockfiles.
Run `make grammars` to prepare only the shared files, or use `make native-build` or `make build` to let Make do it first.

Make reuses the pair when the [grammar input fingerprint](../occipital/grammar-maintenance.md#why-the-build-copies-selected-files)
matches, `build/grammars/grammars.dump` matches the recipe and `build/grammars/NOTICE` is not empty.
It compares input paths and contents, not timestamps. Editing only Occipital does not run the grammar compiler.
Missing or inconsistent sources stop the build. A missing output or an empty `NOTICE` triggers regeneration.
If the inputs match but the dump differs from the recipe, Make stops rather than overwriting it.
Move the suspect dump aside for diagnosis and run `make grammars` again.

The isolated application build takes the ready set instead of `vendor/bat/`.
The native snapshot also includes the pinned toolchain and Cargo settings and the shared `protocol/` inputs.
The Rust tests embed the JSON vectors with `include_str!`. Changing a vector changes the source fingerprint
even if the Rust files are unchanged.

This does not add Pi or `node_modules` to native inputs. Repository JSON uses
`*.json text eol=lf`: Git retains text diffs while every checkout preserves the LF bytes required
by raw-hashed protocol-vector fixtures.

The extension has no TypeScript bundling step. Both build targets use offline locked Cargo, the
pinned `RUST_ROOT` sysroot, and an owned prefilled `CARGO_HOME` without user config. They do not
stamp a release, download inputs, install tools, or start Pi.
`CARGO_TARGET_DIR` selects the Cargo output directory. Make keeps the grammar compiler's build products
in its `grammars/` subdirectory, separate from the files it delivers in `build/grammars/`.
`RUST_TARGET` selects the application target. The grammar compiler always runs on the build host.

`make build` must be able to execute the resulting helper locally; use `make native-build` for a
target that cannot run on the build host. Native calibration examples are not implicit
prerequisites.

The colocated `occipital` (`occipital.exe` on Windows) is a live input for every Pi loading that
checkout. Get explicit approval to install it or reload user Pi sessions. Install only with
`make build`; test and CI binaries, including `--build-native` output, belong in isolated
runtimes. Conversely, the installed development helper is not test provenance.

`make build` checks that the new helper reports `occipital 0.0.0` and that the inputs still match the build.
It replaces the binary by rename, without writing to the old executable inode.
It then renames the Git-ignored `.occipital-build.json` into place.
The record contains the SHA-256 of the installed bytes and two fingerprints: one for the application snapshot
and one for the inputs used to produce the grammar set.

A failed build or validation leaves the old installation intact. If the record update fails after
replacement, rerun `make build`; a mismatched record cannot certify the new bytes. Use one build
at a time per checkout and Cargo output directory. If the platform refuses to replace a running
executable, the install fails rather than overwriting it in place.

`make dev-check` distinguishes a missing helper, a missing or invalid record, changed binary bytes and changed inputs.
It recomputes both input fingerprints. Editing the grammar compiler can invalidate the installation even when
the next compilation produces the same dump. Running `make grammars` cannot certify a new installation.
Deleting only `build/grammars/NOTICE` or `.inputs.sha256` makes the next build regenerate the pair,
but does not change the installed helper's source inputs.
The check never runs Cargo or the helper, fetches inputs, writes build state or touches Pi.
A TypeScript-only edit does not invalidate the native fingerprint.
A successful check describes the file on disk, not a helper already running. Reload or restart Pi to use the new file.

An older installation without both fingerprints needs one `make build` to establish them.
The record detects accidental changes; it is not a signature or a reproducible-build guarantee.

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
