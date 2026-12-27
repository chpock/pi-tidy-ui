# Project instructions

Apply all matching routes, including indirect effects. Read relevant sections before each step.
Select by heading for file links. List every procedure here with its trigger and direct link.

- **Live Occipital:** Test in isolated trees. In the primary checkout, run [make dev-check](docs/testing/make.md#build-install-or-inspect-the-development-helper)
  before reporting completion or handing off changes to Occipital build inputs (including merged or transferred work),
  and again before proposing or making a commit that includes them. Check at these boundaries, not after each edit.
  - On failure, stop completion and commit. Lead the reply with the reason. If the binary is missing, stale or unverifiable,
    explain that test builds do not update it and explicitly ask permission to rebuild and replace it with `make build`.
    If the check itself could not run, resolve or report that blocker first.
  - Install only with explicit approval, using `make build`, then rerun `make dev-check`.
    Proceed only after it passes or the operator explicitly defers installation. Record and report any deferral.
  - Report installation separately from activation. Running Pi sessions may still use the old binary.
    Reload user Pi only with separate explicit approval.
- **Changes:** Update affected [technical docs and links](docs/README.md#boundaries-of-this-manual) in the same task.
  User-visible: update each affected [Unreleased](docs/releases.md#one-history-per-product)
  ([extension](CHANGELOG.md), [Occipital](docs/occipital/CHANGELOG.md)) in the [required format](docs/changelog-format.md).
- **Every task:** Before reporting, use the `deslop` skill if available to scan the repository.
  Fix findings, rescan and summarize. For read-only tasks, get approval before editing.
  For architecture or material trade-offs, present options and consequences and await approval.
  Report docs changed or none and failed or unrun required checks. Skips never pass.

## Choose and run checks

- Before choosing or running checks, even docs-only: [inputs and evidence](docs/testing.md#select-checks).
  Code: [suites and feature delivery](docs/testing/selection.md#test-selection-and-cadence).
  Host/runtime contracts, broad harness, compatibility or releases: [matrices](docs/testing/prepare.md#multiple-node-and-pi-versions).
- [Behavior or integration changes](docs/testing/selection.md#changing-behavior): failing regression first for behavior changes; independent fresh-file review for substantive changes.
  Implementation subagents are optional.
- Write, change or review tests: [design](docs/testing.md#design-a-test), [safe assertions](docs/testing/containment.md#safe-assertions).
  Move, combine, replace or remove: [prove coverage](docs/testing.md#change-or-combine-tests).
  Add or move: [layers](docs/testing/selection.md#test-layers); producer tests: [directories](docs/testing/selection.md#producer-and-feature-directories).
- Prepare, refresh or switch [Node/Pi](docs/testing/prepare.md). CLI, Rust, native, shared, profile, consumer or custom [inputs](docs/testing/inputs.md).
- [Run checks](docs/testing.md#run-checks): use [Make](docs/testing/make.md#local-checks) when sufficient. [Filters and jobs](docs/testing/selection.md#focused-runs).
  Set [whole-run Bash timeout](docs/testing/containment.md#ordinary-runs-in-pi); keep required [network isolation](docs/testing/harness.md#sanitized-process-trees-and-network-isolation).
  Outside Pi or special checks: [verified limits](docs/testing/containment.md#outside-pi-and-specialized-checks).
- Bash timeout: [investigate before retry](docs/testing/containment.md#when-the-time-limit-expires). Compiler memory: [heap](docs/testing/containment.md#type-checking).
- Harness changes: [clean clone](docs/testing/harness.md#clean-state-harness-acceptance).
  Changes to preparation, bootstrap, environment or child launch: [isolation controls](docs/testing/harness.md#caller-and-graph-isolation).
  Interruptions, job control, journals, review reports, artifact retention or slow tests: [harness](docs/testing/harness.md).
- Physical Pi: [isolation](docs/testing/cli.md#cli-isolation-and-evidence), [traffic, cells and replay](docs/testing/cli.md#strict-control-comparisons),
  [cleanup](docs/testing/harness.md#terminal-cleanup). Frames, capture, startup, failures, caches or PTYs: [CLI internals](docs/testing/cli.md).

## Affected areas

Contract → checks. Find test groups and locations in [coverage](docs/testing/coverage.md).

- [Architecture](docs/architecture.md): [imports and capabilities](docs/testing/architecture.md).
- [Host hooks](docs/host-integration.md): [SDK, renderer ownership and lifecycle](docs/testing/host.md).
- [Summaries](docs/tool-summary-spec.md), [frames](docs/card-frame-spec.md), [user and queue](docs/user-queued-cards.md): [paths, padding and messages](docs/testing/frames.md).
- [Bash](docs/bash-card-spec.md), [streaming](docs/bash-streaming-contract.md): [live and saved](docs/testing/bash.md).
- [Producer changes, ownership and GitHub comment edits](docs/tool-adapters.md): check affected cards too.
- [Edit](docs/edit-card-spec.md), [Write](docs/write-card-spec.md): [stock, Hashline, exports and replay](docs/testing/file-cards.md).
- [Read](docs/read-card-spec.md): [warnings, images and callbacks](docs/testing/read-cards.md).
- Read/Edit/Write [truncation](docs/testing/file-cards.md#truncation-and-unavailable-lines).
- [File views](docs/syntax/prepared-cards.md): [entry, preparation, coordinates and funding](docs/testing/file-preparation.md).
- [Editor](docs/editor.md): [input, activity and Git](docs/testing/editor.md).
- [Footer](docs/footer-spec.md): [usage, title and ownership](docs/testing/footer.md).
- [Rendering](docs/rendering.md), [cache](docs/render-cache-spec.md): [layout, spinners and work counters](docs/testing/layout.md).
- [Terminal](docs/terminal-colors-spec.md): [colors and suspend/resume](docs/testing/terminal.md).
- Validate a production SOURCE deadline: [separate experiment](docs/testing/terminal.md#production-request-deadline).
- [Settings](docs/settings-menu-spec.md): [preferences, menus and preview](docs/testing/settings.md).
- [Diagnostics](docs/debug-logging-spec.md): [health, journal and notices](docs/testing/diagnostics.md).
- [Highlighting](docs/syntax-highlighting-spec.md), [scheduling](docs/syntax/work.md), [storage](docs/syntax/storage.md): [SOURCE, STYLE, fallback, completion, limits and counters](docs/testing/syntax-work.md).
- [Providers](docs/syntax/providers.md), [requests](docs/syntax/requests.md): [retry, eviction, suspension and recovery](docs/testing/syntax-recovery.md).
- [Follow Pi](docs/syntax/follow-pi.md), [palettes](docs/syntax/palettes.md), [color model](docs/color-model.md): [corpus and physical colors](docs/testing/syntax-palettes.md).
- [Occipital clients](docs/occipital/README.md), [runtime](docs/occipital/runtime.md), [resources](docs/occipital/requests-and-resources.md),
  [parser](docs/occipital/source-engine.md), [shebangs](docs/syntax/shebang-hints.md): [native and shared](docs/testing/native.md).
- [Parser, grammar, vocabulary, resolver or limits](docs/occipital/assets.md#maintaining-compatibility), [wire](docs/occipital/protocol.md):
  [vectors](protocol/syntax-v4/README.md), [real protocol](docs/testing/native.md#real-protocol-and-resource-checks).

## Pi compatibility review

Pi compatibility checks or release-impact questions: [review each release](docs/testing/pi-compatibility.md)
for regressions and opportunities beyond nightly unless the operator explicitly narrows scope.

## Specialized work

- Make or development install changes: [disposable trees](docs/testing/make.md#validate-make-and-the-development-install).
- Test AFT producers or update AFT: [both catalogues](docs/testing/ci.md#aft-read-and-edit-contracts).
  Standalone or fixture work: [Read](tests/integration/aft-read/README.md), [Edit](tests/integration/aft-edit/README.md).
  AFT Edit integration, renderer ownership or pinned pair changes also require the [terminal check](docs/testing/ci.md#local-aft-edit-terminal-check).
- Author themes: [TUI mapping](docs/syntax/opencode-tui-mapping.md) and [indexed backgrounds](docs/syntax/indexed-backgrounds.md#adding-or-revising-a-theme).
- [Highlighter comparison, framework, adapters or corpus](docs/highlighting-comparison.md);
  [fixtures and parse-only validation](tests/fixtures/highlight-compare/README.md#source-data-and-parse-only-validation).
- [Performance runs, framework, scenarios or readiness observer](docs/performance-testing.md).
- [User guide](README.md): [capture or revise screenshots](docs/screenshots.md).
- CI, test moves, nightly dispatch, artifacts or caches: [fixed obligations](docs/testing/ci.md).
  Packaging, ABI, consumers, publication or changelog tests: [delivery](docs/testing/delivery.md).
- Before every commit: apply the **Live Occipital** rule above and [check both histories](docs/releases.md#before-every-commit).
  Explain omissions for internal/test-only changes.
  Use Conventional Commits; mark breaks with `!` or `BREAKING CHANGE:`.
- Release: [prepare notes and obtain authorization](docs/releases.md#preparing-a-release).
  Platforms, versions, CI limits, notices, native admission, publication, retries or packaged history: [release rules](docs/releases.md).
