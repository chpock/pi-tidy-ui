# Edit and write cards

[Testing](../testing.md) · [Shared preparation](file-preparation.md) · [Physical CLI and replay](cli.md) · [Host fixtures](host.md)

## Cards and native data

### Stock Edit

- **Edit cards**: Actual built-in successes/failures; argument-streaming and executing gates;
  final failure summaries; old/new syntax including multiline tokens and hidden opening context;
  metadata formats/hunks/numbers; context cap and omission rules; one-sided unified/mixed split;
  semantic/contrast-bounded code and number/sign backgrounds; neutral/missing hints;
  saturated/indexed gamut edges; empty-pane/right-padding paint; native click expansion.

  Check stock Edit against the SDK for a mixed replacement, an insertion and a removal.
  Compare the acknowledgement, numbered diff, unified patch, first changed line and resulting file bytes.
  For a missing match, check the exact rejection and verify that the file did not change.

  Feed the three saved successes to Pi components without executing Edit again.
  Check the numbered changes at 120 and 121 columns, the mixed replacement's split threshold
  and reuse on repeated renders at the same width.
  Keep constructed proposals and helper-generated patches separate: they test source selection
  and alternate metadata formats that the stock responses do not distinguish.
  Counting distinct emitted backgrounds on wrapped rows checks the colors, not how often they were computed.

  After each restored terminal's last interaction, verify the original session path and the
  absence of new model requests, tool calls and results.
  Compare the original session bytes again after each replay series, including the minified case.

### Stock Write

- **Write cards**: Actual stock creation/empty-file fill/replacement/clearing/failure; isolated
  compatible metadata shapes; Created/Edited/Replaced/Wrote classification before context
  projection; no-op/truncated/malformed/hidden cases; full available numbered source without diff
  signs/tint; shared diff geometry/syntax; native expansion and lifecycle/replay controls.

  Verify the four successful stock Write responses against the SDK in order: create a file,
  fill an empty file, replace existing content, then clear the same file.
  Check each file on disk and the absence of diff metadata independently of rendering.
  Feed the verified responses to Pi's tool components without executing Write again.
  Check that only the changed source rebuilds and that the owned views avoid native rendering.
  After the last UI action in each replay, check for new tool calls, results and model requests.
  Compare the original session bytes separately.

  The test-only capture gate enrolls only currently useful write owners and retires them on
  pause/removal; weak owner identity prevents a late old-owner retirement from removing a
  same-call replacement. Hidden zero-row cards remain excluded, and capture must still match the
  complete set of framed writes.

### Diff computation and bounded previews

- **Edit computation**: Complete minified source and ANSI growth bounded by supplied style-command
  lengths and glyph count; monotonic prepared-coordinate/range work; palette-generation colors;
  validation-only uncached spacing/rejected input; local malformed-diff rejection for known edits
  and native fallback for unknown formats without a supported outcome; large changed blocks.

- Edit/write checks cover both saved diff formats, numbering, one-sided versus mixed changes
  across all hunks, context projection, unavailable gaps, hidden-context syntax, plain
  Created/Wrote sources, empty/no-op/truncated/malformed metadata and
  source-versus-submitted-content distinctions.

  Bounded-preview tests also compare a complete short malformed hunk with a genuinely cut hunk,
  count the physical input-row cap including headers, verify a hidden suffix adds no retained
  descriptor funding or classifier input, preserve tabs/Unicode/control sanitization on the
  visible prefix, prove preview-to-full source preparation includes the newly exposed suffix, and
  prove accepted full-to-preview demotion releases full display/source charges, invalidates the
  old measurement, and lets the old display-row array and a real measured region be collected
  through WeakRefs while the owner, original full arguments and bounded preview remain live.

  Pending tests use Pi's standard `edits[]` shape as well as the legacy top-level pair, prove
  array precedence, and stop work at the shared per-call unit/row bounds. Final-error tests prove
  array precedence and retain all funded saved entries and text beyond ten entries, 8,192 units
  and ten rows, without target-file reads; the denial control retains only its bounded
  unavailable-details message.

  For a rejected diff on a known edit, keep the heading and notice and test diagnostics in both views.
  Verify four visual error rows, the separate hidden-error count, warnings skipped during selection,
  and bounded formatting of long messages. Keep the `write` notice control unchanged.
  Check streaming and failure routing before diff inspection, execution-only animation,
  whole-summary error paint, and native visibility/override/image guards.

### Automatic file-view window

- The automatic file-view window is the rolling latest ten eligible attached write/edit owners across turns.
  Test a grouped edit as one owner, including eligible stopped Hashline calls and cards whose views are identical. Deletion-only, move-only and unchanged-only summaries do not qualify.
  A live view stays bounded until the matching completion and final outcome have both arrived. Demotion happens at `turn_end`; empty and non-file turns leave the window unchanged.

  The focused `file-preview-state.test.ts` also pins missing/mismatched completion rejection,
  owner-record replacement, attached-owner filtering, reverse-order success recency, late
  completions after turn end/reset and pruning candidates after their weakly held owner is
  collected. Turn start/end share the clearing of pending/current-turn successes; reset
  additionally clears manual and automatic history.

  Record successful attachments before hidden/native presentation guards so completed hidden or
  explicit-native file calls still occupy recency slots without changing how they render; apply
  the ceiling to attached final-success candidates, and do not backfill an older demoted card when
  a recent owner is removed.

  Restored history starts bounded. Verify 3+2-turn accumulation, 9+2 retaining only the newest
  ten, a batch above ten and reverse completion order; manual per-card choices, global Ctrl+O and
  selection-safe clicks remain independent.

### Foreign renderers and export

- Compatible third-party write/edit result shapes must retain their saved-data cards with original
  callbacks and producer state untouched. Cover visible foreign self-shell, genuinely empty
  self-shell at actual width, and mixed stock/foreign call/result pairs. These controls prove
  presentation compatibility, not zero native callback work; only the exact Pi 1.0.1 public
  tool-renderer resolver may defer/evict stock callbacks.

  Keep its stock laziness assertions separate. A mixed pair must also retain an
  already-materialized deferred stock half across custom presentation, while a complete
  exact-owned pair may release its native cache. The direct SDK `createToolHtmlRenderer` callback
  control keeps HTML-renderer and TUI owner state distinct even for equal tool-call IDs, leaves
  host renderer state untouched, and releases superseded native children when a custom preview
  takes over while Pi still owns old mouse-layout wrappers.

  Separately, Pi's real `/export <path>` command template-renders `write`/`edit` from saved
  session data; it does not invoke their deferred TUI stock callbacks. Its real-CLI control
  decodes the embedded session payload to check the full saved write call tail and matching
  result, verifies session bytes/model/tool traffic are unchanged, and keeps positive native
  callback evidence in the separate Appearance-Off TUI control.

  Measure the following tool's gap from the same classification as the rendered predecessor.
  For established edits with rejected diffs, assert owned spacing and an inert click if both views match.
  Preserve native delegation controls for genuinely unsupported foreign results.
  Distinguish cache release from obsolete callback retirement: genuine native callback replacement/invalidation must reuse the current
  owner component/state, and the first completed native edit frame must reflect the available call
  plus successful result.

  Test native→custom→native without new callback regeneration or global invalidation. Throwing
  native callbacks/components must produce bounded non-sensitive fallback and a visible
  runtime-health issue which a later successful callback generation clears. Renderer-transfer
  tests must preserve the accepted display/ticket across a transient clear and reattachment, apply
  source changes made while detached on that same ticket, release ownership after actual removal,
  and avoid rebuilding extension layouts during direct detached renders.

### Paint reuse and eviction

- File paint identity includes whether retained source slots match the current card version; a
  mode change can make otherwise identical source temporarily ineligible, then eligible after
  local preparation. Keep Pi-following and owned-palette preview→full→preview controls with the
  actual semantic foreground, exact full text/returned rows, no extra Pi/SOURCE/STYLE work, and
  unrelated source jobs held.

  For grouped edits, force the shared budget to evict a first-section snapshot before replacement, expansion or collapse.
  Verify the exact current syntax ranges for visible edits and count SOURCE requests per file.
  Changed inputs, incompatible classifier assets, late STYLE replies and Native Off exercise the boundaries of reuse.
  Also evict during a sibling SOURCE or STYLE request, with and without denied paint funding.
  An old paint map with the same number of entries does not establish coverage for the new text.
  On real Occipital, record outbound SOURCE requests separately from parser work; the final colors alone cannot detect a redundant parse.
  In the [two-file example](../syntax/prepared-cards.md#prepare-the-full-display-classify-an-explicit-prefix),
  compare the submitted bytes, not just the path or length.
  A tail-only change must update the display without a second request for the unchanged prefix.
  Change the prefix at equal length as a positive control and repeat the tail change without eviction.
  Check an in-flight request separately: a hidden successor cannot add a newline beyond the byte limit.

  This file-only identity must not change Bash projection/warm-prefix behavior. Check independent
  diff backgrounds and actual emitted foreground contrast with dark/light, Gruvbox, saturated,
  indexed and unknown colors. Cover Unicode/control/tab safety, tiny widths, unified/split layouts
  and all source rows.

  Count source preparation, glyph work, palette builds and warm reuse separately; cover
  argument-spread-sized changed blocks and validation-only spacing/rejected clicks.

- Retain sparse/minified and dense algorithmic edit controls; a physical sparse case does not
  replace dense SDK complexity checks. Compact-summary controls cover punctuation, long words,
  arrays/objects, bounded masking, failed paint, continuation clicks and native expansion without
  overriding intentionally hidden renderers.

## Hashline results and producer contracts

The SDK cases reuse deterministic [AFT fixtures](https://github.com/chpock/pi-tidy-ui/tree/main/tests/fixtures/tool-adapters/aft/edit) without loading AFT.
Use them to check the bounded request label, saved outcome, selected view and actual card rows independently of the installed producer.
The [independent producer check](https://github.com/chpock/pi-tidy-ui/tree/main/tests/integration/aft-edit) runs real AFT and compares the complete normalized result and disk effects for every recorded scenario. A producer change can fail that check while the UI cases still pass.
After a change in AFT, inspect what changed before updating a fixture. Keep intentionally malformed responses synthetic.

Keep the live catalogue strict even when two responses would look identical.
For example, losing `remove_file` can leave the same minus rows in the saved diff while making the effect unknowable.
Keep both historical and corrected spellings of colliding Unix paths as UI inputs, never as two acceptable producer answers.
On malformed results, check both views for broken frames, raw controls and unintended conversions such as `[object Object]`.

### AFT Edit in a real terminal

For changes to AFT Edit integration, renderer ownership or the pinned producer pair, run the
[local AFT Edit terminal suite](ci.md#local-aft-edit-terminal-check).
In each mode (Default and Hashline), Pi reads `a.txt` and edits its first line with real AFT,
first without pi-tidy-ui and then with it enabled on the same initial bytes.
Compare arguments, results, both tools’ effects on disk, the three model contexts and saved messages.
Only known per-execution metadata may differ between live runs.

Reopen the original pi-tidy-ui session in a fresh Pi process.
Check the expanded Edit card on the physical screen, including the path, changed lines,
signs, text colors and diff backgrounds, both live and restored.
Verify the original session bytes and file contents before and after closing replay.
The replay journal must contain no tool calls, results, model requests or provider errors through shutdown.
These two fullscreen cases do not cover regular layout, moves or refusals.

### Streamed Hashline requests

For [streamed requests](../edit-card-spec.md#recognizing-an-append), distinguish the Pi support floor
from the availability of parser evidence.
Run the [delivery suite](https://github.com/chpock/pi-tidy-ui/blob/main/tests/product/tool-adapters/aft/edit/pi-hashline-stream.test.mjs)
through the packaged Pi CLI. An ordinary Node import can load a different parser.
Set expected work counters from the selected Pi version, not from the presence of an export:
otherwise a missing observer could pass as a successful fallback.
The packaged OpenAI Responses fast path is required on Pi 1.5.0 and newer, including the selected nightly version.
Pi 1.0.1 and unmarked streams use the fallback.
For a 200 → 210 UTF-16-unit append, both paths must parse 10 units.
The fast path must compare zero old units; fallback compares 200.
Count label builds and wraps separately. Copied snapshots preserve the label but must fail the fast-path assertion.
Losing the replacement signal must also fail the reset check.
Check equal-length replacement, a correction exposed by a sibling call and final arguments separately.
Repainting or resizing must not repeat either scan.

### Reproducing grouped edit boundaries

These are diagnostic scenarios, not additional cases in the two-mode terminal suite.
Use [isolated Pi and tool inputs](ci.md#local-aft-edit-terminal-check) and the [CLI comparison rules](cli.md#strict-control-comparisons).
Record the actual versions and distinguish real tool results from changes made by the test driver.

- **One call versus many files.** Edit twelve files in one Hashline call, then make nine newer eligible calls and a standalone deletion.
  The first card should still be open after turn end. A tenth newer eligible call demotes it as a unit.
  Check the eight titles and four-operation hint, not just the number of visible diffs.
  Reopen the session and compare the first preview with the result of expanding and collapsing the entire group.
  Use Ctrl+O in both terminal modes and test clicks on later sections in fullscreen.
- **Identical parser input after eviction.** Start twice from `# old` in `notes.md` and `print("old")` in `script.py`, each with a final newline.
  Use real read tags for a two-file edit in each run.
  Replace the first Markdown line with `# `, 10,924 copies of U+0085 and one ASCII marker (`X` or `Y`).
  Replace the Python line with `print("FIRST_CAP")` or `print("SECOND_CAP")` respectively.
  Verify both files on disk and require the saved results to include both diffs.
  The Markdown line occupies 21,851 UTF-8 bytes before [display escaping](../edit-card-spec.md#accepted-saved-formats) and 65,547 afterwards.
  Its last character changes outside the 65,536-byte prefix.

  Restore and expand the first result with Occipital ready. Record the exact submitted prefix.
  Apply budget pressure and verify that the parser snapshot is gone while the card still has matching paint.
  Give the mounted component the second real result without editing the session or running another tool.
  This controlled replacement tests reuse on the same card, not two different calls sharing a cache.
  Check the updated Python line and match outbound requests to parser counters by ticket and source key.
  Only the changed Python side should dispatch and parse, with one 19-byte tail and no committed lines.
  In an isolated negative control, disabling only the bounded-prefix comparison should add a request and parse for the identical 65,536 bytes.
  Check unchanged session bytes and the absence of tool and model traffic in both replays.

### Edit decision labels

The [AFT Edit tests](https://github.com/chpock/pi-tidy-ui/tree/main/tests/product/tool-adapters/aft/edit) use short labels for rules that span multiple examples.
For example, `A12` identifies a failed source removal during a move; `HF3` identifies one input that exercises it.
One input can check several rules. A label does not mean the case ran against a live producer.

Default cases DF4, DS4, DR6 and DG10 cover explicit `noOp` results for text, symbol, range and glob edits.
Check both views and the recent-card window. Keep rollback, zero counts alone and saved 0.74.0 errors distinct.

| Labels | What distinguishes the cases |
| --- | --- |
| L01–L07, L11, P01 | [Request label](../edit-card-spec.md#hashline-request-label): names, provisional headers, grouping, moves, line context, quoting, lifecycle, recognition and pending detail. |
| L08–L10 | [Append detection and reuse](../edit-card-spec.md#recognizing-an-append), independent [scan, name and display limits](../edit-card-spec.md#hashline-request-label). |
| R01, F01 | [Default rollback](../edit-card-spec.md#metadata-and-scope) versus an [applied operation without a continuation tag](../tool-adapters.md#file-identity-and-effects). |
| X01, M01, G01–G09 | [Deletion and move summaries](../tool-summary-spec.md#hashline-result-summaries), [mixed sections](../edit-card-spec.md#one-card-with-multiple-sections), returned order and whole-operation clipping. |
| V01–V03, W01–W03 | [First body, operation count and title limits](../edit-card-spec.md#group-preview); [live opening, recency and whole-card interaction](../edit-card-spec.md#interaction-and-retention). |
| B01–B02, B07–B08 | [Unchanged text](../tool-adapters.md#file-lists-and-line-counts) alone, among changes or under a shared size limit. |
| B03–B06, A15 | [Omission](../edit-card-spec.md#missing-and-unreadable-diffs) in a group, [alone](../edit-card-spec.md#successful-edit-with-an-omitted-diff), or after a stop. B06 contrasts a historically missing body with an explicit omission. |
| A01–A04, A10–A14, A16 | [Stopped execution](../edit-card-spec.md#stopped-execution): confirmed work, warning, reserved place, opening, failed writes, deletions and both move steps, including unchanged prefixes. |
| A05–A09 | [Diagnostic preview](../edit-card-spec.md#diagnostic-preview): filter, scan, hidden count and width-dependent text. |
| A17–A20 | [Backup, state check, durability and unknown cause](../tool-adapters.md#identifying-the-stopping-point). |
| A21, A24–A27 | [Conflicting claims, unknown effects, known subsets and damaged lists](../edit-card-spec.md#hashline-file-outcomes). |
| A22, A28–A29 | [Returned spelling, ambiguous effects and normalized path matching](../tool-adapters.md#file-identity-and-effects). |
| A23 | [GitHub comments](../tool-adapters.md#github-comment-edits), outside file coverage. |
| D01–D04 | [NUL and separator projection](../edit-card-spec.md#accepted-saved-formats); [rejected diffs](../edit-card-spec.md#missing-and-unreadable-diffs) in a group or a single edit. |

## Actual stock calls, exports and replay

CLI edit controls cover builtin dark/light and the isolated Gruvbox fixture, narrow/unified/wide
layouts and regular/fullscreen same-session replay. Palette checks measure final physical RGB
contrast for code, numbers and signs, preserve original foregrounds, and export small SVG color
swatches plus numeric metrics under local terminal artifacts.

These are terminal-cell color evidence, not pixel-identical graphical-terminal screenshots or a
universal accessibility certification. The minified CLI control changes one final digit in a
16000-character line and verifies complete old/new source rendering, physical colors, warm
counters and exact traffic/replay; it does not benchmark Pi's word-diff algorithm.

Dense substitutions at 400/800/1600/3200 repetitions remain in the unit regression with
grapheme-work and ANSI-growth counters. Unit controls additionally cover file-type dispatch beyond
the CLI TypeScript/HTML files, alternate metadata shapes, impossible tiny glyphs and native
image-protocol fallback.

These are distinct layers, not exhaustive parser or graphical-terminal coverage. Compact-preview
CLI fixtures use CJK and combining characters for physical Unicode checks; joined-emoji
preservation is additionally asserted in unit/source rows. The default headless Unicode 6 provider
measures a joined family emoji as four cells while Pi measures two, so exact physical joined-emoji
width is not claimed by this harness.

### Live and restored file views

- Real stock edit/write operations and representative metadata fixtures are separate controls. Use
  actual Pi 1.0.1 and current Pi, regular/fullscreen live and same-session replay, widths
  including 24/100/140, Ctrl+O, native appearance off/on, native tool overrides and `/reload`.
  Pi's regular TUI mode does not parse SGR mouse input; run selection-safe pointer-click controls
  only in fullscreen, and use Pi's actual global Ctrl+O key in regular mode to compare full and
  bounded presentation.

  Restored history starts with bounded file previews and validated result titles for supported
  metadata; assert its visible rows and physical ink separately, then deliberately select the full
  owned view before comparing complete live/replay colors or body rows. For source-replay checks,
  keep initial capture/SOURCE counts separate from expansion work.

  Derive each expected full input from the complete plain write or from the saved diff and its
  visible context. Assert that exactly the changed inputs are submitted. On collapse, changed
  inputs must match their exact initial bounded excerpts; unchanged inputs add no requests in
  either direction.

  Prove full physical content after it settles, compare warm frames to the full-view baseline, and
  keep subsequent warm-preview frames quiet. After appearance re-enable, assert the Pi expansion
  state actually retained: compare the bounded preview when collapsed, or the full owned view when
  expanded, and only then compare matching rows.

  A same-live-session `/reload` may retain expansion but restore Pi's `argsComplete=false`; for
  failed edits, compare against a native replay in that same restored phase rather than a
  live-native `argsComplete=true` result whose preflight and boxed error layout differ. A separate
  real-Pi write history executes 12 successful files in one turn, an empty turn and one more
  successful write; it checks the newest-ten rotation, an older manual full-view choice across the
  empty turn, all-preview replay, exact saved tool/session data, and records observed full-redraw
  and scrollback-clear counters in fullscreen 100×240 and regular 100×40 without imposing a timing
  or zero-redraw threshold or promising scrollback preservation.

  Large hidden-suffix equivalence remains a controlled source/unit proof; the real CLI
  large-source gate separately verifies bounded source traffic. `nativeRenderCalls` counts host
  component frames, not stock callback preparation; measure warm render deltas from the baseline
  immediately after final On, because Off legitimately renders native components.

  A new replayed session starts in bounded preview. Global Ctrl+O also expands other Pi tools;
  compare their actual full output against native controls instead of applying compact-summary
  border assertions to expanded tools. All successful file cards, HTML cells and session data
  remain compared.

  When both captures use the same full-view geometry, compare the original styled rows directly;
  use body-only comparisons only where the header legitimately wraps at a different width, with
  exact physical panel snapshots retained per width. Separately verify fixed service-row,
  omission, unavailable and click-hint bounds after Output padding at widths 1, 2, 24, 60 and 100;
  include regular-mode physical rendering so the stock renderer cannot throw on an overwide row.

  In regular mode use this real global key because Pi does not dispatch SGR mouse events there;
  fullscreen retains the individual selection-safe click controls.
  While a write is pending, expand it with Ctrl+O and check the bounded excerpt of submitted content.
  After a final failure, check that the expanded view shows the saved error code (such as `EISDIR`)
  without the proposed file content.
  If preparation or measurement is refused, check the bounded unavailable-details message instead.
  Compare native output separately.

  Owned file clicks change the file-view choice without claiming to set Pi's `node.expanded`;
  stock-native expansion remains a separate control. The lifecycle smoke retains an exact
  same-session Pi-native full write/edit reference with Appearance Off, separate from pi-tidy-ui's
  custom full view under Appearance On.

### Deferred native work and denied geometry

- During custom file views assert zero stock write highlight-cache/edit diff/preflight invocation
  and retain positive native plus HTML export controls. The real minimum-host startup/lifecycle
  CLI can enable a test-only observer on the internal `DeferredRenderer.materialize` method in the
  same extension module graph, before any tool component is constructed.

  It records effective per-tool/per-slot stock preparation attempts only when the wrapper is live,
  has no materialized child, and retains its invocation callback; each extension epoch is checked
  independently across reload. The probe verifies zero attempts through custom
  construction/rendering and a positive callback path through Appearance Off or an explicit native
  override.

  Its prototype identity and positive control fail closed; a zero count alone is not evidence, and
  the probe says nothing about arbitrary foreign callbacks or a raw renderer pair. File
  preview↔full transitions that reuse identical text must regain current-version paint while
  unrelated native jobs are held, with no added Pi classification, SOURCE or STYLE.

  For an already accepted full logical file display, repeat same-width denied geometry grants and
  count `CardSources.updateDisplay` separately from geometry attempts: source preparation stays at
  zero additional calls, each frame retries geometry, and ordinary funded recovery uses the
  retained display.

  A geometry-grant denial does not prove paint was reached. Pending/error files use owned bounded
  summaries and do not invoke stock renderers merely because `expanded` is true; test actual
  updates, collapse/reopen, missing-path pending work, and saved error access. Collapsed and warm
  layouts must not traverse result text; pending full details retain only the bounded excerpt, and
  final-error sources are enumerated for funding before joining/measurement after the funded cold
  input/mode transition.

  Resize and following-sibling spacing reuse the prepared detail, while funding refusal retains no
  copied body or hidden native layout. A collected expanded-error owner releases its funded
  receipt without a per-turn scan of all retained error cards. Denied final-error details show a
  bounded details-unavailable marker, distinct from a full successful-card funding refusal.

  A native edit may have an asynchronous live preflight error preview absent from replay; native
  override comparisons use same-session native replay rather than erasing this distinction.

### Truncation and unavailable lines

The truncated Edit checks use the saved AFT-compatible shape: successful result, explicit
truncation, no patch or diff. The SDK checks zero source preparation, saved diagnostics before and
after clearing the layout cache, and recovery when the same result object later supplies a diff.
Real Pi replay checks the warning stripe, notice and comment foregrounds, the blank separator and
wrapping, an inert fullscreen click, and unchanged rows under Ctrl+O.

The saved session bytes and model/tool traffic stay unchanged. This is saved-shape coverage, not
AFT execution.

Check two stock Read responses against the SDK: a byte-capped read with surviving text and an
oversized first line with no returned file text.
Select the expected response by the installed SDK version, not by inspecting the returned fields.
For these two text results, Pi 1.0.1–1.0.3 omit `structuredContent`.
Starting with Pi 1.0.4, require it to equal the full expected text block, including the notice.
Use the complete result for live display checks.
Pi stores `content` and `details` but not `structuredContent` in the tool-result message.
Seed regular and fullscreen replay with that saved form without repeating the SDK calls per mode.
Check the exact warning cells, the submitted-text fallback for constructed Write metadata and
the captured AFT range that delivered every requested line despite `truncated: true`.

A compact Read summary shows only the warning label.
The expanded card and the no-text panel show the reason inside the warning, which can wrap.
The [saved-result SDK controls](https://github.com/chpock/pi-tidy-ui/blob/main/tests/product/summaries/file-truncation.sdk.test.ts)
verify Default and Hashline scan and size limits, normal EOF, literal lookalikes and same-object changes.
Select captured, historical and synthetic AFT Read examples explicitly, without falling back between catalogues.
Check the visible row count against the saved text, not just `lines_read`.
Reject a Hashline line-limit notice with an inconsistent interval or missing `read_output_frozen`.
Check both representations of a zero-row scan gap separately from an empty file.
Pass the same result object to the work observer and the SDK, including on retries.
For the zero-row scan warning, compare the captured single text block with a constructed two-block result.
Joining those blocks with a newline reproduces the captured text, but only the single block qualifies for the warning.
For a warning candidate with returned rows, require a positive scratch grant before verification.
Withhold the warning on refusal, inspect no numbered rows on that attempt, and verify the unchanged result on an eligible retry.
Count scratch verification separately from the construction charge on expansion.
Unchanged updates, rendering and width changes must not repeat compact verification.
Replayed results leave the session bytes unchanged and produce no model or tool traffic.

### Preview versus full-view replay

The fullscreen identical-view replay control runs real built-in write/edit calls and reopens the
saved session. The saved Edit has an undisplayed opening and closing comment line. Assert the
actual native requests include the hidden opener and the LF after the last shown line, but not the
hidden closer.

The same rows and syntax input must survive Ctrl+O. After positive native SOURCE and STYLE work,
repeated clicks in both accepted views must preserve physical cells and add zero file
preparations, body builds and SOURCE/STYLE requests. The SDK independently asserts the exact
classifier input for preview/full, numbered/unified and Edit/Write, using native requests and the
Pi fallback callback.

It checks a clipped line, an omitted interior row, and an unused discontinuous fragment. It
contrasts inert clicks with wrapping, preceding UTF-8 context over the preview budget, and
different diagnostics (including a same-object update that changes only the preview notice). The
separate owned and shared Follow Pi replay controls require one SOURCE for the changed Write input
at each Ctrl+O transition, and zero for the two unchanged Edit inputs.

### Reusing call and geometry facts

The call-state replay control counts actual `prepareFile` entries and classification outcomes
separately from native SOURCE/STYLE and layout counts. Cold saved writes must construct only
bounded previews and establish each result class once. Opening one preview builds one full body
using that class.

Closing it builds a bounded preview with the same heading. Cold replay must also establish the
numbering and mixed-change facts once per call. Later view switches pass those same facts to each
body build without deriving them again. Warm physical frames add no builds, class evaluations or
geometry-fact calculations.

Reopening builds the released full body with the known class and shared facts. The lifecycle smoke
compares the same bounded rows and titles before expansion and after the second Ctrl+O. File
preview tests cover raw-unit and row stops, including CRLF at a cut. A same-object hidden suffix
can change a title or revoke it when the remainder is malformed.

SDK controls start in each view, switch at 120 and 121 columns, and require one calculation for a
mixed diff with a late five-digit coordinate. They also replace saved metadata and submitted plain
content in place, require new facts, and check that refusal and superseded preparation cannot
publish geometry for the wrong body.

A 101-row plain write reads only eleven source rows when reopened as a preview with the known
three-digit field. SDK controls mutate the AFT path and diff format in place and verify the new
display after invalidation. A reentrant result update during measurement must keep the latest
heading after collapse, not adopt the older validated class.

The live SDK also counts lookups of the write producer: cold setup must resolve it, and warm
render, spacing, passive input and view-only updates must not repeat that work. SDK controls count
argument/path reads separately from Pi's own renderer-context borrow, change a diff beyond the
preview boundary in place, and replace a call ID on the same component while keeping the same
argument and result references.

## Selecting the producer

The routing controls count reads of execution state and saved format fields: asking which card
handles `edit` must read neither. Separate reader tests decode numbered and unified changes under
the same `edit` name. On a real Pi tool component, an unregistered name carrying a valid patch
keeps its ordinary summary and expands to its own renderer; a malformed argument update cannot
create a card or disable presentation for the session.

Transfer that owner between regular and fullscreen renderers before restoring valid arguments, and
check that its sibling keeps its card. On a failed expanded file, verify that both detail charges
are released during the update. Before the next native frame, render a retained stock child for
the first time and check that its callback receives the updated arguments.

A glyph-only summary must not inspect the saved format. Four test-only aliases exercise
collapsed/full/reopened cards and unchanged foreign callbacks without loading a third-party
extension. Producer-specific file controls observe the real format detector's input length as well
as visible rows, so a native regexp scan cannot evade a `charCodeAt` counter.

They also add/remove diagnostics through same-array mutation, a compatible no-op expansion
notification and explicit invalidation, requiring the notice to agree with its source snapshot.
The inert delivery contract checks the real `npm pack --dry-run --offline` inventory for every
adapter module and the canonical adapter chapter. See [producer boundaries](../tool-adapters.md).
