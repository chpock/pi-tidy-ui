# Palette validation and physical syntax colors

[Testing](../testing.md) · [Real protocol and language hints](native.md) · [Scheduling](syntax-work.md) · [Settings and preview](settings.md)

## Follow Pi and owned palettes

- The Follow Pi fallback check compares visible code foregrounds against the selected SDK's public
  `highlightCode` output and requires the card's neutral role only where the classifier emitted no
  foreground. The palette-recovery control supplies unstyled text explicitly; a Pi version that
  colors ordinary code text must not silently change the scope of that control.

- Real `highlightCode()` fixtures install the same active theme instance that their palette input
  samples and update both on theme changes. Loading a standalone theme alone does not initialize
  Pi's classifier; general bootstrap must not substitute an unrelated default theme.

Owned-palette resource regressions distinguish menu selection from card preparation: menu-only
preview must not open/read palette data, look up a card input owner, or start a provider; cold
card acquisition is measured through the actual bundled-file loader; a second live owner reuses
the funded store, and repeated paint visits perform neither file I/O nor owner lookups.

A warm explicit owner lookup is counted separately: it may acquire a new lease header, but must
reuse the compiled store without reopening or rereading the palette. The 100-choice churn checks
measure every settled retained-byte total against the non-palette baseline, exactly one current
palette input, the current-minus-initial controller selection identity charge and the matching
current semantic-display identity charge for the baseline entry count; entry count must stay
fixed, so the starting palette input and historical selections/displays cannot be hidden in the
allowance.

Authored TUI themes have different numbers of distinct role literals: account for the
independently counted current-minus-initial literal-table delta at 256 policy bytes per interned
style per existing display, not an arbitrary extra allowance. Ready-display pressure fixtures
admit the complete 28-role cold publication while still refusing its old/new peak and preserving
exact eviction receipts.

Separate tests verify exactly one 28-role compilation per cold owned store, zero on warm reuse,
old-lease validity during replacement and zero final retained bytes, plus refund/no-compilation at
each denied funding reservation. Run the relevant `settings` and `syntax` groups together when
changing palette selection, lease ownership, funding, or card preparation.

TUI authoring checks compare the 32-family/64-asset catalogue with pinned built-ins minus the
explicit transparency exclusion, validate all 48 regions/28 roles in both output modes, and retain
independent upstream vectors alongside generator reproducibility.
For `#define SCALE 3`, check the macro-name binding separately from the member binding even when the colors match.
Compare the name with both the directive and the number, and preserve function-like definitions and header colors.
Check curated Light inputs separately from the upstream baseline.
Verify that changes affect only the intended variants and that pinned inputs remain unchanged.
Compare actual neighboring token colors as well as foreground contrast on the panel and diff surfaces.
For sparse foreground overrides, compare only their reviewed neighbors after the prepared Pi encoder in truecolor and 256-color modes; keep exact authored RGB in the existing mapping expectation.
A contrast count alone cannot detect two previously distinct roles becoming indistinguishable.
Separate physical context-row checks distinguish plain numbers, unchanged-diff numbers, code surfaces and padding.
The runtime must preserve authored colors even when their contrast is low.

For [indexed backgrounds](../syntax/indexed-backgrounds.md), verify the selected index on actual cells, not just its decoded RGB.
Check that unlisted backgrounds still use the prepared Pi encoder and that indexed exceptions never change Truecolor or foregrounds.
Test ordinary and context rows separately. In Everforest Dark, expect 237 on context and 235 behind added code.
For comment changes, check the italic text and delimiters next to ordinary code as well as on both sides of a diff.
Check the line number and sign independently: tinting a number affects both modes, while changing an indexed background affects only one.
Check invalid keys, out-of-range and fractional indices, missing maps and stale revisions through whole-asset rejection.
Include an unaffected variant, replay and warm-render work counters.

`tui-theme.cli.test.mjs` checks independently transcribed GitHub Dark, Vercel Light and native
OpenCode Dark colors on real CLI cells in both terminal modes, including italic comments in
Bash/plain source/diff context, distinct numbers and surfaces, theme/resize work counters, native
Off and data-preserving saved-session replay.
In 256-color mode, the Vercel Light added-sign foreground must use index 65 in the actual terminal cell,
matching the prepared Pi 1.0.1 public encoder for `#368544`.

The diff readability test starts with saved Aura Light and switches palettes in both color modes.
It returns to GitHub Dark after Cursor Dark. Keep both observations under distinct capture names and result keys.
Sample the actual digits and signs, including numbers on green and signs on light backgrounds.
Check the emitted foreground and background together: a higher contrast ratio alone does not establish that the sign retained its hue.
For selected variants it checks the color, background and italics of both comment delimiters and the first letter of the comment.
It samples ordinary code, context, an addition and a deletion in each frame.
It checks the backgrounds of code, numbers and signs separately, along with the foregrounds of
the [adjusted numbers and signs](../syntax/opencode-tui-mapping.md#card-role-donors).
For example, GitHub Dark must keep the green number column beside dark gray added code in 256 colors.
In Everforest Dark, the number column and sign must not inherit the added code background.
The test also checks text, relative row positions, saved messages and unchanged highlighting counters.

A real menu test starts from saved legacy Aura Light, previews and cancels Ayu Dark without a save,
then confirms Ayu Dark with one settings write in both fullscreen and regular Pi modes.

Existing live syntax controls additionally execute real scripted tool traffic before replay. See
[TUI correspondence](../syntax/opencode-tui-mapping.md).

Follow Pi uses real public theme prefixes, not guessed theme JSON colors. Cover dark/light,
Gruvbox, neutral, indexed-only, partially known and default/faint inputs in truecolor and 256
colors. Generate indexed swatches with the selected prepared Pi graph's actual ANSI encoder, not a
generic xterm quantizer. Compare the source RGB with the color Pi assigns to the emitted palette
index and record the encoder version.

Compare final emitted colors, role-specific marker separation and contrast on already-fixed
code/diff surfaces. For Follow Pi, test truecolor and 256-color independently: each eligible
marker must pass separation and contrast after encoding in that mode, or keep its exact parent
binding. For bundled TUI palettes, use the same authored marker RGB without contrast repair.
Expect literal RGB in truecolor and the selected Pi encoder’s palette index in 256-color output.
The semantic-role physical test uses distinct public Pi inks in both output modes.
It checks receivers, members, calls, variables and punctuation in standalone TSX and HTML-embedded JavaScript.
For an object-like macro, check that the style selects `syntax-macro-name` and the cells use `toolOutput`.
The color alone cannot distinguish a macro from a member.
It also checks saved replay and confirms recoloring adds no SOURCE or STYLE requests.

A saved Pi 1.0.0 swatch is a reference for that encoder only, not the current test minimum.
Recompute against the complete finalized palette before emitting swatches. Inspect whole source at
normal size: numeric color distance alone is not visual acceptance. Include both Markdown-bold
forms with exact accent, opening/closing markers, nested italic/strike/link/code, fenced code,
lists, headings, links/images/reference definitions and repeated markers.

The owned-helper Follow Pi palette fixture serializes DATA calls only on its own `StdioTransport`,
forwarding each original request and options. This isolates visual correctness from
protocol-permitted `busy` refusal under bounded credit pressure; the fixture asserts a settled,
single-request transport and every SOURCE/STYLE dispatch admitted.

Keep this wrapper local to palette visual proof: admission/concurrency tests must exercise real
overlap.

Owned palettes must not borrow Pi fallback colors; a complete Pi fallback after owned-asset
failure must follow actual public Pi color changes. Host transition tests compare the exact
selected semantic binding ink against neutral card-code ink; merely matching any palette color
does not prove semantic paint.

Owned-palette acceptance reads real manifest-owned package assets, covers all 64 concrete IDs and
every output-quantized semantic/card role, and exercises known-file missing/corrupt data as well
as invalid/unknown IDs. Enforce the exact six-digit RGB form and reject a valid JSON payload
padded beyond the 32 KiB file cap.

Prove one bounded user notification plus active status/health issue on failure, release on
recovery, coherent prior-paint retention while a replacement fails, and Pi-color resampling only
while whole-card Follow Pi fallback is active. A static owned palette must remain unchanged across
Pi theme changes.

Funding-denial tests must prove the attempted acquisition actually failed, preserve the desired Pi
projection without reusing an owned lease, and include positive acquisition/denial counters plus
same-source recovery. Follow Pi's derived diff-surface contrast is checked through truecolor and
exact 256-color encoding, independently from helper-equality assertions; owned palettes instead
preserve authored TUI colors, including low contrast.

The real installer verifies its initial local Pi and owned-palette input paths; final-adoption
cleanup tests retain both funded-identity mismatch and late getter-throw controls.

## Native and shared color witnesses

Native-prefix physical assertions account for selected foreground-binding typography before
applying selector masks; the volume-boundary controls reuse the common `expressionAttributes`
expectation so authored TUI comment/keyword italics are not mistaken for a prefix-retention
failure. Neutral suffix cells still require the selected structural role's exact attributes.

Shared CLI semantic-color assertions must set `TIDY_UI_TEST_PALETTE_OBSERVE=1` and correlate
actual generic SOURCE scopes with returned STYLE contexts before checking physical cells; the
fixture records shared transport payloads only under this opt-in. Synthetic tool-result source
fragments may have no language hint, so tests must not invent a fixed language when resolving
their recorded contexts.

In saved Follow Pi replay, count the three bounded write/edit-side SOURCE requests separately from
the independent saved Bash SOURCE request; expansion and collapse deltas must name the exact newly
exposed or restored file fragments. Punctuation coverage also requires the observed semicolon
STYLE foreground binding to map through `SEMANTIC_REGIONS` to `syntax-punctuation`; deriving its
expected color only from the observed expression does not prove the category.

Await fresh public provider/effective-palette state and settled source/style publication before
reference captures; terminal silence or a completed SOURCE reply alone is not ready paint. The
acquisition-gate regression keeps Pi quiet before actual helper publication. Diagnostic source
ownership follows the current public `SyntaxRuntime.attach`, including a native-disabled
reinstall, rather than the last native classification.

Track legitimate source correction and incompatible/incomplete recovery separately from ordinary
appends and missing-style resolution; a palette change must not restart parsing. Bridge-install
counts alone do not measure thrown/invalid Pi-classifier invocations; focused work tests cover
those paths directly.

- The actual-native owned-palette burst seeds its 20 complete sources one at a time and requires
  `whenSettled() === true` after each. Before the 100-choice warm interval it verifies every key's
  provider acknowledgment, exact complete source version and published complete display at the
  initial palette.

  A single local `flush()` does not guarantee remote admission:
  [DATA admission](../occipital/protocol.md#admission-and-scheduling) may refuse work for physical
  job or byte capacity.

- Owned-palette input acceptance uses test-only, scoped observation of package-file opens/reads,
  `PaletteInputOwner.prepare` calls and existing `DataBudget` statistics. A menu-only preview must
  cause no palette open/read or input preparation; requesting the selected card supplies a
  positive cold-read control; a successful warm owner lookup may acquire a lease but must not
  reopen or reread the asset.

  The second-owner warm interval performs the same accepted visit plus `useful(owner, revision)`
  render enrollment as production for both live owners, settles the controller, and requires
  unchanged file-I/O, lookup, lease-byte, preparation-receipt and SOURCE/STYLE counters. A
  separate 100-choice live-card loop checks retained bytes and semantic-entry count at every
  settled point against the non-palette baseline plus the current input, not the history of
  selections.

  The owned-role compilation counter is restored in `finally`; cold preparation compiles one
  immutable value per card role, warm reuse compiles none, and each funding refusal must refund
  without compiling. These are focused local test counters, not production instrumentation or a
  heap-allocation profiler.

- The real shared-host Follow Pi CLI test runs independently in regular and fullscreen modes. Each
  mode exercises live Pi-origin paint and light/dark palette rebinding, then replays the saved
  session in a fresh process over the still-running shared host. Replay may take one finite Pi
  source capture per restored file fragment; every capture must receive shared SOURCE parsing and
  current Pi-origin paint.

  It must preserve tool output, perform no model/tool calls, publish actual SOURCE/STYLE results
  and add no warm SOURCE/STYLE/palette work or additional Pi source capture/projection. Its
  counter record separates positive replay SOURCE/STYLE totals and per-fragment Pi
  captures/bridges from palette/warm deltas; connection-acquisition counts alone do not establish
  whether useful work ran.

  The test requires the prepared native helper and shared host, and complements rather than
  replaces the separate shared suspend/recovery cases.

The saved AFT read visual checks require successful actual SOURCE and STYLE replies before
checking physical semantic ink. A helper error, including bounded-queue expiry before execution,
fails the test at that precondition rather than yielding a successful skip. The physical color
checks remain required for acceptance, with no assertion retry, successful-repaint polling or
queue-limit change.

## Grammar, corpus and live/replay paint

Audit grammar-scope names against the [static vocabulary](../occipital/assets.md#extracting-all-static-grammar-scopes)
that Occipital derives from the prepared set.
Inspect the pinned definitions, context relationships and selector precedence when names alone do not explain the result.

A finite corpus neither defines that vocabulary nor proves exhaustive language coverage. Focused
regressions exercise the actual classifier's changed mappings and font composition; a mismatch in
rules assembled from proposed expectations is not baseline-classifier failure evidence. Use the
prepared test runners; scope dumps are optional diagnostics, not a separate acceptance
prerequisite.

The shared `crates/occipital/tests/fixtures/follow_pi_corpus.json` is checked by the Rust
context/vocabulary test and by `tests/integration/native/syntax/follow-pi-scopes.native.test.ts`,
which is catalogued in the syntax feature group and exercises the current production Pi rule
definition through the native helper.

The Rust check verifies byte coverage and generated-vocabulary membership for those concrete
parses; it is not an exhaustive inventory or semantic mapping proof. For its TypeScript case, it
also asserts the actual pinned grammar's `variable.parameter.ts` declaration versus
`variable.other.readwrite.ts` use, and the `meta.object-literal.key.ts` wrapper present on a
quoted property key but absent from an ordinary string value.

Keep classifier expectations independent of rule construction. The native test's controls protect
JSON key versus string, shell command versus variable, parameter-token current binding, and nested
Markdown typography. It starts admitted work with one host-style `flush()` and then awaits
`SourceExecution.whenSettled()` for producer-owned completion and notification delivery; repeated
flush/readiness polling and native job counts are not completion evidence.

The TypeScript object-key-versus-string expectation is a positive classifier assertion: the source
has a distinct property-key context, and the common rules map its key text to a distinct property
semantic slot before the Pi adapter binds that slot to `syntaxVariable`. Parameter declarations
and ordinary variable uses likewise remain distinct semantic slots at the common-classifier
boundary, although Follow Pi maps both to the same public role/ink. These controls verify
classifier identity separately from final color equality.

Real regular/fullscreen cards, unified/split edits, live and saved-session replay,
preview/cancel/confirm, external settings, theme switches and cached rollback must preserve source
text and coherent per-card paint. For shebang-derived language selection, cover real edit/write
over owned stdio and shared service with an extension that selects a different grammar; one-side
hint propagation; independent old/new hints; split shared-context colors from the displayed side
and unified shared-context colors from the new side; explicit language overriding known path and
Plain Text; path-only selection when language is absent/null/empty; pathless explicit language;
expected unknown-format no-start; malformed-hint rejection; and rejection of an older helper
before SOURCE.

Use observable SOURCE/style/measurement counters to prove a changed first line triggers the
required new SOURCE work, while warm frames and width-only changes do not; verify that the initial
measurement count is positive for a unique shebang fixture marker so unrelated measurements cannot
make a zero-delta check vacuous.

Native Off/On keeps its existing release/re-admission semantics. Both edit panes switch
atomically. Check cold file upgrade behind newer owners without clicks, canonical fallback
authority while SOURCE is pending/uncertain, stale publication rejection and warm/width-change
zero-work controls.

A selected palette rebinds retained expressions locally and cannot resynchronize already-parsed
source merely to change colors; only missing or evicted compatible expressions require STYLE.
