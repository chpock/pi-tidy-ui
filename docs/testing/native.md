# Occipital, v4 protocol and language hints

[Testing](../testing.md) · [Provision inputs](inputs.md) · [Release consumers](delivery.md) · [Palette tests](syntax-palettes.md)

## Syntax/native checks

Physical syntax controls use a disposable real-version extension/driver in one selected module
graph, injecting the prepared same-source artifact into the extension-owned
[download storage](../syntax/providers.md#acquiring-and-owning-the-local-process), not a
production runtime-mode flag.

Source version `0.0.0` retains its strict local-only rule. The current helper accepts `--stdio`
for framed stdin/stdout or `--subc CONNECTION_FILE` for shared mode; it has no `--config` launch
option. Keep test state isolated through the child's `cwd` and HOME/XDG environment while passing
only the supported mode arguments.

### Download and retention

Bootstrap regressions use an explicit agent directory and assert one cold download, warm reuse
across owners, unchanged settings and untouched legacy cache files; real installed consumers
additionally verify the executed path, exact helper bytes and obsolete-download removal with and
without optional packages.

Download-retention regressions exercise exact A → B → A release selection with explicit download
counts, cleanup on warm/installed hits, failed/cancelled-transfer preservation,
current-target/unknown-entry/symlink isolation, differently-cased filesystem aliases versus
distinct versions, ignored enumeration/deletion failures and subsequent retries.

Filesystem assertions run after acquisition settles, without cleanup sleeps or background
receipts. The actual-helper retention control parses a new Bash source through the already-running
old process after another release is acquired, then proves warm cleanup after process exit; report
real platform execution separately from injected Windows-style deletion errors.

The [retention contract](../syntax/providers.md#downloaded-release-retention) intentionally does
not promise transparent recovery from concurrent acquisition/startup races.

### Native suites and inputs

For an Occipital build or Rust test, [prepare the compiled grammar set](inputs.md#rust-and-the-shared-host).
Testing a staged CI executable without Rust needs no separate set. That executable already embeds it.

- In a provisioned checkout, run `make grammars` and `make test-grammars` for the independent compiler.
  Check patch order, relinking Rust inside Markdown and comparison against a separately supplied file.
- With Rust-enabled `INPUTS`, run `make test-rust` and `make check-native` for Occipital.
  These commands test the application against the prepared set. They do not run the grammar compiler tests.

To run only the vocabulary tests, pass the target name to the Rust test runner:

```sh
npm run test:rust -- --inputs "$INPUTS" --rust-test vocabulary
```

The `vocabulary` target compares the prepared dump with bytes in the executable built for the test.
It also checks the generated names with a separate traversal of the loaded grammars.
The byte check catches a different matching rule even if it uses exactly the same scope names.

Pass `--rust-test` once per Occipital test target. `reproduce` belongs to the other Cargo project;
use the [compiler commands](../occipital/grammar-maintenance.md#test-the-compiler-separately) for it.

After a grammar change, [compare the actual build output with a fresh compilation](../occipital/grammar-maintenance.md#check-the-application-build).
Verify the actual helper on standalone and embedded examples.
Check the scopes at the token's byte range, not just the language or names found somewhere in the file.
See [Grammar assets and compatibility](../occipital/assets.md) for the distinction between file bytes and interpretation.

Prepare a verified same-source helper for `make test-native`.
Add the [shared host](inputs.md#provision-the-shared-host) for both `make test-shared` and `make test-syntax`.
Use the former to check transports, semantic requests, host isolation and independent consumer palettes without a Pi terminal.
Use the latter for physical Pi scenarios, including those that use the shared host.
The `make test-installed` consumer needs the helper and registry archives prepared with `--archives`.

```sh
export INPUTS=/absolute/path/to/prepared/inputs.json
make test-native
make test-shared
make test-syntax
make test-installed
make test-focus TEST_FILES=syntax-work.test.ts,syntax-host-presentation.test.ts,syntax-host-work.test.ts,syntax-runtime.test.ts
```

See [syntax host SDK suites](host.md#syntax-host-sdk-suites) for the two host test scopes.

`syntax-terminal` selects all native and shared CLI entries, plus other CLI entries under a
`syntax` directory. This includes the native performance-frame controls. Identical stock `syntax-cards`
traffic/persisted references are lazily executed once per terminal mode, then closed and retained
only as detached deeply frozen evidence plus artifact location. Focused consumers build their own
missing reference; all feature-bearing processes and replays remain independent, and comparisons
use the original exact projections without additional normalization.

The shared `tests/fixtures/terminal/terminal-harness.mjs` support registers no tests; importing it does not
run the broad terminal suite. A focused entry still requires its own declared inputs. Structured-style
coverage checks actual RGB/font cells in write/old/new sources and the complete selected local palette across
unified/split frames, gutters, signs and semantic diff backgrounds.

### Shared transitions and palette selection

The shared transition fixture uses `scenario()`'s live markers (`SYNTAX_OUTPUT`, `x=1`, `x=2`) for
generic STYLE readiness and checks physical foreground cells against those recorded expressions;
`THEME_*` markers belong to the distinct saved-session fixture. Width and Pi dark/light changes
retain that independent palette without new source/style work.

The CLI picker fixture verifies selection on the palette page, which remains open after choosing
an item, together with the persisted local choice. Selecting a bundled palette for the whole card
need not preserve the previous Pi frame/background colors.

Use the [same verified Subconscious asset as CI](inputs.md#provision-the-shared-host).
Preparation records the extracted executable hash. The fixture launches it with no arguments,
private XDG `cortexkit/subc.jsonc`, runtime and connection files, and the current-source Occipital module.
It neither discovers nor installs a user service.

The real shared discovery/loss/owned-return control preserves the original three-call data prefix,
adds one real Bash turn to create useful recovery work, and checks four calls, four results, six
model contexts and unchanged peer dispatches, including actual owned-helper reaping. Linux
bubblewrap permits trusted connection-file ancestry; supplied-host presence alone is not shared
acceptance.

### Transport ownership and GC

Missing required helper or GC capability is a setup failure. Tests awaiting weakly owned transport
initialization or responses must retain that transport through the lifecycle, for example
`t.after(() => transport.close())`: awaiting its notification alone does not retain its owner.
Abandoned-owner GC controls deliberately omit that ownership.

`tests/product/syntax/providers/shared-fixture-ownership.test.ts` exercises the actual optional-import case
under mandatory forced GC without changing production timers/callbacks. The prepared
executable/version and child runtime receipts are authoritative, not an npm/npx wrapper's assumed
selection.

## Real protocol and resource checks

The v4 wire controls exercise both actual production transports and the pinned helper: descriptors
advertise the exact capability and operation sets, generic STYLE carries expressions without a
palette, and stale-version adapter rejection is distinguished from native admission rejection. The
shared-consumer control uses one real host and two public Pi themes to prove identical symbolic
rule results can paint independently without repeating SOURCE or STYLE.

The consumer waits for its public `SyntaxClient.whenSettled()` producer boundary, then checks the
ready display and counters once; the separate host-connection and process-reaping checks observe
external state and are not product readiness. Unmatched grammar contexts may inherit unstyled
expressions; classifier tests assert representative bindings rather than assuming every context is
colored.

The native crate has separate Rust correctness/format/lint checks. The scheduler delivery-loss
controls use the public `Scheduler` and `Ticket` boundaries: retain a queued request or one given
a worker quantum, release its owning scheduler without a reply, then exercise both polling and
awaiting the ticket.

Missing delivery must carry conservative started evidence, not a fabricated no-start guarantee.
Existing queue-expiry, cancellation and normal-delivery cases remain the independent contrast.
These bounded controls do not inject a worker panic or establish a real-process crash; transport
and process-lifetime acceptance are separate.

Its calibration examples and large-input cases are **not** an implicit prerequisite for each local
UI check. For local validation, scope tests to affected behavior, honor operator restrictions on
new traffic/measurements, and name any excluded required coverage in the working report instead of
calling a partial run the full suite.

Use the runner's `--skip` for exclusions: a negative `--pattern` can match a parent test and
thereby include the supposedly excluded child. `tests/harness/runner/test-filtering.test.ts` checks
actual top-level and nested body non-execution on the current Node executable.

Pure provider/controller/range/palette tests do not establish Rust or transport compatibility.
Protocol/font/resource changes require matching TypeScript and Rust vectors plus a real
SOURCE/STYLE round trip. SOURCE-hint changes additionally test exact `source_hint_revision`
negotiation before payload submission and memory/byte admission.

Real native/shared groups need their admitted same-source helper and supplied shared host;
selected checks cannot pass by skipping missing inputs. The palette-independent Rust resolver
tests also retain global exact-score declaration-order ties for null and qualified rules, separate
foreground/background/font-bit winners, explicit zero-mask inheritance, global and empty-context
behavior, cursor-local prefix reuse, workspace and maximum-depth admission, and cursor validity
after the resolver owner is dropped.

Parser context tests separately exercise zero-width clear/restore scopes without comparing against
removed native-theme behavior.

## Shebang and optional path

- **Shebang-derived file language**: Exercise the bounded alias detector and UTF-8 byte limit,
  direct and supported `env` forms, unknown/no shebang, malformed control lines, and explicit
  shebang-selected language over path, and path-only selection when language is absent.
  File-preparation tests must use authoritative `old=1`/`next=1` coordinates, verify one-side
  format inheritance versus two independently selected formats, propagate hints across omitted
  source fragments, and reject hints made visible only by display sanitization.

  Controller/protocol tests cover canonical language selectors, payload admission, exact
  `source_hint_revision`, absent/null/empty selector semantics, optional path and pathless text,
  malformed field shapes, stale same-source replies, and one-shot plus streaming resolution. Real
  owned stdio and shared-helper CLI controls must observe physical colors: split shared context
  uses the grammar for each displayed side, unified context uses the new grammar, and no-shebang
  remains an ordinary `unknown_syntax/not_started` fallback without an unexpected-error
  notification.

  Correlate successful v4 SOURCE and generic STYLE replies with the actual Python and shell string
  scopes, and require each painted string to match the selected local palette binding; relative
  equality alone can pass on fallback paint. Descriptor controls require the exact six advertised
  operations and reject the removed theme-refresh operation.

  The native corpus checks selected mappings of the 48-slot classifier, including receivers and
  calls in HTML-embedded JavaScript, declaration-owned parameters and grammar contexts without
  a matching variable scope.
  Check object-like macro definitions in C, C++, bare headers, Objective-C, Objective-C++ and fenced C++.
  Keep GLSL as a control: it also emits a preprocessor name but does not use the C-family rule.
  Require a positive measured-row count for the unique shebang fixture before asserting that
  width-only warm frames add no measurements.

  Do not substitute source-payload checks or in-memory renderer tests for the physical color
  assertions. Refresh the prepared source snapshot, run affected `syntax` groups and complete
  [full syntax acceptance](containment.md#ordinary-runs-in-pi) with the required native and shared inputs.
  Missing integrations are not acceptance.
