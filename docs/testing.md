# Testing and coverage

Use a Git checkout of the version under test. The npm package includes the manuals, not the harness
or fixtures. Links to checkout-only sources on GitHub show `main`, not necessarily your version.

1. **Prepare only the inputs the check needs.** For Pi checks, use the selected Node executable
   and an isolated Pi dependency graph, not your installed Pi, sessions, credentials or checkout
   helper. Refresh prepared sources after edits. Prepare changed dependencies or native inputs
   again; do not fetch missing inputs during a test.
2. **Contain the run.** On a local Linux graphical session, run fallible tests, CLI experiments and
   negative controls in the [verified memory-limited scope](testing/containment.md). Stop if the
   scope cannot be verified. A sanitized HOME, a timeout or a V8 heap limit is not containment.
   Do not install the live Occipital helper or reload the operator's Pi without explicit approval.
3. **Select checks by impact.** Start a behavior change with a failing regression. During editing,
   run affected groups and types; before delivery, run the common baseline and affected real
   integrations. Use the full matrix for changes that require it, not after every edit. For
   documentation alone, verify claims, links, the diff and any affected package contents.
4. **Prove the behavior you claim.** SDK fixtures cannot replace actual Pi, tool traffic, terminal
   cells, saved-session replay or a real helper when those boundaries are affected. Compare data and
   native controls exactly. Use work counters to distinguish recomputation from reuse. Record the
   source, versions, command, executed coverage and gaps. Missing inputs are not a pass; neither
   are skipped or platform-inapplicable checks. A focused local run does not narrow CI.

## Choose the procedure

<a name="requirements-and-commands"></a>
<a name="ordinary-feature-work"></a>
<a name="provision-optional-inputs-from-a-fresh-clone"></a>
<a name="prepare-broader-inputs-then-execute"></a>
<a name="installed-extension-profile-and-limits"></a>

- **Set up or refresh a checkout:** [ordinary feature loop and Pi versions](testing/prepare.md);
  [native, shared, Python, profile and consumer inputs](testing/inputs.md).

<a name="local-memory-containment-and-assertion-diagnostics"></a>
<a name="make-shortcuts"></a>

- **Run locally:** [guard command and safe assertions](testing/containment.md);
  [Make targets and development-helper checks](testing/make.md).

<a name="test-selection-and-cadence"></a>
<a name="test-layers"></a>
<a name="changing-behavior"></a>

- **Choose files, groups or acceptance gates:** [selection, cadence and test layers](testing/selection.md).

- **Review Pi compatibility:** [compare releases, trace API and internal changes, and check gaps in nightly coverage](testing/pi-compatibility.md).

<a name="cli-isolation-and-evidence"></a>
<a name="strict-control-comparisons"></a>

- **Exercise a real Pi:** [PTY capture, native comparison and saved-session replay](testing/cli.md).

<a name="presentation-specific-validation"></a>
<a name="coverage-by-presentation"></a>
<a name="cards-and-native-data"></a>
<a name="read-cards-and-shared-deferred-preparation"></a>
<a name="streaming-display-versus-work"></a>

- **Change a tool card:** [summaries, Bash, read, edit/write and shared file views](testing/coverage.md#tool-cards).

<a name="real-sdk-fixture-boundaries"></a>
<a name="frames-queued-messages-and-stock-editor"></a>
<a name="footer"></a>
<a name="retained-layouts-and-animation"></a>
<a name="performance-counter-discipline"></a>

- **Change host presentation:** [SDK fixtures, editor, queued messages, footer and layout](testing/coverage.md#editor-and-conversation).

<a name="terminal-defaults-and-lifecycle"></a>
<a name="diagnostics-and-runtime-health"></a>
<a name="settings-and-preview"></a>

- **Change application behavior:** [settings, diagnostics and terminal lifecycle](testing/coverage.md#application-and-terminal).

<a name="syntaxnative-checks"></a>
<a name="syntax-and-palette-validation"></a>
<a name="tui-highlighting-comparison-framework"></a>

- **Change highlighting or Occipital:** [scheduling, recovery, palettes and protocol](testing/coverage.md#highlighting-and-occipital);
  [compare real TUI highlighters](highlighting-comparison.md).

<a name="clean-state-harness-acceptance"></a>
<a name="local-artifact-retention"></a>
<a name="diagnostic-test-performance-results"></a>

- **Change or diagnose the harness:** [clean clone, isolation, receipts, slow tests and retention](testing/harness.md).

<a name="readme-screenshots"></a>
<a name="manual-performance-measurements"></a>
<a name="performance-runs"></a>

- **Capture or measure:** [README screenshot](screenshots.md); [manual performance runs](performance-testing.md#running-performance-measurements).

<a name="fixed-ci-obligations"></a>
<a name="current-source-consumer-and-external-delivery"></a>
<a name="release-and-platform-validation"></a>
<a name="changelog-and-release-note-controls"></a>

- **Verify CI, packaging or releases:** [trigger matrix and artifacts](testing/ci.md);
  [isolated AFT producer-contract checks](testing/ci.md#aft-read-and-edit-contracts);
  [GNU ABI, current-source vs. published consumers, platform and changelog checks](testing/delivery.md).
