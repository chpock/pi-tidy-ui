# Find checks for an affected subsystem

[Testing](../testing.md)

## How to use these checks

This is the maintained guide to reproducing pi-tidy-ui checks, not a journal of past runs. Use a
repository checkout; the npm package contains runtime code/documentation, not the harness or
fixtures. Visual behavior is specified in the
[presentation contracts](../README.md#extension-host-and-presentation); the root
[user guide](../../README.md) explains everyday use, and integration boundaries are described in
[architecture](../architecture.md).

Use the [catalogue groups](selection.md#test-layers), not historical task plans, to select checks.
These requirements supplement those groups; they are not a second file registry or source-impact
CI selector. They do not replace prepared-input provenance, real integrations or process
containment.

Controlled Node pipes, real Pi SDK classes, actual Pi/PTY, Rust helpers, real shared hosts and
published-package consumers establish different things; none silently substitutes for another.

## Tool cards

The ordinary physical Pi tests for Bash, Edit, Write, compact summaries and producer-specific
presentation live under `tests/cli/tool-presentation/`.
Select their existing feature groups with `--layer cli`, or use a unique test basename.
Tests that need native or shared highlighting keep their separate prerequisite directories.

The dedicated Bash, Edit and Write SDK suites live under `tests/product/tool-cards/`.
Their `bash`, `edit` and `write` feature groups are unchanged.
To run just these suites, select their basenames:

```sh
node scripts/test/run.mjs --inputs /absolute/path/to/prepared/inputs.json \
  --suite product --files bash.sdk.test.ts,output-notice.sdk.test.ts,edit.sdk.test.ts,write.sdk.test.ts
```

`edit` also selects producer-specific Hashline tests under `tests/product/tool-adapters/aft/edit/`.
They use local deterministic results, not a running AFT.
Run the [independent AFT contracts](https://github.com/chpock/pi-tidy-ui/blob/main/tests/integration/aft-edit/README.md) against the same catalogue when testing producers or updating AFT.
The existing compatibility run requires the packaged OpenAI Responses fast path on Pi 1.5.0 and newer, including the selected nightly version. Pi 1.0.1 and unmarked streams use the fallback.
For a 200 → 210 UTF-16-unit append, both paths must parse 10 units. The fast path must compare zero old units; fallback compares 200.
Count label builds and wraps separately. Copied snapshots preserve the label but must fail the fast-path assertion. Losing the replacement signal must also fail the reset check.

- [Compact summaries, display paths and shared frames](frames.md): choose for argument formatting,
  output padding, grapheme wrapping, user Markdown and queued-message presentation.
- [Bash](bash.md): command/result rendering, live vs. saved paint, partial/final output, held replies.
- [Edit and write](file-cards.md): built-in and third-party metadata, native renderers, export,
  failure details, live and replay, unified and split views.
- [Read](read-cards.md): saved result parts, images, AFT notices, no filesystem reread.
- [Shared file preparation](file-preparation.md): preview/full identity, deferred work, coordinates,
  hit testing, memory grants, refusal and weak ownership across Read/Edit/Write.

## Editor and conversation

- [Real SDK and host ownership](host.md): native vs. custom renderers, hidden components, readonly
  rows, hook failure, lazy ownership, GC and lifecycle. [Static ownership](architecture.md) covers
  source dependencies and compile-time capability boundaries.
- [Editor and activity](editor.md): selectors, paste/cursor/undo, widgets, below-editor metadata,
  [Git branch counters](editor.md#git-branch-counters), native indicators and foreign owners.
- [Conversation cards](frames.md#user-and-queued-cards): current, saved and pending messages.
- [Session footer](footer.md): usage, cache and context, session title and slot ownership.
- [Retained layouts and spinners](layout.md): body rebuilds, memory accounting, cache clearing
  and independent native/fallback animation counters.

## Application and terminal

- [Terminal colors and suspend](terminal.md): OSC, repaint, job control, owned/shared requests.
- [Settings and preview](settings.md): menu ownership, rollback, live pages and theme selection.
- [Diagnostics](diagnostics.md): session health, journal lifetimes, logging costs and user notices.

## Highlighting and Occipital

Under `tests/product/syntax/`, `cards/` covers card content, preparation and layout.
`geometry/` covers the underlying measurement, reflow and paint operations.
`controller/` covers when highlighting runs, `storage/` covers data lifetime and byte limits,
and `publication/` covers when a complete styled result can replace the previous display.
Look in `providers/` for helper startup and transports, `client/` for client behavior and recovery,
`wire/` for message contracts, `pi-fallback/` for classification through Pi, and `palettes/` for
color and style. `host/` checks the Pi SDK boundary, including how installed renderers use prepared
cards. `entry/` covers application wiring, and `architecture/` covers dependency rules.
These folders do not change test groups or prerequisites.

- [Scheduling, storage and publication](syntax-work.md): SOURCE/STYLE work, readiness, fallback,
  cache pressure, limits, deadlines and zero-work assertions.
- [Provider recovery](syntax-recovery.md): transport loss, reentry, retries, coalescing and suspend.
- [Palette and physical color](syntax-palettes.md): Follow Pi, owned palettes, language corpus,
  actual foreground/font witnesses, native and shared CLI, live and replay.
- [Native integration and protocol](native.md): build prerequisites, actual stdio/shared SOURCE
  and STYLE, language hints and Rust checks. See [delivery](delivery.md) for installed consumers.
- [Reference TUI comparison](../highlighting-comparison.md) and [performance measurements](../performance-testing.md)
  are separate opt-in experiments, not substitutes for these correctness checks.
