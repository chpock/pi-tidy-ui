# Fixed CI obligations

[Testing](../testing.md) · [Test discovery](selection.md#test-layers) · [Release and consumer checks](delivery.md)

## Event matrix

Every `main` push, pull request and ordinary manual dispatch runs the same fixed required
coverage. Full physical and release compatibility coverage is explicitly distinguished from
shorter physical compatibility checks. There is
**no diff/impact routing, per-file registration, maintainer scope block or approval-based narrowing**.

[The planner](https://github.com/chpock/pi-tidy-ui/blob/main/scripts/test/ci-plan.mjs) receives
the event/ref, the manual nightly switch and the exact source SHA, not changed paths.
All jobs use that same authority: PR HEAD for pull requests, the pushed SHA for pushes, and
the selected branch's SHA at dispatch for manual nightly. A manual dispatch does not acquire
tag publication authority.
All events that build Occipital, including nightly, require the Linux [grammar job](#producers-artifacts-and-caches) first.
The number of native producers below counts platform builds only.
Each [complete CLI profile](#sdk-and-physical-cli-profiles) below also requires a separate shared integration job.

**Trigger — required checks:**

- **`main` push / PR / ordinary manual**: All five enabled native producers and one
  minimum-Node/minimum-Pi consumer per target; types and complete `unit` on both Nodes ×
  minimum/resolved-latest Pi; complete CLI on Linux x64 / Node 22.19.0 / latest Pi, fixed
  smoke/editor physical compatibility on each other profile; inert delivery once per Node on
  minimum Pi; pinned [AFT Read and Edit contracts](#aft-read-and-edit-contracts)

- **Nightly (scheduled or manual)**: Types and `compatibility` on resolved-latest Pi on both Nodes; complete
  CLI on those two profiles; Linux x64 Pi-free helper producer as their prerequisite only;
  [AFT contracts](#aft-read-and-edit-contracts) on the resolved-latest pair

- **Occipital push tag**: All enabled native producers and both-Node/minimum-Pi consumers;
  once-per-Node minimum-Pi inert delivery and mandatory `daemon-regression` (`integration/native`
  plus `harness/packaging`) on both Nodes/minimum Pi; GitHub Release then exact-byte native npm
  publication

- **Extension push tag**: Complete types/`unit` and full CLI on both Nodes × minimum/latest Pi;
  all enabled native producers and both-Node/minimum-Pi consumers, including public native
  delivery verification; inert delivery on both Nodes; pinned AFT contracts before extension
  packing/OIDC/provenance/public-byte verification, then required changelog-derived GitHub notes

Ordinary/extension SDK and CLI profiles use Node
**22.19.0 / 26.7.0 × minimum Pi 1.0.1 / exact resolved latest**. Planning reads public
`@earendil-works/pi-coding-agent/latest` metadata once, validates package identity and exact
version at least 1.0.1, and pins every SDK/CLI profile to that value.

Invalid/unavailable metadata fails without an older fallback. Equal minimum/latest profiles
collapse. Job retries reuse the plan; a new workflow resolves afresh. Independent Occipital
releases and platform consumers remain minimum-only and do not resolve latest.

## SDK and physical CLI profiles

Complete SDK/types coverage retains the Node × Pi cross-product because class/loading identity, GC
ownership and deferred callback behavior involve both dimensions. Ordinary platform consumers use
minimum Node **and minimum Pi** to preserve the supported clean-install floor; Linux SDK/CLI
profiles provide latest-Pi coverage. Neither set substitutes for the other.

A **complete CLI** profile executes all physical tests through four exhaustive, disjoint sorted
round-robin partitions: `--suite cli --shard I/4`, for I = 1–4. Sharding rejects `--files`,
groups, name patterns, skip filters and layer narrowing, as well as malformed/out-of-range or
empty partitions.

New CLI tests automatically join exactly one partition. Reports record both complete discovery and
the selected partition.

For each complete CLI profile, one separate required job runs `--suite shared` on the same Node and Pi versions.
It checks the Node clients against Occipital and Subconscious without opening a Pi terminal.
It does not run once per partition or on smoke/editor-only profiles.
Ordinary CI runs it once, nightly twice and extension tags once per distinct Node/Pi pair.
Occipital tags have no CLI profiles and do not run this suite.

Ordinary CI uses the complete role only on **Linux x64 / Node 22.19.0 / exact latest Pi**. Each
other distinct Node/Pi profile runs `--suite cli-compatibility` once, unsharded: the union of all
tests under `tests/cli/lifecycle/smoke/` and `tests/cli/editor/`. These existing real-Pi scenarios
exercise execution, reload/replay and editor interaction without reproducing every dedicated
physical scenario.

The fixed role rejects files, groups, patterns, skips, layers and shards; new nested tests join
automatically. Reports explicitly label `coverage: compatibility`, selected membership and the
full physical-file boundary; zero skips inside this smaller suite is not full-suite coverage. Both
roles are mandatory for the ordinary result.

Nightly and extension tags keep complete CLI on every planned profile. If latest equals minimum,
profiles deduplicate without losing the one complete reference profile.

This deliberately defers dedicated secondary-profile physical scenarios beyond smoke/editor to
existing full nightly/latest or extension-release coverage; nightly does not recover full
minimum-Pi CLI coverage. Ordinary consumers no longer establish newer-Node clean-install
compatibility on every OS; both-Node release consumers retain that check.

See the [release gates](../releases.md#release-gates) for tag-specific admission.
With five targets and distinct minimum/latest Pi, ordinary coverage uses 28 active jobs,
including one grammar build, one shared integration job and one AFT contracts job.
Job counts are not test counts or measurements of runner time.

Aggregate runner time means the sum of observed job start-to-completion intervals, including
setup; it is not pipeline wall time, CPU time or billed cost. Compare that sum and the critical
path separately rather than inferring savings from fewer jobs.

### Nightly and required results

The nightly cron is **03:23 UTC**, best-effort GitHub scheduling, not a promised start time. Its
latest-only `compatibility` union includes `product/`, `integration/native/`, `integration/profile/`
and Pi-sensitive `harness/packaging/`. Shared integration runs separately on both Nodes.
Nightly has
**no minimum-Pi profile, native consumer matrix, other-OS builds or delivery/publication jobs**.

Scheduled nightly, manual nightly and ordinary CI use separate concurrency groups per ref.
Manual nightly cannot cancel the scheduled run or vice versa. The `Nightly latest-Pi result`
check cannot cancel or replace the ordinary `Complete CI result`.
The final result requires the grammar build and every other planned branch to succeed.
This includes all complete CLI partitions, shared integration jobs, physical compatibility profiles and AFT contracts.

Required failure, cancellation or skip cannot turn green; a later commit's success is not evidence
for the earlier source.

For the pinned Subconscious host, only nightly downloads use
[bounded transient-download retries](../releases.md#shared-host-acquisition).
Ordinary downloads of that host and product-test assertions are not retried.
Persistent acquisition or integrity/extraction failure remains an explicit preparation failure,
not a Pi incompatibility verdict or completed compatibility coverage.

Workflow-unit fixtures execute the actual Bash preparation step against inert command boundaries:
they check the nightly policy passed to curl, unchanged asset/integrity/extraction inputs, and
propagation of transport, checksum and extraction failures. Those fixtures do not establish remote
availability or re-test curl's own retry implementation.

### Run nightly on demand

In GitHub, open **Actions → CI → Run workflow**, select a branch, enable the `nightly`
input and click **Run workflow**. With GitHub CLI, use:

```sh
gh workflow run ci.yml --ref main -f nightly=true
```

The manual run uses the same plan as the schedule, with fresh exact latest Pi and AFT selections.
It runs the selected branch's dispatch commit, which need not be on `main`; a tag is rejected
when `nightly` is enabled. Leaving `nightly` unchecked (the default) runs ordinary CI.
The `clean-native-build` input remains available and applies to the native targets selected
by the plan. Neither manual mode publishes a release.

## AFT Read and Edit contracts

One Linux x64 / Node **22.19.0** job starts after metadata, without waiting for native builds, SDK tests or CLI tests.
It runs the [Read](https://github.com/chpock/pi-tidy-ui/blob/main/tests/integration/aft-read/README.md) and
[Edit](https://github.com/chpock/pi-tidy-ui/blob/main/tests/integration/aft-edit/README.md) catalogues using real registered AFT tools and the selected Pi SDK.
It does not load AFT into the installed-extension CLI profile or establish extension coexistence.
Renderer tests continue to consume saved data without running AFT.

Ordinary and extension-tag runs use the pinned AFT 0.77.0 / Pi 1.10.0 pair shared by both catalogue indexes
and the captured AFT binary and adapter SHA-256 digests.
Pi preparation records a coherent, isolated dependency graph without pinning its entire transitive closure in the repository.
The ordinary and extension-tag planner never queries AFT `latest`.
Nightly uses the exact Pi version shared with the SDK and CLI plan and resolves `@cortexkit/aft-pi/latest` once per new plan.
The adapter must declare the same exact version of `@cortexkit/aft-linux-x64`; preparation does not reselect either version.
Occipital tags neither resolve nor run AFT contracts.

Preparation downloads exact public npm archives, verifies their SHA-512 integrity and checks both package manifests before admitting the inputs.
Pi uses the [normal isolated preparer](prepare.md), without lifecycle scripts or inherited npm configuration.
Exact npm metadata requests use the [bounded transient retry policy](../releases.md#dependency-preparation).
The two AFT archive transfers have a single attempt each, with no redirects.
Integrity, extraction, isolation and assertion failures are not retried or converted into skips.
The job adds no cache or artifact upload.

The Bubblewrap runners mount inputs read-only in separate network and PID namespaces.
They clear the caller environment and pass in the selected versions and expected hashes explicitly.
Both verify the Pi and adapter package identities, the actual binary and bundle digests and `aft --version`.
Nightly uses the digests of its integrity-verified packages instead of treating a new version's hashes as a contract mismatch.
The job attempts both catalogues after preparation, even if one fails.
Success requires both offline controls, exit zero from both producers, exact executed-ID coverage and zero comparison failures.
Complete coverage and matching results are reported separately.
Nightly tests the existing saved contracts; a difference fails the job without updating fixtures.
If both producers changed, rerun with one changed at a time before assigning the cause.

### Reproduce the AFT job locally

Use an unprivileged Linux x64 user with Bubblewrap and the exact Node 22.19.0 distribution.
Run the following in the [verified resource scope](containment.md#verify-the-scope) from a checkout with the release tags.
Use a new `INPUTS` directory under a writable parent outside the checkout.
Use `schedule` in place of `push` to create a fresh nightly plan.
Save the plan if you need to rerun the same versions later.

```sh
CI_PLAN="$("$NODE_22_19" --input-type=module -e '
  import {buildCIPlan} from "./scripts/test/ci-plan.mjs";
  const [eventName, sha] = process.argv.slice(1);
  console.log(JSON.stringify(await buildCIPlan({eventName, ref:"refs/heads/main", sha})));
' push "$(git rev-parse HEAD)")" || exit 1
export CI_PLAN
"$NODE_22_19" tests/integration/aft-contracts.mjs prepare "$INPUTS"
"$NODE_22_19" tests/integration/aft-contracts.mjs run "$INPUTS"
```

## Local AFT Edit terminal check

Run this separate check for AFT Edit integration, renderer ownership or pinned producer pair changes.
It is outside CI and the producer comparisons.
Follow the [preparation recipe](#reproduce-the-aft-job-locally) above through `prepare` with `push`, not `schedule`.
Place `INPUTS` outside the checkout, `/tmp` and `/var/tmp` so AFT can create backups.
Keep the prepared directory intact: the worker checks the pinned adapter, engine and Pi graph
and loads a private copy of the adapter using that graph. No global AFT installation is needed.

`--network-isolated` isolates the network and process IDs, but it does not hide the host home
directory or make the checkout read-only. For those guarantees, run the command inside a separate
filesystem sandbox with read-only sources and private writable test directories.

This check verifies kernel counters, so the [dedicated scope](containment.md#verify-the-scope) is required even in Pi.
Set `RECEIPT` to a new absolute file path in an existing directory:

```sh
/usr/bin/python3 -I -S scripts/test/safe-run.py --label aft-edit --receipt "$RECEIPT" -- \
  "$NODE_22_19" scripts/test/run.mjs --inputs "$INPUTS/pi/inputs.json" \
  --suite aft-edit-terminal --network-isolated --jobs 1
```

Require both [Default and Hashline cases](file-cards.md#aft-edit-in-a-real-terminal)
to pass without skips. Inspect the runner report and terminal logs on failure.
Do not use this check as a substitute for either full catalogue.

## Linux network isolation

The prepared checks, AFT contracts and Linux native producers share
[one bubblewrap setup step](https://github.com/chpock/pi-tidy-ui/blob/main/scripts/test/prepare-linux-isolation.sh).
Both `apt-get update` and `apt-get install` use only the runner's `/etc/apt/sources.list.d/ubuntu.sources`.
This keeps the configured Ubuntu mirrors and signature checks without contacting unrelated package feeds.
A missing or empty source file fails setup.
The step neither rewrites the source configuration nor cleans up other repositories' indexes.

If a mirror is unreachable, APT can warn and keep an old index instead of returning an error.
`--error-on=any` makes that attempt fail so the step retries the refresh.
The step runs `apt-get update` at most three times, waiting 5 seconds before the second attempt and 15 before the third.
These are command attempts, not a limit on APT's own HTTP requests.
Only a successful update permits the single `bubblewrap` installation attempt.
If the first namespace probe fails, the step loads the AppArmor profile for `bwrap`.
The final probe must succeed before execution can proceed.

Workflow tests run both setup commands with inert substitutes for privileged operations and waits.
They check the source selection, retry sequence, early exit on success and propagation of setup failures.
They do not run APT or establish mirror availability or kernel support on a hosted runner.

## Producers, artifacts and caches

After `metadata`, one Ubuntu job, `compile-grammars`, prepares the set for the selected targets.
Both native branches depend on this job, not on a Linux application binary.
Each platform builds Occipital and immediately unlocks its selected
consumers: minimum Node/Pi for ordinary events, both Nodes/minimum Pi for release tags. Their
existing fresh optional/non-optional installations, SDK/native identity, cold/warm and
incremental-work counters and cleanup are unchanged.

Windows ARM64 stays disabled unless `CI_WINDOWS_ARM64=true`; see
[platform policy](../releases.md#platform-selection-and-immutable-releases). Linux x64 production
unlocks SDK, shared integration and CLI checks without waiting for other platforms or consumers. Discovered structural
prerequisites determine native/shared/profile provisioning, **not which tests run**.

Only `compile-grammars` needs [upstream files](../occipital/grammar-maintenance.md#provision-and-check-a-checkout).
The grammar cache holds only the raw bat files listed in `crates/grammars/recipe.json`.
It excludes Git metadata, local patches, compiled grammars and Cargo outputs.
Its key combines a format version, the runner OS and the digest of the whole recipe.
An unrelated extension edit can reuse those files.
A recipe edit can require a new checkout even if only a local patch changed.

The producer verifies the bat path and URL in `.gitmodules` and the pinned commit in the parent Git index on every run.
A cache hit skips Git's submodule initialization, so it must not hide a registration that would break a fresh checkout.
Only `cache-hit: true` means an exact match.
Before copying those files to `vendor/bat/`, the producer checks their names, types and contents against the recipe.
An invalid exact match stops the build without downloading replacements.

An empty or false result means a miss.
The producer obtains the pinned sources from Git and selects the verified files for the cache.
It keeps any partial restore separate so unverified files cannot enter the new selection.
The cache service saves the new entry only after a successful job.

The grammar job runs `make grammars` and `make test-grammars` without building Occipital.
Check registration in the original Git tree: a copy of the selected files cannot detect an index-only pin change.
The `clean-native-build` workflow input bypasses the raw grammar and Cargo caches, not the GNU tooling image cache.
A source cache hit never substitutes for compiling the reviewed inputs or testing the resulting set.

The grammar job uploads one `compiled-grammars` artifact containing exactly `grammars.dump` and `NOTICE`.
Each platform downloads it into `build/grammars/` before preparing its native snapshot.
The Rust snapshot includes `grammars.dump` and the reviewed recipe from the checkout.
Packaging takes the [grammar notices](delivery.md#verify-native-notice-delivery) directly from the download.
The notice is not an input to the native source fingerprint.
The artifact carries the result **within this run**. The raw source cache avoids downloads **between runs**.
The local freshness record belongs in neither. A platform job must fail on a missing artifact rather than fetch bat.
This also keeps Windows from trying to create the unsupported upstream filename in Jinja2.

If an exact entry is corrupt, preserve the error and compare with a clean build.
GitHub Actions cache entries are immutable: rerunning the same key does not repair the entry.
After confirming that the cached files caused the failure, advance the grammar cache key version or arrange separately authorized removal of the affected entry.
Do not update the recipe to accept damaged files.

The macOS producer keeps compiled dependencies in a separate Cargo cache.
On a miss or a partial key match, it stages the binary before cleaning Occipital outputs from the cache.
It covers both debug and release profiles for the requested target and the build host.
Even when the host and target match, Cargo builds host tools outside the explicit target directory.
Cargo can leave incremental files for the host build script, so the producer removes those separately.
An exact cache hit needs no cleanup for saving: GitHub Actions does not replace the entry.

The macOS Cargo summaries count `Compiling` and `Checking` messages, not unique packages or cache hits.
To check what the cache retained, compare the files with Cargo's reported artifacts and inspect the incremental directories.
The filename breakdown alone cannot identify every application output.

GNU smoke and current-source consumers share one offline preparation per Node, with separate
runner processes and fresh optionality installations. The pinned real Cargo ancestry control runs
once per producer before stamping, under the dedicated native-build descriptor (Linux retains
enforced network isolation); consumer jobs install neither Rust nor MSVC.

Release publication waits for every required build, consumer, delivery and daemon-regression
branch.

The grammar and native staging transfers use `retention-days: 1`. If the grammar artifact has expired,
rerun the whole workflow so all platforms receive the output of the new run.
Do not upload test receipts, npm diagnostics, screenshots, development tarballs or publication receipts.
Build/test failures and safe fixed-field summaries stay in job logs; raw npm logs, environment,
commands, URLs and opaque error text are not diagnostic projections.

Local ignored reports/physical captures are not retained by CI. Expired transfers require renewed
production, not another run's artifacts. Durable release binaries remain GitHub Release/npm
assets. This policy does not delete existing stored artifacts.

Maintained JavaScript actions use reviewed stable Node24-runtime releases and require hosted
runner **2.327.1+**. Their internal runtime is independent of test Node **22.19.0 / 26.7.0** and
the GNU test container. `setup-node` has `package-manager-cache: false`; forced-runtime variables
do not suppress deprecation warnings.

See the official
[setup-node migration](https://github.com/actions/setup-node/blob/v7.1.0/README.md) and
[checkout migration](https://github.com/actions/checkout/blob/v7.0.1/README.md). Rollback is
reserved for a confirmed upstream action defect.

CI restores only public content-addressed npm inputs (`_cacache`) into the actual owned
preparation root, not npm configuration/logs, installed trees, test state or operator caches.
Archive acquisition checks that owned cache by the locked integrity digest in online and offline
modes. Online fetches only genuinely absent content; corruption, permission failures and other
unexpected errors remain failures.

Integrity, root manifests and the full optional/nonhost closure are still validated; cached input
bytes never replace fresh consumer installations. A cold miss acquires exact locked inputs during
preparation. Check-profile keys include selected Pi and required integration inputs.

Workflow definitions and local source inspection do not establish a passing hosted run.
Required-check configuration and independent executed acceptance remain separate evidence.

Test names, scenarios and audited third-party versions live in sources/locked fixtures; do not
duplicate a historical run total here.
