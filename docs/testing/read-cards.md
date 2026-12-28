# Read cards and shared deferred preparation

[Testing](../testing.md) · [Shared preparation](file-preparation.md) · [Host fixtures](host.md) · [Physical CLI and replay](cli.md)

## Saved text, warnings and images

For byte-capped reads, oversized first lines and complete AFT ranges marked truncated, see
[Read output limits and truncation](file-cards.md#truncation-and-unavailable-lines).

- **Read cards**: Compact saved-path summaries and click/keyboard full view; expanded body and
  producer notices use saved text only (no reread/reconstruction), preserve offset numbering and
  refreshed same-object results; bounded admission/refusal and current-source recovery; lazy stock
  callbacks, foreign self-shell visibility, native override and same-ID HTML/live-owner controls;
  real Pi image children remain opaque reserved rows with native scrollbar/jump-overlay
  exceptions, Kitty crop/scroll/resize and regular-fit reservations, plus stock-image positive
  control. PTY protocol/cell checks do not claim graphical-pixel rendering or iTerm2 validation

- The image-placeholder notice control uses the saved Pi 1.6 result field on an actual tool
  component. Verify a single unnumbered notice in both compact and full presentation, with no
  changes to the saved text and no notice for absent or malformed metadata.

- Read presentation tests use the exact saved result parts and original argument/result objects.
  Stock numeric-looking text stays literal. AFT controls require a fully correlated numbered
  envelope, inclusive returned coordinates, padding/digit boundaries, blank/indented/Unicode
  source (including interior and trailing U+2028/U+2029), literal inner numeric prefixes, actual
  saved Markdown before classification, unnumbered notices and literal fallback for malformed or
  undercounted metadata. Results captured with AFT 0.73.3 supply the saved `content` and `details` only;
  synthetic conflicts separately prove that `structuredContent` cannot substitute for them.
  For AFT 0.77.0, compare the numbered Default prefix and its paging footer with the longer
  metadata block. Validate the hidden rows but keep them out of the gutter and syntax input.
  Reject a wrong prefix, hidden row, total, footer or numbered continuation as a whole.

  Independent boundary controls preserve raw stock text for null metadata, reject coherent
  zero-based coordinates and equal-length mismatched metadata content, and accept a source block
  whose own final newline directly separates an appended notice; missing-result identity
  observation must not throw.

  `tests/fixtures/tool-adapters/aft/read-result.json` records an actual installed AFT 0.63.5
  ranged response from a controlled Markdown input (only its transient request ID omitted); its
  final display LF ends the last row without adding a row.
  `tests/cli/tool-presentation/summaries/read-line-ending.cli.test.mjs` checks the physical bottom edge for stock
  `read` and that captured AFT response, including ten real empty lines, one frame padding row,
  and byte-identical replay without tool traffic in both terminal modes.

  Metadata-only success/content/range mutations on the same live SDK result must refresh the
  decoded-versus-literal choice, while unchanged metadata and warm/width-only frames reuse
  preparation. Keep no-body compact rendering, public click/Ctrl+O expansion, numbered rows from
  the saved offset, verbatim producer continuation notices, same-path replacement and same-object
  `invalidate()` refresh separate.

  Presentation does not reopen the target path. Bounded construction admission includes returned
  read text: small inputs must be admitted while a larger otherwise-equivalent body can be refused
  without retaining or classifying it.

- The native image adapter borrows current public direct-child `Image` output only while expanded.
  Verify a text-only result does not add Pi's constructor Spacer, and image protocol
  anchors/reservation rows appear in their exact per-image order without ANSI framing, padding
  suffixes or stored opaque rows.

  Image protocol and SDK controls do not prove graphical-terminal rendering; explicitly report
  that limitation when no graphical image capture was performed.
  `tests/cli/layout/read-image-protocol.cli.test.mjs` exercises actual Pi read output over an
  xterm-headless PTY: Kitty packets, cursor/grid reservation, fullscreen
  crop/wheel/resize/collapse, a regular fitting image and same-epoch positive stock-image control.

  Only the rightmost native scrollbar and exact centered native jump-label cells are excluded from
  blank/default-background image-reservation checks; derive that label's shortcut from the
  selected host's public default keybindings (minimum Pi uses End; Pi 1.5 uses Ctrl+End). Other
  transcript text is not an overlay exception.

  It establishes the emitted protocol and headless cell/placement behavior, not graphical pixels,
  real-terminal crop quality or iTerm2 execution.

## Native callbacks, AFT and stock CLI traffic

- Keep stock callback accounting independent of host render counts. Owned read expansion requires
  zero stock read call/result callback materializations; Appearance Off and explicit native-read
  controls require positive exact stock callback evidence. The reusable resolver observer must
  retain its exact deferred renderer prototype/owner/slot/epoch and safe restore behavior;
  existing write/edit zero/positive controls remain required after changing it.

- Lifecycle SDK guards keep native image/expanded delegation for non-read tools, hidden tools and
  explicit native-read policy; the default read path instead has owned compact/full controls. The
  activity CLI's pending/flag scenario keeps image reads compact under owned presentation,
  compares saved arguments/image content with same-session native replay, and uses an explicit
  native-read flag as the complete stock-image positive.

  Compact-over-native and exact-name policy apply to images as to text; images are not an
  unconditional native-card safeguard. The Output-padding CLI checks expanded successful read
  panels with the other framed cards; expanded read/error rows must fit the full terminal width,
  while compact summaries keep the padding-reduced width check.

  Common lifecycle/summary/write CLI expansion compares non-read tools with their exact native or
  existing owned controls, then independently requires the owned Read heading and saved
  body/error; Appearance Off still compares every tool, including read, with stock. Layout
  accounting includes the `read` source-layout kind, while compact reads remain in `summary`; warm
  compact reads must not allocate source layouts. Keep aggregate entry/build arithmetic, summary
  reuse and release checks unchanged.

- The [AFT read PTY tests](https://github.com/chpock/pi-tidy-ui/blob/main/tests/cli/native/tool-adapters/aft/syntax/aft-read-cards.cli.test.mjs)
  use real Pi and a prepared native helper in regular and fullscreen modes.
  A controlled public `read` producer returns captured AFT 0.63.5 and 0.73.3 results; the PTY tests do not load AFT.
  Keep the historical Markdown heading color and native Appearance Off controls.

  Mixed 0.73.3 history compares the exact saved arguments and results in one session, and replays them after the source files change.
  Require the exact returned excerpts at the native SOURCE boundary, matching STYLE evidence and physical colors, original indentation and tabs, and the final numbered blank row.
  The fullscreen individual click leaves Default collapsed and isolates a positive Hashline measurement delta.
  Ctrl+O can expand both cards; report its mixed measurement counters in aggregate, separately from the path-specific SOURCE evidence.
  Warm and width-only captures must add no SOURCE, STYLE or repeat source measurement.

  For both formats, an empty file stays an unframed muted `[empty file]` summary while a file containing one blank line expands to one numbered blank row.
  Check both in live and restored history.
  Replay adds no model or tool traffic or fixture-owned source-file read; UI actions leave the saved session bytes unchanged.
  Do not claim zero foreign-renderer callback work or a system-wide filesystem trace from these checks.

- The [AFT read producer-contract check](https://github.com/chpock/pi-tidy-ui/blob/main/tests/integration/aft-read/README.md)
  uses the actual AFT adapter and executable, with argument preparation and schema validation by the selected Pi SDK.
  See [CI input selection](ci.md#aft-read-and-edit-contracts) for the pinned and nightly modes.
  It compares the complete producer results and source bytes without loading pi-tidy-ui.
  Neither this comparison nor the PTY tests substitute for the other.

- `tests/cli/native/tool-adapters/pi/syntax/read-cards.cli.test.mjs` exercises actual read-only
  traffic in regular/fullscreen Pi with the real native helper, saved results/session bytes,
  literal notice and offset, compact zero work, Ctrl+O/click, collapse, native positive control
  and replay without new tool traffic.

  Second and third expansion and click reopening must require the actual saved body and physical
  colors, not only the Read heading shared by a refusal message. The card-level regression
  separately proves a published retained native group before discard, usable paint after each new
  admission and unchanged SOURCE/STYLE request counts.

  Run it as the `native` CLI group with source-bound native prepared inputs; its baseline RED from
  another worktree is not candidate acceptance.
