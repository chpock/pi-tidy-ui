# Provision optional inputs from a fresh clone

[Testing](../testing.md) · [Ordinary setup](prepare.md) · [Local limits](containment.md) · [Native integration](native.md)

## Which inputs are needed?

- For building and testing grammars: [pinned grammar sources](../occipital/grammar-maintenance.md#provision-and-check-a-checkout),
  Git, Node, the [pinned Rust tools](#rust-and-the-shared-host), and the host C/C++ compiler and linker.
- For building and testing Occipital: the prepared set, pinned Rust and the platform compiler and linker.
  Package staging also consumes the prepared grammar `NOTICE`. Neither stage uses personal Cargo configuration.

- For physical CLI tests: POSIX, declared Python 3 with PTY support and the prepared CLI.
  Use Bash for real job control. Python runs with `-I -S`, excluding environment, user and global site startup customizers.
  The offline scripted provider needs no model credentials.

- For actual native/owned-syntax CLI tests: a verified same-source Occipital artifact. Only
  selected shared tests additionally require an explicit Subconscious host executable. Only
  selected installed-profile tests require `--integration`. Neither prerequisite is imposed by
  unrelated footer/editor/card tests.

  Native launch fixtures follow the documented
  [Occipital executable modes](../occipital/runtime.md#executable-entry) and isolate process state
  with private working, HOME and XDG roots; the daemon has no `--config` argument.

Ordinary types/product/footer/editor preparation needs neither Rust nor a native/shared service.
If selecting another Node executable, `--node` selects that actual runtime;
`--tools /absolute/tools.json` may supply an absolute `npm` JavaScript CLI entry compatible with
it. No tool path or private tools map from a historical run is a prerequisite.

## Rust and the shared host

Two independent Cargo projects use the same Rust toolchain. Start at the repository root.
To supply the grammar files locally on a filesystem that supports the upstream names,
run `node crates/grammars/cli.mjs provision` once with network access to the missing repositories.
For an existing checkout, use `node crates/grammars/cli.mjs check` offline.
The check verifies sources; it does not generate the dump.

In CI, only the Linux grammar job needs those sources.
Native platform jobs download [the same run's two files](ci.md#producers-artifacts-and-caches) into `build/grammars/`.
Do not run `provision` or the grammar compiler on the receiving side.

To build Occipital or run the Rust gates, provision the pinned Rust **1.99.0** sysroot with
rustfmt/Clippy and the host C/C++ compiler/linker before execution. Tests that only execute an
admitted same-source helper do not need Rust. For example, using an
already provisioned explicit Rustup executable, install into fresh owned stores (not user
defaults):

```sh
TEST_ROOT=/absolute/new-test-input-root
mkdir -p "$TEST_ROOT"
export RUSTUP_HOME="$TEST_ROOT/rustup" CARGO_HOME="$TEST_ROOT/cargo"
/absolute/rustup toolchain install 1.99.0 --profile minimal --component rustfmt --component clippy
export RUST_ROOT=$(/absolute/rustup run 1.99.0 rustc --print sysroot)
export PATH="$RUST_ROOT/bin:$PATH"
```

For a local build of both projects, fetch the two locked graphs during network-enabled setup.
The grammar job needs only the first fetch; a platform job needs only the second.

```sh
cargo fetch --locked --manifest-path crates/grammars/Cargo.toml &&
  cargo fetch --locked --manifest-path crates/occipital/Cargo.toml
```

When preparing the test tree locally, supply the ready files first:

```sh
make grammars
```

### Provision the shared host

For Linux x64 shared integration, use the pinned CI asset during preparation only.
Choose an absolute `TEST_ROOT` under your control. Download before testing, never at runtime:

```sh
mkdir -p "$TEST_ROOT/shared-host"
curl --fail --location --output "$TEST_ROOT/shared-host/host.zip" \
  https://github.com/cortexkit/subconscious/releases/download/subc-core-v0.20.83/ck-subc-linux-x64.zip
printf '%s  %s\n' c905fd8c5eba045c38fb61dd0c6c0ffc8254ae2cb0be50ef1017cde5470e62c4 \
  "$TEST_ROOT/shared-host/host.zip" | sha256sum --check
unzip -j "$TEST_ROOT/shared-host/host.zip" ck-subc -d "$TEST_ROOT/shared-host"
chmod 700 "$TEST_ROOT/shared-host/ck-subc"
# Supply --shared-host "$TEST_ROOT/shared-host/ck-subc" to preparation.
```

Shared fixtures explicitly set `port: 0` in their private `subc.jsonc`, in addition to private
HOME/config/runtime/discovery roots. The pinned host
[supports OS-assigned loopback ports and publishes the actual bound port](https://github.com/cortexkit/subconscious/blob/subc-core-v0.20.83/crates/subc-daemon/src/bootstrap.rs#L1438-L1501);
no find-free-port probe, retry or cross-run lock is needed.

The simultaneous real-host control `tests/integration/shared/syntax/shared-host-isolation.test.mjs`
verifies distinct published ports, independent helper processes and real traffic while both hosts
remain live. Leaving the production default port implicit makes otherwise-private fixtures collide
during parallel file execution.

All private Subconscious test-host launchers use
[`sharedHostEnv`](https://github.com/chpock/pi-tidy-ui/blob/main/tests/fixtures/native/shared-host-environment.mjs),
which composes the existing sanitized `childEnv` with `SUBC_CGROUP_PLACEMENT=disabled` and
**`TOKIO_WORKER_THREADS=2`**. This keeps hosts and managed helpers in the launcher's cgroup
and avoids multiplying CPU-count-sized async worker pools when independent files run concurrently.

[Tokio's worker setting](https://docs.rs/tokio/1.52.3/tokio/runtime/struct.Builder.html#method.worker_threads)
otherwise defaults to available cores; the fixture does not pin CPUs or change ordinary
Node/Cargo, Occipital's existing worker/actor policy, production/user host settings or benchmark
conditions.

Shared integration therefore certifies the real host with two Tokio async workers, not its
CPU-derived default pool size. Required concurrent hosts, physical jobs and peer progress remain real.
The environment regression checks polluted callers and an actual child, including that ordinary
child environments do not acquire this host-only policy.

This recipe provisions Linux x64 only. Other platforms require their own explicitly verified host input.

## Installed profiles and consumers

`--integration` installs the audited `tests/fixtures/integration-profile/{package.json,package-lock.json}`.
`--archives` prepares the [current-source consumer closure](delivery.md#current-source-consumer-and-external-delivery).
Missing prerequisites fail before cases, never become successful skips.

## Prepare broader inputs, then execute

```sh
node scripts/test/prepare.mjs --pi-version 1.0.1 \
  --rust-root /absolute/path/to/rust-1.99.0 --build-native \
  --integration --archives --shared-host /absolute/path/to/ck-subc \
  --output /absolute/path/to/prepared-pi-1.0.1 \
  --run-root /absolute/path/to/runtime-parent

export INPUTS=/absolute/path/to/prepared-pi-1.0.1/inputs.json
make check
make test
make test-release
make check-native
```

## Preparation options

**Preparation option — meaning:**

- **`--node ABSOLUTE_EXECUTABLE`**: Record and use that actual Node executable/version, including
  children

- **`--tools FILE`**: JSON of explicit absolute prerequisite tool paths, including the npm CLI
  JavaScript entry when needed

- **`--offline --npm-cache DIRECTORY`**: Use explicitly supplied npm content cache, with no public
  dependency fetch; non-baseline offline preparation also requires its previously resolved exact
  manifest/lock in the output directory

- **`--registry-inputs INPUTS_JSON`**: Reuse a prepared consumer closure only after matching its
  source snapshot, selected host/runtime and archive/document/lock integrity; required for offline
  `--archives`

- **`--native-inputs INPUTS_JSON`**: Reuse a recorded helper only after matching the tested commit,
  `nativeTree`, size and digest.
  If the descriptor supplies Rust, the new test tree also needs the prepared grammar set.
  Without Rust, the original checkout must still be clean for the staged binary's commit,
  including the revision recorded for `vendor/bat`.

- **`--native-artifact DIRECTORY`**: Admit a staged current-commit CI artifact.
  The artifact does not include a copy of the producer's source tree.
  Testing a staged binary alone requires neither a bat checkout nor a separate grammar dump.
  If you also select Rust, preparation checks the local dump against the recipe before recording it as a build input.
  A clean Git status cannot establish that match: Git ignores `build/grammars/`.
  Modified local native sources require a new `--build-native` instead.

- **`--rust-root SYSROOT --build-native`**: Stamp the selected daemon version in a disposable native source tree,
  fetch locked dependencies there during preparation, then build offline with the pinned compiler.
  Choose a Rust installation whose resolved directory name does not contain the `PATH` separator
  (`:` on POSIX or `;` on Windows). Otherwise Rust's `bin` would be split into multiple search paths.

- **`--rust-environment FILE`**: On Windows, supply a JSON object with build-only MSVC settings
  (`PATH`, `INCLUDE`, `LIB`, `LIBPATH`).
  For `--build-native` and local Rust suites, executable lookup starts in the pinned Rust `bin`,
  then uses any compiler directories, then the prepared tools.
  The caller's `PATH` is not a fallback. The Windows application build consumes the prepared dump;
  it does not require Git to apply upstream grammar patches.

- **`--cargo-cache DIRECTORY`**: Copy declared Cargo registry/Git artifacts into the owned Cargo
  home, not user configuration

- **`--integration`**: Prepare the locked, audited third-party profile for full terminal coverage

- **`--archives`**: Prepare the integrity-checked transitive npm archive closure for the local
  consumer fixture

- **`--shared-host EXECUTABLE`**: Record the explicit isolated shared host and its hash

- **`--run-root DIRECTORY`**: Parent for disposable execution roots; must be outside the tested
  checkout, with no ancestor `.git` or `.cargo/config[.toml]` (default is the fixed system
  temporary parent, not inherited TMPDIR/HOME)

Windows consumer CI explicitly supplies `--run-root "$RUNNER_TEMP"`: owned runtime/source/consumer
trees use the declared runner storage, not inherited TEMP/TMP or a hardcoded drive. Native
compilation keeps its established path policy. Neutral Git/Cargo ancestry checks apply to both.
The execution environment deliberately keeps `UV_THREADPOOL_SIZE=4`: controlled 4/16-thread
comparisons did not establish a consistent cross-platform benefit or remove the Windows unpack
bottleneck, so higher concurrency is not assumed to improve these workloads.

## Pi-free native-build inputs

Native-build controls use a **separate Pi-free descriptor**, not `prepare.mjs`'s general Pi
inputs.
Preparation, the runner, its bootstrap and producer-side Cargo diagnostics live in
`scripts/test/native-build/`.
Prepare the [compiled dump](#rust-and-the-shared-host) before creating this snapshot.
It is a Rust build input; the companion `NOTICE` is for packaging, not the compiler.

```sh
node scripts/test/native-build/prepare-native.mjs --rust-root /absolute/path/to/rust-1.99.0 \
  --output /absolute/path/to/native-build-inputs
make test-rust-harness INPUTS=/absolute/path/to/native-build-inputs/inputs.json
```

`native-harness.mjs` uses the existing `prepare-native.mjs` descriptor (schema 1 / kind
`native-build`) and Node's test runner for all `.test.ts` / `.test.mjs` files under
`tests/native-build/`. It verifies the selected Node, pinned Rust and unstamped source snapshot
without installing Pi.

Its real `checkCargoAncestry` control proves that a poisoned ancestor config is effective in the
positive control but absent from the neutral materialization. Producers run this suite once
**before stamping**, separately from Occipital tests and later artifact admission. Node
consumers run no native-build controls and provision neither Rust nor MSVC.

The grammar registration test uses a disposable Git index with a staged `vendor/bat` gitlink.
It does not fetch or check out bat or run the grammar compiler.
It first proves that Git rejects the caller's malformed global configuration, then runs the checkout CLI.
Windows runs the CLI unchanged. On POSIX, a child process supplies the Windows spelling of Node's null device
and puts invalid configuration at that filename. This catches accidental use of the device name as a Git path;
only the Windows producer exercises Git for Windows.

## Installed-extension profile and limits

The integration test reads the audited manifest/lock in `tests/fixtures/integration-profile/`
through `integration-profile.mjs` and requires `--integration` preparation. A missing or
mismatched package is a setup failure, not a skip; the developer's installed extensions do not
select coverage.

Its sanitized environment and temporary configuration preserve real registration while disabling
networked/secondary model work and unrelated background services. Fresh HOME is required as well
as the isolated agent directory because some packages read `homedir()` directly.

In that profile, local task tools have real execution/renderer coverage. Agent, web, ask and Magic
Context integrations have registration-only coverage; registration does not prove their renderer
ran. AFT is excluded because startup schedules auto-build/refresh/warmup work; keep-awake is
excluded because it starts an OS sleep inhibitor.

The test runs `TaskCreate` and `TaskList` first in stock Pi and then with pi-tidy-ui.
It records the original session file before changing the card view or turning appearance off.
Stock Pi then reopens that same file in the same workspace.
The test compares the restored task messages and native rendering, and checks the original file
byte for byte through shutdown, not just the copy in the test artifacts.
For this profile only, the driver records Pi's session path, workspace and reason at `session_shutdown`.
After each terminal closes, the test requires one `quit` record with the expected path and workspace.
The replay journal must contain no new tool calls, results, model requests, provider errors or
blocked calls, including events recorded after the last screen capture.

Deterministic AFT-shaped diff/diagnostic/exit metadata tests do not execute installed AFT or
subscribe to its LSP.

No full user-runtime compatibility guarantee is made. Graphical Kitty/iTerm2 image display, all
host/parser/terminal versions, identical OpenCode Tree-sitter grammars or literal screenshots,
arbitrary competing private-method hooks and whole-process heap/latency distributions are not
established by this harness.
