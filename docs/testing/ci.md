# Fixed CI obligations

[Testing](../testing.md) · [Test discovery](selection.md#test-layers) · [Release and consumer checks](delivery.md)

Every `main` push, pull request and ordinary manual dispatch runs the same fixed required
coverage. Full physical and release compatibility coverage is explicitly distinguished from
shorter physical compatibility checks. There is
**no diff/impact routing, per-file registration, maintainer scope block or approval-based narrowing**.

[The planner](https://github.com/chpock/pi-tidy-ui/blob/main/scripts/test/ci-plan.mjs) receives
the event/ref and exact source SHA, not changed paths. All jobs use that same authority: PR HEAD
for pull requests, the pushed SHA for pushes. A manual dispatch does not acquire tag publication
authority.

**Trigger — required checks:**

- **`main` push / PR / ordinary manual**: All five enabled native producers and one
  minimum-Node/minimum-Pi consumer per target; types and complete `unit` on both Nodes ×
  minimum/resolved-latest Pi; complete CLI on Linux x64 / Node 22.19.0 / latest Pi, fixed
  smoke/editor physical compatibility on each other profile; inert delivery once per Node on
  minimum Pi

- **Nightly schedule**: Types and `compatibility` on resolved-latest Pi on both Nodes; complete
  CLI on those two profiles; Linux x64 Pi-free helper producer as their prerequisite only

- **Occipital push tag**: All enabled native producers and both-Node/minimum-Pi consumers;
  once-per-Node minimum-Pi inert delivery and mandatory `daemon-regression` (`integration/native`
  plus `harness/packaging`) on both Nodes/minimum Pi; GitHub Release then exact-byte native npm
  publication

- **Extension push tag**: Complete types/`unit` and full CLI on both Nodes × minimum/latest Pi;
  all enabled native producers and both-Node/minimum-Pi consumers, including public native
  delivery verification; inert delivery on both Nodes, admitted extension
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

See the [CI workflow contract](../releases.md#workflow-relationship) for the exact trade-offs. Job
counts are not test counts: with five targets and distinct minimum/latest, ordinary coverage uses
25 active jobs rather than the previous 39, but net runner-hour savings require an executed
measurement.

Aggregate runner time means the sum of observed job start-to-completion intervals, including
setup; it is not pipeline wall time, CPU time or billed cost. Compare that sum and the critical
path separately rather than inferring savings from fewer jobs.

The nightly cron is **03:23 UTC**, best-effort GitHub scheduling, not a promised start time. Its
latest-only `compatibility` union includes all `product/` and `integration/` tests and
Pi-sensitive `harness/packaging`, not unrelated harness or inert delivery. Nightly has
**no minimum-Pi profile, native consumer matrix, other-OS builds or delivery/publication jobs**.

Its concurrency group and `Nightly latest-Pi result` check are distinct from ordinary
`Complete CI result`; nightly cannot cancel or replace the ordinary conclusion. The final result
requires success from every planned branch/matrix, including all complete CLI partitions and all
planned physical compatibility profiles.

Required failure, cancellation or skip cannot turn green; a later commit's success is not evidence
for the earlier source.

For the pinned Subconscious host, only nightly downloads use
[bounded transient-download retries](../releases.md#workflow-relationship).
Ordinary downloads of that host and product-test assertions are not retried.
Persistent acquisition or integrity/extraction failure remains an explicit preparation failure,
not a Pi incompatibility verdict or completed compatibility coverage.

Workflow-unit fixtures execute the actual Bash preparation step against inert command boundaries:
they check the nightly policy passed to curl, unchanged asset/integrity/extraction inputs, and
propagation of transport, checksum and extraction failures. Those fixtures do not establish remote
availability or re-test curl's own retry implementation.

## Linux network isolation

The prepared checks and Linux native producers share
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

Native jobs compile each enabled platform once and immediately unlock that platform's selected
consumers: minimum Node/Pi for ordinary events, both Nodes/minimum Pi for release tags. Their
existing fresh optional/non-optional installations, SDK/native identity, cold/warm and
incremental-work counters and cleanup are unchanged.

Windows ARM64 stays disabled unless `CI_WINDOWS_ARM64=true`; see
[platform policy](../releases.md#platform-selection-and-immutable-releases). Linux x64 production
unlocks SDK/CLI without waiting for other platforms or consumers. Discovered structural
prerequisites determine native/shared/profile provisioning, **not which tests run**.

GNU smoke and current-source consumers share one offline preparation per Node, with separate
runner processes and fresh optionality installations. The pinned real Cargo ancestry control runs
once per producer before stamping, under the dedicated native-build descriptor (Linux retains
enforced network isolation); consumer jobs install neither Rust nor MSVC.

Release publication waits for every required build, consumer, delivery and daemon-regression
branch.

The only Actions artifacts are same-run native staging transfers with `retention-days: 1`. No test
receipts, npm diagnostics, screenshots, development tarballs or publication receipts are uploaded.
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
