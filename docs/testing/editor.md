# Stock editor and native activity

[Testing](../testing.md) · [Choose a subsystem](coverage.md)

## Editor geometry and native ownership

- **Main editor**: Conditional unpainted upper-widget separator for nonzero returned rows, no
  separator for absent/zero-row/lower-only widgets, live height/multiple-widget transitions,
  default-color empty cells, shifted text/menu clicks, no extra foreign renders against exact
  native SDK counters, owned descriptor restoration and active first-upper-group GC;
  supported-host compatibility gates require real native spacer/dock/render order and actual CLI
  feature activation rather than accepting graceful fallback; same native instance/state; user
  paint with native Editor padding as exterior margins; real `/settings` values 0–3 change the
  whole input/status/edge without reload, preserving fixed inner gaps; full-width hardware marker
  at every margin; impossible-margin native fallback; native menu/status and overflow;
  CJK/combining normalized clicks; expanded-paste maps and atomic programmatic text insertion,
  undo/history and shortcuts; custom-factory/subclass/instance/later-owner guards; active
  first-installer GC; both modes, themes/resizes, off/on and empty-draft reload; native separate
  activity routing with unchanged indicator identity/clock and complete same-editor state,
  public-flag/setter/focus restoration and SDK compatibility activation, model.name/provider
  ID/selected thinking freshness, Idle/busy-hidden/unknown-native precedence, literal/Unicode
  native status preservation without fragment extraction, physical half-block paint/default
  background, semantic metadata/path/branch foregrounds, right alignment/one-cell padding,
  two-block column quotas and ordered grapheme-safe path/branch reduction, native roots, real Git
  discovery/worktrees/bare/unborn/detached/environment/watch/cancellation controls and zero Git
  jobs on warm frames; active off/on, autocomplete metadata hiding while native activity remains
  visible, pending/empty-suggestion controls, footer/menu placement, short-height native activity
  versus metadata clipping, reload and replay

- Same-default-editor controls exercise the selected SDK's actual raw or expanded transfer,
  preserve collapsed-paste/cursor/undo/history state and exact descriptors, and count public
  expansion calls separately from adapter validation. Raw matches require no extra expansion;
  expanded validation is bounded to rebinding, never warm frames.

  Foreign expanded-text methods/accessors receive no extra validation calls, and absent/additional
  transfers fail closed without changing the draft.

- The late-editor SDK controls start the adapter while Pi's selector occupies the input slot.
  Closing the selector through Pi attaches the same editor without an immediate rebind; one
  microtask allows the guarded native call to move the same live indicator to the separate status
  container. Opening another selector before that microtask keeps the selector mounted and blocks
  the rebind.

  A regression uses Escape in Pi's provider and authentication-method menus to cross this
  boundary: the second close must produce exactly one deferred rebind, preserve the current
  editor, draft, cursor and indicator, and show the indicator in actual rendered rows. After
  successful transfer an ordinary editor reattachment adds no rebinds.

  Restoring the installation before the first microtask allows synchronous native cleanup but no
  subsequent deferred route. The assertions use call counts and component identity, not elapsed
  time.

## Physical editor, selectors and foreign owners

Editor CLI observations use a test-only shortcut so capture does not submit or exchange the draft.
The observer loads production pi-tidy-ui unchanged, controls its actual registered command and
verifies native editor identity/state. Remove only the exact zero-column native
hardware/fake-cursor APC markers when comparing projected strings to physical cells; do not
normalize source characters or weaken complete ANSI/native-cell comparisons.

Native tiny-width wide-glyph recursion, actual OS IME windows and graphical image insertion are
outside this gate; unit checks retain native tiny authority, expanded-paste state and atomic
programmatic text insertion. Clipboard-image callback/map behavior is not directly exercised;
keyboard input and host image handling remain native.

Pi's foreign-editor-factory state-transfer/reload limitations are not claimed fixed; the
same-default activity-routing self-transfer is explicitly suppressed and regression-tested. After
off/on with a collapsed paste, the physical editor control requires the owned panel and separate
native activity placement to remain enabled; unchanged draft text alone cannot distinguish success
from a native-fallback rollback.

The foreign-editor CLI regression compares a separately loaded factory extension against processes
that never load pi-tidy-ui. It requires identical complete ANSI editor rows, physical input/widget
cells, input/expanded-paste/cursor state, hardware cursor geometry and normalized fullscreen mouse
events; complete native footer data/ANSI is restored at every foreign-editor lifecycle phase;
absolute screen y is checked against each real physical click; upper/lower widgets must remain
contiguous with no pi-tidy-ui separator or metadata/edge rows.

Both extension load orders, takeover after warmed stock presentation, a registered factory
returning the exact stock class, extension-owned shortcut/method identity, both embedded and
separate native active Working, themes/resizes, off/on, empty-draft reload and same-session replay
are covered.

Tool presentations must remain active; calls/results/model contexts and session bytes stay strict.
This is a real factory integration, not full installed `pi-powerline-footer` execution;
regular-mode mouse remains terminal-owned.

- Stock-editor controls use real SDK identity, paste maps, programmatic insertion,
  cursor/undo/history/focus and native shortcuts. Cover exterior padding 0–3, impossible-margin
  delegation, end cursor, status literals, autocomplete mouse routing, foreign
  factories/subclasses/instance/later owners and restoration on failure.

  Actual CLI controls include large-paste expansion across off/on, native settings without reload,
  CJK/combining input, dark/light cells and 24/60/100-column resizes.
  Hardware-marker/painted-cursor checks do not establish OS IME windows, clipboard-image callbacks
  or graphical image insertion.

- Upper-widget controls verify the supported managed container/spacer composition,
  upper-before-editor order, exact native render counts and an active separator immediately before
  input. Include absent/zero-height/lower-only/multiple widgets, height transitions and
  unknown-shape fallback. Supported-host activation tests must fail if a changed host shape
  silently disables the feature.

- Below-editor controls cover width reduction, roots/Unicode/color roles, actual native activity
  identity/clock/unknown kinds, autocomplete and busy/idle transitions. The synthetic HOME path
  stays short and independent of prepared runtime depth so boundary checks do not accidentally
  test path truncation.

  Use real Git discovery, environment isolation, directory-watch replacement/cancellation and zero
  warm-frame Git-process counters. Preserve stock-editor state through public status relocation
  and verify weak-owner collection. Low-height controls compare native/custom placement and resize
  restoration; ordinary clipping is allowed, not a guessed widget-height guarantee. Status
  literals are not border decoration.

## Git branch counters

- Git source counters distinguish discovery and branch refresh from rendering: ordinary
  warm/animated frames must start zero subprocesses; metadata/semantic changes must refresh
  without polling. Real temporary repositories cover actual executable results, atomic HEAD
  changes, available reftable backends and Git environment isolation.

  Cancelled/old-cwd replies must not publish; disabled/foreign/shutdown runtimes must release
  watches/jobs. Linux/POSIX CLI evidence is not a Windows filesystem-watcher guarantee.
