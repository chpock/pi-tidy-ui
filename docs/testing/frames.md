# Summaries, frames and conversation cards

[Testing](../testing.md) · [Stock editor](editor.md) · [Host fixtures](host.md) · [Retained layouts](layout.md)

## Compact summaries and display paths

- **Compact summaries**: Exact edit/write path-only/generic fallback and action-first parameter
  order; visible payloads and exact masking; 256-grapheme values and 1024-grapheme total preview,
  balanced abbreviations and bounded source-value visits; comma/CJK/grapheme wrapping;
  oversized-fragment remainder fill and nearest separator cuts with 20-grapheme/half-free-column
  bounds and JSON escape controls; continuation origins and native Output-padding 0/1 exterior
  margins; tiny/zero widths; complete failure colors; no result bodies/badges by default; native
  expansion

- Compact argument formatting must serialize only bounded string prefixes and visit only the
  displayed prefix of structured values; path-only edits/writes must not enumerate/read ignored
  fields. Unicode caps preserve whole graphemes/escapes. These counters do not claim that Pi's
  native argument processing or root key enumeration becomes bounded.

The `summaries` group also owns `posix/display-path.test.ts`, `display-path-portable.test.ts` and `display-path.cli.test.mjs`.
Pure and SDK controls cover cwd-relative labels, component-bounded home abbreviation, parent depth and terminal-width limits, Windows drive and share roots, and POSIX backslashes.
They distinguish complete values from truncated prefixes and path fields or arrays from source, URL and pattern text.
They also verify missing cwd, render-cwd changes and warm layout reuse.

The real CLI runs stock read/write/edit traffic in both terminal modes with absolute and relative arguments and a common isolated home for live and replay controls.
It checks physical compact and expanded labels, narrow wrapping, unchanged arguments/results/files/session bytes, zero replay execution and exact Appearance-Off native replay.
This display-only change needs no Occipital or shared-service input; the common feature baseline and affected summary/file integrations remain required.

## Output padding and frame geometry

- **Output padding**: Real `/settings` 0→1→0 without reload; physical summaries and
  Bash/edit/write/user frames at 24/100 columns; fixed internal gaps and live mouse bounds;
  independent Editor padding and unmodified native delegation; same-session
  native/off/on/reload/replay with strict traffic/session bytes; restored file history is checked
  first as bounded preview, then as full content only after an actual card click, with preview and
  full compared to matching modes; retain physical full-panel padding/stripe checks as well as
  preview checks; settings read once per normal document pass rather than per tool/neighbor;
  latest-layout cache key/inline height/spinner origin and tiny widths at both values;
  project-overridden settings remain authoritative if native user padding diverges, preserving
  Markdown with no component mutation.

  If Pi keeps the live tool owner, compare its exact rows before and after; if the native setting
  rebuilds saved history, require bounded restored previews and compare exact full rows after
  supported expansion (fullscreen click or regular Ctrl+O).

- Independently assert exterior margins, panel/content/click bounds, fixed internal gaps,
  terminal-default stripe/background resets, ordinary/error stripe foregrounds, neutral panel and
  no hover/motion repaint. Reconstruct complete commands from physical cells at real terminal
  widths, not only direct component renders. Exercise renderer replacement and
  selection/drag/wheel/nonprimary guards.

Shared wrapping controls keep the exact compact-summary comma/CJK/JSON/Unicode cases while
applying one fragment kernel to read/write/edit titles. Cover oversized paths sharing the label
row, fitting fragments moving intact, a following space not evicting a completed word,
preferred-separator bounds, narrow replacement cells and exact inline-height parity at both Output
padding values.

Compare historical file/diff body glyphs independently of intentionally changed heading
whitespace. Actual heading resize and predecessor-spacing controls require a positive cold
measurement followed by zero new segmentation; numeric heading/card controls additionally reject
width and UTF-8 work during reflow/paint.

Heading annotations must not enlarge glyph records or classify ordinary body measurements. Include
space-plus-mark/Prepend graphemes, numeric/string parity and annotated append; summary-only
trailing-space cleanup remains compatible. The real read/write/edit CLI control checks exact
separator cuts in both terminal modes at 96/60/40 columns, physical heading/body rows, unchanged
arguments/results/session bytes and replay without executing tools. See
[shared fragment wrapping](../rendering.md#shared-fragment-wrapping).

## User and queued cards

- **User cards**: Original Markdown transformations and semantic styles at equal content widths;
  OSC 133 zones; physical geometry/colors; native selection and copied text; no user expansion;
  off/on/reload and replay

- **Queued cards**: Literal previews in the native pending slot, not history;
  Pi's inline-code foreground on the visible span across grapheme wrapping and height clipping,
  with unchanged backtick colors outside reminders;
  the reminder foreground on complete AFT blocks, including backticks and both tags, even when only part of the opening tag fits;
  compare identical previews with a missing versus hidden closing tag;
  distinguish a tab-indented fence around an example from the same text printed inside a notification;
  check the ordinary ellipsis color and selective layout reuse when the reminder foreground changes;
  native/compaction ordering, complete metadata and remapped edit-all hint only in the last card;
  `max(10,floor(height/3))` whole-block budget including decoration, first-to-last 5→1 sweeps,
  early stopping, in-row ellipsis and overflow without dropping cards; tiny/Unicode/control widths
  and raw-data preservation; badge background equals stripe foreground, dim parentheses/muted hint
  in both themes; unchanged native edit-all/delivery and later pending components; missing/foreign
  shape guards, native removal/clear and first-owner GC including a natively pre-rendered queue
  rebuilt while still nonempty; native hit geometry and scoped render descriptor restoration on
  success/failure/immutable/later owners; exact one-column ellipsis on full-width Unicode/tiny
  rows; zero added requests or body builds on warm/height-only frames; real keyboard
  enqueue/dequeue, physical regular/fullscreen blocks, resizes, off/on preserving drafts,
  reload/replay and strict native model/session comparisons (only cross-run timestamps and
  validated assistant durationMs are normalized)

- Queued performance correctness exercises the same native queue method in Native, Off and On,
  independently of the product queue fixture. Select
  `--suite groups --files harness/performance/sdk-driver.test.mjs` explicitly on each affected
  host/runtime profile when native queue construction changes: the standard `compatibility` suite
  includes product/integration and packaging harness files, not performance harness files.

- User cards compare actual SDK Markdown at equal content widths, preserving glyphs, attributes,
  OSC zones and copied text. For an AFT reminder, compare its foreground (including both tags)
  with a Bash reminder in the same terminal; check the user background and stripe separately.
  Replay both complete output previews with the closing tag immediately after the last item and
  previews with the truncation notice. Cover Follow Pi, an owned palette, resize and a settings-file
  palette switch in an idle user-only transcript without a menu or another frame request.
  Include adjacent notifications, quoted output, and unclosed fences in stdout in the SDK check.
  Check that a tag printed by a command does not take the place of a closing tag hidden by HTML
  or removed by a Markdown transformer. Cover both a space and a tab before the printed tag.
  Include duplicate Markdown reference definitions before a notification.

  Place a real notice next to a standalone inline-code delimiter, a fenced example, raw code or an
  HTML comment. Check that indented tags and fenced examples inside a list remain literal.
  A closing tag with trailing spaces or one inside an HTML comment must not delimit a notification.
  Pi removes inline-code backticks, can wrap away code indentation and can hide the whole comment.
  The example and surrounding Markdown keep their native colors. Include
  zero/empty/tiny widths, native padding changes, image-protocol delegation, later-owner
  restoration and first-installer GC. Component protocol guards do not establish
  graphical-terminal image support.

- Queued-message controls use actual native queue/compaction order and edit-all methods. Cover the
  5→1 first-to-last height reductions, decoration accounting, early stop/overflow, remapped hints,
  Unicode/ellipsis/badge cells, appended foreign components, call-local descriptor restoration and
  native mouse geometry.

  Warm/height-only frames do no body wrapping/painting. Include held-removed-owner and first-owner
  GC, both terminal modes, enqueue/dequeue/delivery, off/on/reload and exact native data equality.
