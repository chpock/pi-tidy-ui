# Bash and streaming display

[Testing](../testing.md) · [Choose a subsystem](coverage.md)

## Shared frame and Bash

- **Shared frame and Bash**: Complete multiline commands; comments/workdir; ten-row visual preview
  and overflow; partial/final metadata; exact separated exit-footer and timeout-pair exceptions,
  numeric-code/pair-boundary guards, one-block-only removal and partial-to-final replacement
  before cutoff; embedded/separate-content terminal reminders, adjacent groups,
  malformed/nested/cross-block guards, muted foreground independent of command status, separate
  ten-row previews/shared expansion and exact replay; tabs/Unicode/controls; panel/stripe/margins
  in both themes; selection-safe whole-panel clicks; regular/fullscreen controls

- Bash checks cover compact-to-card transitions with missing command/context, same-object argument
  updates, expanded pending views and real palette/paint/geometry refusal. Require current
  arguments instead of stale retained card rows, complete card recovery on ordinary
  preparation/layout success, matching neighbor gaps without hidden body builds, no refusal-driven
  frame loop and unchanged source/classifier counters during layout recovery.

  Preserve detached-owner native authority. Real gated argument streaming must show the compact
  physical tool call in both terminal modes before the command arrives, retain it through Ctrl+O,
  then show actual built-in execution/output and same-session replay without new traffic. Bash
  checks also cover complete command reconstruction, comments/workdirs, whitespace and 10/11-row
  previews, partial/final replacement, structured exit/error combinations, strict duplicate-footer
  and timeout-pair guards, metadata-qualified own-task annotations, trailing reminder recognition
  and independent previews.

  Check malformed, foreign, ANSI-decorated, cross-block and nonterminal candidates as literal
  output. Verify native opt-out/compact precedence, selection-safe expansion and zero warm work.

## Stock Bash results and replay

The stock SDK checks execute real commands and need a shell that Pi can launch.
On Windows, make Git Bash available on the prepared `PATH`.

Run the stock SDK against a successful command, a command that exits with code 7 and a
command that exceeds the model's byte limit.
Check the shell side effect once per command and compare the responses with the fixtures in
`tests/fixtures/tool-adapters/pi/bash.ts`.
Check elapsed time as a finite nonnegative value rather than expecting a specific duration.
For the two short results, exercise live and saved display inputs on separate card instances.
Both forms carry an explicit `isError` flag, even for success.
Only the live form carries `structuredContent`.

The byte-limit case produces 60,126 bytes.
The live `structuredContent.output` and the file named by `details.fullOutputPath` contain
the complete output, but the model receives only the last 12 lines and a notice.
Verify the file's location, type and bytes before using its generated path in the expected notice.
The live `structuredContent.truncated` flag is false even though `details.truncation.truncated` is true.
The saved message omits `structuredContent`.

Use the verified responses for display checks without running the commands again.
In the physical test, execute the byte-limit command once and reopen that session in fresh
fullscreen and regular terminals.
Check the notice below both the ten-row preview and the expanded tail, the original tool ID
and session path, the unchanged session bytes and the absence of new tool or model traffic.
Keep the separate 1,000-line untruncated case and real streaming checks.
Do not assume a particular split into subprocess output chunks.

Keep constructed AFT examples separate from observations of the published tool.
A real foreground result with a matching task annotation does not establish background,
timeout, reminder or truncation behavior.

## Streaming display versus work

- On content frames with many ready cards, compare the number of separated row arrays and copied
  row slots against an unchanged-output control. Check equal rows/cells, no added syntax requests
  or retained body bytes, and separator changes after a predecessor is removed or moved. A
  view-only scroll does not exercise this path.

- Bash full-output status stays visible outside the ten-row preview and does not make a short
  result expandable. Verify stock path and failure details, no removal of unmatched or interior
  output, and that partial results and unchanged saved session bytes are preserved.

- Hold real or controlled replies while appending one-line and multiline commands. Matching
  historical foregrounds, including provisional tails, remain visible; every current character is
  shown and new graphemes are neutral unless their first scalar belongs to the matching prefix.
  Corrections never recover matching suffix islands.

  Include combining/variation/ZWJ/Prepend/surrogate boundaries, controls, tabs and narrow soft
  wraps.

- Count dispatches, parser calls, body builds, explicit invalidations and host render requests
  independently. Waiting, same-text completion and completion-only acknowledgment do not rebuild
  unchanged bodies. A style-changed reply must repaint even when parser-call counts are zero.
  Final empty appends still settle real leases.

- Live formation failure freezes SOURCE work, preserves compatible ready paint and allows valid
  already-requested STYLE to finish under current ownership. It does not execute arguments or
  revive a lease. A new restored owner receives one finite classification, including incomplete
  saved arguments; subsequent warm/width changes add no source work. Bash uses zero Pi
  classifications in every fallback state.

- Exercise availability backlogs with multiple weak owners, held acquisition/replacement,
  newest-first cooperative batches, removal/pause/freeze/GC, latest-version coalescing and an
  event-loop turn after at most two preparations. Recovery must not reparse already-current owners
  or turn an unrelated refusal into readiness demand.

- Use physical foreground cells throughout actual Pi streams, not just final screenshots. Compare
  complete native tool/model/session data, live/replay glyphs and geometry. Warm frames produce
  zero new parser/RPC/normalization/log/I/O work; width changes perform only necessary reflow from
  retained measurements.
