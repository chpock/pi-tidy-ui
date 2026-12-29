# Testing and coverage

## Select checks

Use a checkout of the version under test. npm ships the manual, not the harness or fixtures;
GitHub source links show `main`, not necessarily your version.

- **Documentation only:** Verify claims, links, the diff and [affected package contents](README.md#boundaries-of-this-manual).
  No product execution required.
- **Behavior or integration:** Start behavior changes with a failing regression. Apply the [review criteria](testing/selection.md#changing-behavior).
- **Implementation:** Run affected groups and types during editing.
  Before delivery run the [feature checks](testing/selection.md#test-selection-and-cadence) and affected real integrations.
- **Host/runtime contracts, broad harness changes, compatibility or releases:**
  select the [required suites and matrices](testing/prepare.md#multiple-node-and-pi-versions).
- **Harness or CI:** Verify execution and coverage, not just workflow syntax.

Prepare only required inputs. For Pi, select an isolated dependency graph and Node executable,
not installed Pi, personal sessions, credentials or the checkout helper. Refresh sources after edits;
prepare changed dependencies or native inputs again. Never fetch missing inputs during a test.

Prove each affected boundary with actual Pi, tool traffic, terminal cells, saved-session replay
or a real helper as applicable. SDK fixtures cannot replace those observations.
Compare data and native controls exactly; measure recomputation and reuse with work counters.
Record source, versions, command, executed coverage and gaps.
Missing inputs, skips and platform exclusions are not passes. Local selection never narrows CI.

## Run checks

Use [Make](testing/make.md#local-checks) when sufficient, [whole-run limits](testing/containment.md#ordinary-runs-in-pi),
required network isolation and each special check's dedicated procedure.
Installing the live helper or reloading user Pi requires explicit approval.

## Design a test

Start with the failure the test must detect.
Choose the smallest setup that can expose it, and derive the expected result from the requirement
or an independent control, not from the implementation under test.
Use the same approach for equivalent claims, even when the tests run in different suites.

Compare the failures each case detects, not just the output they share.
Keep common invariants in shared tests unless an input changes the behavior.
When similar cases need different setups, explain the distinct observation in the test name,
fixture description or applicable guide.

### Time and completion

Wait for the operation that owns the result, then check its outcome once.
For a deliberately held operation, observe the required intermediate event before releasing it.
A notification is a reason to check the current state, not proof that the expected result exists.
Check already-published state too, and remove the observer on success, error or cancellation.
Keep a real deadline to fail a missing response. Never treat expiry as success.

When the rule depends on time, control the clock that drives it.
Use the [injected scheduler](testing/syntax-recovery.md#recovery-and-readiness-fixtures) for provider work.
For SDK animation, `mockAnimationClock` ties the timeout and the sampled phase to the same test-local Node clock.
If only the SDK interval drives the behavior, mock just that interval and check both sides of its first tick.
Use fixed dates or message ordinals for example data.
Keep real clocks for duration measurements, physical observation windows and process shutdown.

### Choose the input and the observation

- **What does the tool return?** Run the selected tool with known arguments and inputs.
  Compare the required results, errors, intermediate events and side effects independently of the UI.
  For example, the [AFT Read and Edit checks](testing/ci.md#aft-read-and-edit-contracts) compare
  real responses with reviewed data without regenerating the expected answers.
- **How does pi-tidy-ui present that input?** Reuse a verified result for deterministic SDK
  variants such as widths and themes without starting the producer for each variant.
  Preserve the fields and structure the consumer receives.
  For example, joining two Read text blocks can change whether a warning is valid even when
  the joined text matches a single-block response.
  Check the presentation against its own contract.
- **What happens during execution or replay?** Keep real calls for live behavior, a real terminal
  for cell and interaction checks, and the saved session for replay.
  A fixture running inside Pi can exercise Pi without proving that the original tool ran.
  A final result cannot prove update order, and replay cannot prove a live preview.
  Follow the [strict comparisons](testing/cli.md#strict-control-comparisons).

The same rule applies outside tool cards.
A [dependency restriction](testing/architecture.md) can be checked from imports.
To prove that a process cannot reach the public network, exercise the
[actual isolation mechanism](testing/harness.md#sanitized-process-trees-and-network-isolation), not a mocked request.
A [local installation](testing/delivery.md#current-source-consumer-and-external-delivery) does not prove public delivery.
Use only the observations the claim needs, and retain all checks required by the
[subsystem](testing/coverage.md).

### Keep evidence traceable

Distinguish data verified against a selected producer from historical captures and constructed examples.
For a capture, make its origin, version, setup and arguments traceable through the case or shared catalogue.
Identify which version was actually checked, even if the capture came from an earlier version.
For a constructed example, make clear which condition it models.
Do not silently substitute one source for another or claim that a synthetic example proves current behavior.
Normalize only documented variable fields; retain meaningful whitespace, ordering and absent fields.

## Change or combine tests

Before removing or replacing coverage, identify the surviving check for each obligation,
show that it fails on a controlled violation, then restore the input and verify it passes.
Compare actual [suite and feature selection](testing/selection.md#test-layers) and
[CI profiles](testing/ci.md#sdk-and-physical-cli-profiles) before and after a move.
Report exclusions and unresolved gaps separately.
Measure cost independently: a faster test is not evidence of equivalent coverage.

## Choose the procedure

<a name="requirements-and-commands"></a>
<a name="ordinary-feature-work"></a>
<a name="provision-optional-inputs-from-a-fresh-clone"></a>
<a name="prepare-broader-inputs-then-execute"></a>
<a name="installed-extension-profile-and-limits"></a>

- **Select checks:** [impact and evidence](#select-checks).
- **Write or review tests:** [design and input provenance](#design-a-test).
  **Move, combine, replace or remove:** [preserve coverage](#change-or-combine-tests).
- **Set up or refresh:** [ordinary feature loop and Pi versions](testing/prepare.md);
  [native, shared, Python, profile and consumer inputs](testing/inputs.md).

<a name="local-memory-containment-and-assertion-diagnostics"></a>
<a name="make-shortcuts"></a>

- **Run locally:** [before execution](#run-checks), [ordinary limits](testing/containment.md#ordinary-runs-in-pi),
  [timeouts](testing/containment.md#when-the-time-limit-expires), [safe assertions](testing/containment.md#safe-assertions)
  and [Make targets](testing/make.md#local-checks).
- **Build, install or inspect the helper:** [development checkout](testing/make.md#build-install-or-inspect-the-development-helper).

<a name="test-selection-and-cadence"></a>
<a name="test-layers"></a>
<a name="changing-behavior"></a>

- **Choose tests:** [cadence](testing/selection.md#test-selection-and-cadence), [filters and concurrency](testing/selection.md#focused-runs),
  [layers](testing/selection.md#test-layers) and [behavior review](testing/selection.md#changing-behavior).

- **Review Pi compatibility:** [compare releases, trace API and internal changes, and check gaps in nightly coverage](testing/pi-compatibility.md).

<a name="cli-isolation-and-evidence"></a>
<a name="strict-control-comparisons"></a>

- **Exercise a real Pi:** [isolation](testing/cli.md#cli-isolation-and-evidence), [capture](testing/cli.md#settled-capture)
  and [strict comparisons](testing/cli.md#strict-control-comparisons).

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

- **Change or diagnose the harness:** [clean clone, isolation, reports, slow tests and retention](testing/harness.md).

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
