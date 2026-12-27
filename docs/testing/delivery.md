# Release and platform validation

[Testing](../testing.md) · [Provision inputs](inputs.md) · [Fixed CI](ci.md) · [Release policy](../releases.md)

## Supported platforms

Current [platform support](../releases.md#supported-platforms) is GNU Linux x64/ARM64, macOS
x64/ARM64 and Windows x64. **Windows ARM64 is temporarily unsupported for the entire extension**
because of disproportionate verification cost. Windows ARM64 stays in the central platform
catalogue but is disabled unless repository Actions variable `CI_WINDOWS_ARM64=true`; enabling
that platform or citing a historical pass does not establish restored support.

## Inert release gates and GNU ABI checks

Packaging-policy tests use inert fixtures; they do not execute an actual delivered helper or
authorize publication. Real ABI/protocol/consumer gates and exact public-release admission remain
separate. Use the [release contract](../releases.md) for immutable artifacts, enabled platforms,
source/tag authority and mandatory workflow joins.

```sh
export INPUTS=/absolute/path/to/prepared/inputs.json
make check
make test-release
make check-native
node scripts/release/version.mjs --resolve refs/tags/occipital-v0.1.0
```

For GNU baseline validation, [prepare the compiled grammar files](inputs.md#rust-and-the-shared-host),
the pinned Rust sysroot (rustfmt/Clippy included), official Node 22.19.0 and locked Occipital dependencies in an owned Cargo home.
Use Docker on the corresponding native Linux architecture.
The container uses the prepared set and cannot fetch missing inputs.
After preparation:

```sh
RUST_ROOT=/absolute/path/to/rust-1.99.0 \
CARGO_HOME=/absolute/path/to/prepared/cargo-home \
NODE=/absolute/path/to/node-22.19.0/bin/node \
bash scripts/release/linux-gnu.sh x86_64-unknown-linux-gnu
# On a native ARM64 host, use aarch64-unknown-linux-gnu.
```

The wrapper checks native architecture and glibc and owns the image, cache and SDK mounts.
Image creation may need networking; execution uses `--network=none`.
The internal `_gnu-native` target runs formatting, tests, the allocator check, strict lint,
the locked release build and ABI admission with offline Cargo.
This gate tests Occipital. Run the [compiler checks](native.md#native-suites-and-inputs) where the set is generated.
Make puts the verified source snapshot and the writable temporary directory next to each other.

Actual-helper smoke follows separate exact-artifact staging/preparation before consumers;
`_gnu-native` is not a standalone host-baseline check or that smoke. Honor
`CARGO_HOME`/`CARGO_TARGET_DIR` and use isolated output. The diagnostic `engine_probe` returns
unavailable allocator data as `null` before glibc 2.33; this gate runs no calibration mode.

Keep both independent optional/non-optional npm consumer installs and exact same-source bytes.
Lock/dry-run closure preparation does not establish actual installability. Test zero optional
bootstrap downloads, one cold fixture download, zero warm HTTP, UTF-8/incremental work and real
process reaping.

Public registry/GitHub verification requires its explicit extension-release authority and network
profile; it is not hermetic coverage or fallback for missing current-source inputs. Linux
enforcement controls do not establish equivalent OS-level egress enforcement elsewhere.

## Verify native notice delivery

Check the [reviewed inputs](../releases.md#notice-inventory-and-authority) where each document is generated.
Inert tests exercise the archive format, not which sources the real build selected.

To inspect the grammar inventory locally, use the [provisioned sources](../occipital/grammar-maintenance.md#provision-and-check-a-checkout)
and [prepared tools](../occipital/grammar-maintenance.md#prepare-the-maintenance-tools).
Run from the checkout root in a POSIX shell:

```sh
WORK=$(mktemp -d) &&
  cargo metadata --frozen --format-version 1 --manifest-path crates/grammars/Cargo.toml > "$WORK/metadata.json" &&
  node scripts/release/native-notices.mjs "$WORK/metadata.json" "$WORK/notices"
```

Inspect `$WORK/notices/NOTICE` and `$WORK/notices/notice-sources.json` only after a successful exit.
The metadata names files in the local checkout and Cargo store. Neither JSON file belongs in the grammar artifact.

1. For each project, match the source report to that project's locked inventory and original files.
   Check the package, version, logical path, source and digest of every entry in order.
   The grammar job does this while it still has the upstream files.
   For example, `syntaxes/01_Packages/Rust/LICENSE.txt` must come from that path under `assets/` at the pinned bat revision.
   Compare each `===== name version: path =====` heading and its text to the corresponding source record.
   Use `/` in logical paths on every platform. Keep separate paths even when their texts match.
   Check the full list in both directions, not a fixed total.
   Each section adds one LF before its heading and one after its payload.
   Remove only those framing bytes. Trimming can hide a CRLF change or a missing final newline.
2. The platform's `notices/notice-sources.json` covers Occipital's own dependency graph.
   It is not a list of every section in the packaged document.
   Packaging uses the same-run grammar `NOTICE` as supplied.
   It does not fetch those sources, generate their notices again or authenticate the downloaded text.
3. When changing the packaging step, test with two known inventories.
   Keep the grammar document intact and add every application section that does not already occur in full.
   Include a case with the same heading but a longer payload: a matching prefix is not a duplicate.
   Compare the final combined document byte for byte with `assets/NOTICE` and `packages/<target>/NOTICE`.
   The common release `NOTICE` must group byte-identical inventories once under their target names
   and preserve every distinct inventory. A platform package carries its own document, not the common one.
4. Before publication, run `npm pack --offline --ignore-scripts` on the producer's actual `packages/<target>`
   directory from a fresh temporary directory outside the checkout. Require one regular `package/NOTICE` member.
   On the matching platform, install that exact tarball in a disposable project with `npm install --offline --ignore-scripts`.
   Compare the member bytes with the staged platform file and the installed native package's `NOTICE`.
   Reject omissions or substitutions even if the archive integrity and every remaining record agree.

Stop before publication if any comparison fails. Rebuild from corrected inputs rather than editing a staged archive.
The current-source consumer suite below packages the real executable with a test-only notice.
It cannot verify the producer's notice bytes.

## Current-source consumer and external delivery

`test:installed-native` / `--suite consumer` is the ordinary clean-consumer interface. Prepare
`--archives` plus the verified current-source native input first. Its required contract is real
npm installation from integrity-checked prepared archives through a fixture-local
registry/download server, in consumers outside checkout ancestry.

Each installed consumer imports the package from a separate process working directory containing
spaces and a non-ASCII character, outside both checkout and package roots; cleanup restores the
original cwd. The fixture imports the actual package entry, including its card construction,
palette and paid-read dependencies, and verifies package-owned bootstrap and palette files resolve
from their installed module location rather than the process cwd.

Both the optional native npm payload and the raw download endpoint must contain the **same verified executable bytes**.
For a staged CI artifact, check the commit, target, declared size and digest before recording the consumer's own `nativeTree`.
The installed consumer needs the staged executable, not a copy of the upstream sources or a separate grammar artifact.
Reusing a prepared helper still requires its recorded source fingerprint to match the selected local inputs.
Public release selection or fetching missing transitive packages during this lane violates the ordinary-test boundary.

Online consumer preparation acquires the lock with `npm install --package-lock-only`, then
captures independent graph/peer preflight with a fresh-cache `npm ci --dry-run`. All final lock
archives, including omitted/nonhost optional entries, are still integrity-checked inputs.
Lock-only/dry-run success is not installation acceptance: actual extraction, import, native
behavior and completeness are proved by the mandatory fresh consumers below.

Bundled/shrinkwrapped dependencies may still require npm extraction during acquisition; no new
graph exclusion or public-fetch fallback is permitted. Offline **closure preparation** replays
both frozen locks with `npm ci --dry-run`, without materializing consumer `node_modules`. It
validates the unchanged graph and complete archive closure, not installation.

Zero preflight unpack work is a fixed-graph control, not a universal npm guarantee for arbitrary
graphs. The fixture then performs two independent actual `npm ci` installs (with and without
optional packages); extraction/import and the native cold/warm/incremental counter controls remain
mandatory acceptance.

Retain both consumers: optional dependencies install automatically with zero bootstrap downloads;
`--omit=optional` excludes native payload and shared SDK, requires real SDK import failure, one
exact cold fixture-native download and zero warm HTTP. Normal bootstrap must prove compiled
version, UTF-8 colors, three incremental SOURCE dispatches with STYLE work recorded separately,
unchanged committed-prefix work, no repeated warm SOURCE or STYLE work, retention/timer cleanup
and process reaping.

A local registry is not proof of public npm publication; source/hash admission is not a substitute
for actually running these controls.

`test:installed-native:published` /
`--suite published-consumer --release-ref refs/tags/pi-tidy-ui-vVERSION` preserves genuinely
networked public npm/GitHub delivery verification separately. The tag must identify the tested
commit. It uses the public release of the nearest reachable Occipital tag and its exact native npm
family, with the corresponding public cold download/warm-cache controls.

An incomplete selected release fails; selection never searches backward for a completed older
release. CI runs it **only on extension push tags**, never ordinary main/PR, Occipital releases,
nightly compatibility or manual dispatch merely pointing at a tag, and is not hermetic acceptance.
See [release workflows](../releases.md#workflow-relationship).

GNU CI builds offline in glibc 2.28 from a verified neutral source copy, stamps only that copy,
stages the exact current executable separately, and verifies the original checkout is unchanged
before admitting that staged artifact for actual-helper smoke and the current consumer on each
Node runtime.

`scripts/release/installed-linux-gnu.sh` takes explicit target, suite, preparation directory and
artifact directory. Linked worktrees additionally mount their exact Git common directory
read-only, so source/tag authority does not depend on an inaccessible host path. Ordinary clone
metadata remains inside the checkout mount; `native`/`consumer` run with Docker `--network=none`,
while `published-consumer` requires the extension release ref and deliberately allows public
networking.

The image's Git and Node runtime prerequisites are not new Occipital runtime dependencies.
Container execution proves neither an older kernel nor macOS/Windows behavior.

Npm diagnostics retain only the safe projection in
`.test-artifacts/installed-preparation-*/npm.json` and consumer `fixture.json`: known progress
stages, acquisition/preflight/standard mode enums, numeric HTTP status/duration, cache enums,
allowlisted timers, aggregate unpack counts/durations, numeric I/O-pool size, temporary drive
letter and child exit/signal fields.

Consumer preparation also emits fixed-name numeric phase durations and archive-record counts. Host
and GNU collectors retain these preparation reports even before `inputs.json` exists and installed
reports from the actual tested source root, not the SDK tree. Raw logs/timing files remain in
owned temporary directories and are removed; commands, URLs, package/path identifiers,
environment, stdout/stderr and opaque error text are not copied to CI artifacts.

Empty log/timing lists mean unavailable data, not acceptance. Overlapping `reify:unpack` durations
include fetching and are not wall time; cache messages or HTTP 200 alone do not prove saved work.
Prepared npm cache reuse never replaces a fresh consumer or cold/warm native assertions. Native
consumer CI steps allow fifteen minutes per Node; npm commands have their own five-minute bound.

Archive preparation also logs fixed numeric cache-hit/miss, request, byte and tar-command counters
and cache/fetch/tar durations; these distinguish saved work from timing variation.

## macOS producer caches

macOS producers log a logical-file/byte breakdown of the restored Cargo registry and target
directories without following symlinks. `targetWorkspaceNamed` is explicitly only the
Occipital-named subset, not every workspace integration-test binary; category totals are disjoint,
and logical bytes are not compressed-cache size or physical disk usage.

Existing Cargo commands additionally emit fixed phase durations, workspace/dependency
compile-notice counts and exit/signal fields. These summaries contain no paths or compiler
diagnostic text; ordinary compiler stderr remains visible without filtering. Cargo fingerprint
tracing and host-process snapshots are not enabled.

These diagnostics do not change compilation flags, source paths, test selection or artifact
admission. Rust children on macOS additionally receive only the pinned toolchain's `lib` directory
in `DYLD_FALLBACK_LIBRARY_PATH`, and the owned tool PATH declares `xcrun` and `dsymutil`; ambient
SDK/loader overrides are not inherited.

A native-build control requires real SDK discovery, LLVM startup/stripping and Cargo release
stripping before the application version is stamped.

macOS Cargo caches retain registry inputs and compiled dependencies, not Occipital outputs.
After staging the executable, clean Occipital in debug and release profiles before saving the cache.
Cover the host and the explicit target: cleaning just the latter can leave host build-script files in the cache.
Verify that the application products have gone and the compiled dependencies remain.
Ordinary macOS CI retains Cargo's default incremental policy.
Removing workspace state alone does not establish a lower total build cost.

Local developer defaults and release-profile settings remain unchanged. The gate's Bash timer
reports elapsed, user and system CPU seconds for the Node/Cargo process tree, not billed time or
per-phase CPU usage. Other platforms retain their existing cache and compilation policy. The macOS
namespace is separate from the previous full-output cache; the latter can seed the first
dependency-cache save.

Source timestamps are not restored or fabricated, Cargo still decides freshness, and all native
tests/lint/build/byte-admission gates remain mandatory. Correcting SDK/stripping execution is not
proof of equality to historical public binaries: release admission must still reject mismatched
bytes rather than replacing published assets.

## Publication controls

Local release preparation scripts accept explicit inputs and produce staged artifacts/metadata;
`test:native-release` also covers inert tag stamping, exact-commit all-platform artifact assembly
and automatic native npm publication. `tests/harness/delivery/npm-release.test.mjs` checks exact
push-tag caller/OIDC authority, public-release equality, configured-platform manifest/byte
admission, real inert tarball packing, array/object npm metadata, no-overwrite registry preflight
and per-package receipts.

Publication tests inject the npm executor, exact-version/archive fetcher, monotonic verification
clock and fixture-only OIDC environment: they assert explicit `--provenance`, exact metadata and
archive GET polling only on 404, and no repeat upload. The native release control reproduces
sequential metadata and archive visibility delays totalling nine minutes.

A five-package control charges earlier packages to the same 15-minute deadline, starts it after
all upload acknowledgements, and leaves only the byte-verified package marked on exhaustion. The
controls also check that the last poll wait is shortened to fit the budget and no request starts
with less than 1 ms left.

They distinguish the request timeout from the release deadline, reject late archive headers or
body bytes even if the abort callback has not run, and check safe body-read versus invalid-JSON
classifications and truthful failure receipts. They also cover classified safe metadata/archive
errors, stopping on generation failure, and npm-only `+build` rejection before
output/packing/registry access while preserving GitHub SemVer support.

The matching extension-publication controls exercise the same verifier and the diagnostic boundary
in its caller. These tests contact no public registry, do not upload anything and do not establish
actual trusted-publisher/provenance acceptance.
`tests/harness/delivery/extension-release.test.mjs` exercises real tiny Git histories/current
artifact families, current-CI admission for the enabled targets and validation of every platform
declared by the selected historical public/npm release.

Its default control admits five current targets while validating all six historical public
packages; a separate Windows ARM64 opt-in requires six current targets. It also checks generated
optional-dependency/metadata agreement, immutable source manifests/lockfile and tarball contents.
Failed selected releases/bytes/npm identities stop preparation without choosing older releases.

`tests/harness/delivery/extension-publication.test.mjs` separately exercises the root extension
publisher: exact push-tag/source/caller/OIDC guards, immutable SHA-512-bound archive selection,
structured-404 absence, conflicts/matching skips, required provenance, safe uncertain receipts,
bounded public-byte verification and no automatic republish.

A real inert staged package is packed with actual npm and its archived manifest/native pins are
inspected; an environment permitting lifecycle scripts proves the explicit ignore-scripts flag
suppresses them. The publication executor and registry responses remain injected, including for
the real-archive control: no test authenticates OIDC, uploads a package, establishes live
provenance or admits that fixture's historical helper as a current release.

Workflow tests retain every admission prerequisite and reject publication on non-release events or
token-based routes. The preparation scripts do not publish; only the separate exact-tag publisher
entry point can mutate npm during authorized CI. The [CI and release workflows](../releases.md)
compile versioned native artifacts and reuse them for an Occipital-only GitHub release; defining
the matrix does not establish actual platform support or authorize inserting unavailable
packages/URLs into production.

GNU jobs additionally use the [native glibc 2.28 gate](#inert-release-gates-and-gnu-abi-checks): full Rust checks/lint,
required ELF symbol versions and the actual helper control all run inside the older userspace on
each native architecture. No memory/source calibration modes run there; the diagnostic example
explicitly reports unavailable pre-2.33 allocator information rather than requiring a newer libc.

Container testing does not prove an older kernel's behavior. Third-party source notices,
source/binary/toolchain provenance, actual per-target builds/ABI/installation and verified
published exact artifacts remain distinct [release checks](../releases.md#workflow-relationship). See the
[syntax contract](../syntax/providers.md#binary-compatibility-and-delivery).

## Changelog and release-note controls

Run `npm run changelog:check` before committing. The prepared `delivery` group covers the
restricted Markdown/SemVer reader, exact product entry extraction, immutable GitHub release
retries, staged npm history and development/prerelease tracking policy.
`tests/harness/ci-plan.test.mjs` and the actual workflow shell controls establish that extension
GitHub notes are required only after verified npm publication and that the notes job has no
npm/OIDC mutation authority.

These are inert publication controls: they execute real local Git/npm archive operations where
needed, but remote GitHub/npm calls are injected and no tag or public release is created.

`tests/harness/packaging/changelog.sdk.test.mjs` uses the installed SDK's real `DefaultResourceLoader`,
package metadata and changelog parser against staged stable/prerelease/disabled packages. On SDKs
with extension changelog tracking (including Pi 1.5), it requires package-origin metadata with the
enabled path only for the stable package; on the older supported SDK it establishes package
loadability and native-parser compatibility, not a nonexistent extension-update UI.

It asserts only the intended stable update is selected and that the fixture’s native dependency
footer survives. This is an SDK integration, not a physical startup-screen or external npm
publication check. Stable projection also rejects literal column-zero H2 rows in fenced examples,
which Pi's simpler reader otherwise mistakes for version boundaries.
