# Host integration and real SDK fixtures

[Testing](../testing.md) · [Static ownership](architecture.md) · [Editor](editor.md) · [Physical evidence](cli.md)

## Real SDK fixture boundaries

- Check render rows against the selected SDK.
  Pi TUI 1.0.1 declares `string[]` rows; 1.6.0 is a known `readonly string[]` example, not a separate CI profile.
  Pi 1.11.0 also makes `Spacer.render()` return `readonly string[]`.
  The editor geometry and user image fallback controls require the original row arrays to pass through unchanged.
  CI checks the selected SDK types before the Node suite; runtime SDK checks run inside that suite.
  A passing physical CLI run does not cover the type contract.

- Offline tool fixtures import schema builders from the host's `typebox` package, not optional
  `pi-ai` re-exports.

- Prototype-based `InteractiveMode` fixtures initialize host-owned fields used by real public UI
  methods, including an empty `extensionDialogs` stack for the no-open-dialog state and an empty
  `pendingBashComponents` collection for queued-message construction. Native activity probes
  release their fixture-owned indicators in `finally` even after assertion failure; restoring
  pi-tidy-ui deliberately does not dispose Pi's native activity clock.

- Prototype-publication fault controls cover tool, user, editor and shared-container hooks and
  throw only after earlier native hooks have actually been written. They require exact prior
  descriptors, including inherited methods with no own descriptor, and unchanged
  draft/paste/cursor state after failure.

  Native-status rebinding controls use the real SDK method and fail after placement has changed:
  rollback must restore the placement flag and rebind the same editor before releasing its
  presentation hooks, without disposing native activity or repeating the rebind on idempotent
  cleanup. Assertions inspect primitive identities and descriptor fields, not a live terminal
  graph.

- Late child admission controls use the selected SDK's `Container.addChild` with a synthetic tool
  whose callable update method cannot be wrapped, and a real `UserMessageComponent` with a
  test-induced exception after a hook write. They prove that the child stays attached and that
  previous descriptors and native rows are restored before test cleanup, with one warning and one
  owner-scoped compatibility failure.

  Separate controls require the original native add's exception and an exception from the
  already-entered warning path to propagate unchanged. Entry-level controls inject the same
  real-user fault after presentation attachment, before activation, during `describe`, and with a
  ready route. They check actual factory/describe/close counts, descriptor restoration before
  cleanup, rejected late acquisition, zero terminal-return acquisition with the native preference
  still On, and then successful explicit Reapply and normal terminal reentry.

  The ready-route control holds cleanup while Reapply attaches the replacement; the replacement
  must wait before acquiring. These injected faults are not evidence of a failure on an unmodified
  stock component.

- In Pi 1.11's fullscreen external-editor path, a detached `TuiMainScreen` adds existing live children without removing them from the live TUI.
  Treat this as a borrow.
  The original live parent must keep rendering and handling clicks.
  Borrower removal or clear must not retire the child, but genuine live removal must.
  Keep a separate control for an off-tree branch that is later attached to the live TUI.

- Native-user and isolated stock-editor lifetime controls remove their first components, refresh
  native traversal and require collection while the adapter and a peer remain live; removed editor
  geometry cannot keep metadata visible. They advance a job and call GC before dereferencing,
  retaining only collected/not-collected booleans.

  The editor control deliberately has no remaining SDK owner: real `InteractiveMode` retains its
  default editor for reuse across selectors. A separate later-renderer control invalidates the
  previous native-status visibility sample and verifies that cleanup preserves the later method
  owner.

- Real extension-loader fixtures that wrap an asynchronous extension return its readiness promise
  after registering synchronous handlers and cleanup; the Pi loader awaits factory completion
  before committing registrations. Renderer-replacement controls explicitly invalidate the native
  component before checking the new callback composition.

  Argument-update controls instead observe replacement after a real native frame: streamed
  `updateArgs()` may defer composition until that frame. Edit-preflight witnesses are armed after
  the argument update itself, which may independently request a frame.

- Old-argument WeakRef controls require collection while the custom owner remains attached.
  Deferred native composition does not justify retaining prior input or forcing a native frame. A
  stock baseline measures SDK composition per argument update; the custom adapter must add none
  across several deltas, materialize neither slot on custom frames, and provide the latest
  arguments when a retained native leaf is accessed directly.

  Removing the result callback after initial stock ownership excludes that owner from adapter-only
  argument synchronization, including after replacing the call callback with a foreign function;
  absent callbacks cannot establish registered-pair membership. Genuine eager SDK callback
  generations remain authoritative.

  On minimum Pi, the exported live `theme` is a proxy whose reads forward to the current global
  theme, so defining an own `getColorMode` on that proxy does not change the observed mode; use an
  actual `Theme` instance or explicit existing mode input and assert that the getter itself
  changed.

  Native `ToolExecutionComponent.updateDisplay()` also resets `hideComponent` to false, so verify
  hidden/unattempted preconditions after host methods have run. Test wrappers around deferred
  refresh seams must forward the complete current argument list, including its token. For bounded
  WeakRef-collection checks, advance an event-loop turn, call GC before dereferencing in that job,
  then observe only a primitive collected/not-collected result; do not retain a dereferenced
  target across collection.

  Ready-group lifetime controls first observe publication and its charge while preparation is
  strongly owned, then leave that helper scope before checking collection and invalidation of the
  escaped weak reader. Weak registration alone does not keep preparation alive during the initial
  awaited work. See [lazy ownership](../host-integration.md#lazy-stock-file-renderers).

Every SDK extension fixture, including separately constructed GC/footer owners, must enter through
the public `tidyUi(pi)` factory and record `registerToolRenderer`; direct `installTidyUi` tests
exercise the lower-level controller boundary, not minimum-host registration. Stock write/edit
callbacks are lazy only when created by the public renderer resolver, so native-visibility
negatives use explicit foreign/mixed callbacks rather than a synthetic class-name difference.

The performance SDK fixture's Native/Off/On renderer identities are described in
[performance testing](../performance-testing.md); real extension registration remains covered by
host/CLI tests. Real-CLI native-savings controls observe the internal `DeferredRenderer` class
from the same extension module graph: they count only effective callback materializations, require
the observed wrapper prototype to match the spied class, and require an Appearance Off/native
override positive control in that epoch.

`nativeRenderCalls` counts host tool-component rendering and is not proof that stock
syntax/preflight/result callbacks stayed cold. The edit replay Off assertion compares every raw
styled tool row with a separate pure-Pi replay of the same saved session, theme, width and
expanded state; a live, differently themed or collapsed capture is not an equivalent native
reference.

## Syntax host SDK suites

These tests call `installTidyUi` with real Pi SDK components and a controlled highlighting peer.

- `syntax-host-presentation.test.ts` checks what the host displays and reuses: file reveal, palette
  changes, retained rows, geometry, and native or custom rendering.
- `syntax-host-work.test.ts` checks when a host component can start, finish or release highlighting
  work. It also covers component ownership, renderer transfer, diagnostic events and journal records.
  The Bash failure-label check stays here with the Bash lifecycle cases because the label depends on
  the tool call phase.

Group cases by the contract they protect. The presentation suite checks that prior Bash colors
remain visible while a new reply is pending. The work suite checks that the diagnostic event
identifies those colors as historical, not as proof of a current parse.

The former `syntax-host.test.ts` selector is no longer valid. Select both suites for its full
coverage:

```sh
node scripts/test/run.mjs --inputs /absolute/path/to/prepared/inputs.json \
  --suite groups --files syntax-host-presentation.test.ts,syntax-host-work.test.ts
```

## Lifecycle and compatibility

- **Lifecycle/compatibility**: Existing/future/history components; hidden/image/native safeguards;
  exact-name overrides; reload/shutdown/later-owner restoration; native TUI renderer replacement;
  same-toolCallId HTML/live-TUI ownership for read/write; active-adapter first-installer
  collection
