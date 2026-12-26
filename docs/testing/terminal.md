# Terminal defaults and lifecycle

[Testing](../testing.md) · [Provider recovery](syntax-recovery.md) · [Job control and process cleanup](harness.md#reports-interruption-and-cleanup)

## Default colors and repaint

- **Terminal defaults**: Resolver forms/vars/BOM/zero; independent OSC channels and ownership;
  source error versus intentional empty/no-file; fixed/auto/system and project override;
  cold/late/reload/renderer mode guard/order and SDK drift; export-only hot reload; native query
  semantics/prototype preservation; stale/partial reports and weak pending-promise ownership;
  process-only channel handoff/exit cleanup without observer retention; source/profile RGB
  projection with unchanged Pi Theme; physical edge/diff and local off after native reload; warm
  zero source/report/output/projection counters; local/master controls; normal exit; exact native
  traffic/session/replay

- Terminal-color counters separate accepted metadata reads, channel sets/releases/packets, default
  reports, stale replies, projection builds and warnings. The fixture shares the production module
  graph to avoid false-zero diagnostics. Fifty warm renders must change none of them. Controlled
  OSC handlers retain application overrides across profile changes, answer with actual model
  profile/current values and require releases before native auto-selection queries.

  A public query may also request ANSI palette entries; no palette writes are permitted. Local off
  can sample released profile RGB without reading metadata or applying defaults. Initially auto
  and auto reload/switch must keep feature reads/reports/sets/resets zero. Physical
  foreground/background cells verify the local projection, not only component strings; a native
  no-feature control and strict tool/model/session replay comparisons remain required. This model
  does not establish support/no-flicker/identical pixels in every graphical terminal.

Cover default-Off startup with missing/empty/theme-only or initially invalid settings, explicit
saved On/Off, and returning to Off when a shared terminal-color preference is removed. Defaults
must not write configuration or set/reset unowned terminal channels, and native highlighting stays
On.

Real regular/fullscreen startup checks observe no color changes until explicit opt-in, then verify
saved On across reload and explicit Off releases. Enabled lifecycle/repaint fixtures opt in
explicitly. Cover resolver/channel first-red cases, independent OSC releases, atomic last-good
retention, numeric zero, actual SDK mode/SGR/observer activation and invalid host-field guards.

Exercise fixed→automatic ordering under project overrides, initially automatic/late loading, both
renderers and reload with no transient application. Observe actual OSC set/reset/report traffic
and physical repaint of an unchanged marker; same-value ordinary refresh, RGB-only reports and
warm frames must not force redraws.

Verify session handoff without unchanged-value reset/reapply, no-successor cleanup and owner-free
process exit.

Use real shell job control for Ctrl+Z/`fg`, not only direct method calls: independent releases,
current target restoration, Off/automatic/empty transitions, failed start, retained
draft/paste/cursor/session bytes and Reapply after a foreign reset. Include stale queries, source
errors during suspension, inactive-controller/pending-report GC and zero warm
read/query/output/projection work.

Check diff/half-block colors with stale native defaults and late unowned reports. The headless
terminal's profile/override model is not universal graphical-terminal coverage; a
graphical-terminal smoke test is separate.

A default-factory composition control keeps terminal colors at their local Off default and
observes the real syntax/color lifecycle methods around public terminal stop/start. Both owners
suspend before native stop and resume only after native start; repeated same-session startup must
not duplicate that binding, add provider acquisitions or write never-owned channels.

Provider counters have a positive initial-presentation acquisition control; they are not SOURCE
parsing counters. Shutdown restores native terminal descriptors and removes both callbacks. This
complements actual shell job-control/physical recovery tests rather than substituting a synthetic
terminal for them.

`terminal-color-session-defaults.ts` runs in a fresh guarded child through the actual extension
factory without an injected defaults store. It requires no process-exit listener at factory
construction, exactly one at actual color-widget creation, reuse through same-session startup and
appearance replacement, and error-level health delivery for a real missing fixed-theme source even
with journals unavailable.

Its retained outgoing widget cannot restart the replacement's failure episode or write terminal
channels. This checks composition timing, not just the defaults-store leaf or a directly
constructed color controller.

Footer/color application bindings have named-capability dependency controls: public context types
and existing focused algorithms are allowed, while preference, menu, journal, native session and
source owners are not. Footer receives only the opaque startup-slot type; color wiring may call
the exact existing native appearance-tracking reader, not inspect or import other native
implementations.

Entry construction allows only the binding classes and cannot re-export observations, import the
old implementations or hide a debug forwarder behind aliases/alternate paths. The uninvoked
compiler consumer rejects view/controller mutation and application-owner bags.

Direct color-binding controls complement the actual-factory tests: the public terminal writer
queues a replacement before the outgoing view's forced-redraw microtask, requiring only the
successor's repaint and zero work from retained outgoing widget visits. A separate GC control
keeps the binding and unresolved query callback live but requires its removed controller to
collect, then delivers the old reply without resurrecting it.

These use the existing writer/query boundary, not a test-only production hook; they do not
establish physical-terminal behavior or collection of every embedding context.

A forced-repaint control enters native appearance tracking through ordinary rendering without
manually invalidating the unchanged target widget; otherwise it can miss reentrant
cursor/previous-row corruption. Regular forced redraw may clear scrollback without changing the
saved session.

## Real suspend and resume

- The Linux suspend entries under `cli/native/syntax/linux/` and `cli/shared/syntax/linux/`
  require real shell job control plus `/proc` stopped-helper evidence; they are
  platform-inapplicable elsewhere. Four independent transport/terminal-mode files each run SOURCE,
  STYLE and incremental append serially: all twelve semantic cases, 45-second case bounds and
  actual 4.5-second stopped intervals remain.

  They prove bounded wake recovery, physical current/new cards and idle/warm reuse; they do not
  mock request settlement or defer an already-delivered reply.

Suspend evidence records monotonic stopped/resume boundaries and asserts at least 4.5 seconds
actually stopped. The fixture waits to a monotonic deadline, rescheduling only a positive
remaining interval: a nominal `setTimeout(4500)` can return a fraction of a millisecond early.
This keeps the existing 4-second request deadline plus full 500 ms margin, without shortening the
pause or increasing the 45-second case bound.

For observed terminal suspend recovery, hold actual SOURCE, STYLE and incremental append work in
both owned/shared modes. Native terminal stop deliberately interrupts work, closes the connection
and removes its request timers; stretching that stop beyond a request deadline therefore cannot
demonstrate an actual request timeout.

Assert intentional interruption, actual old-helper exit before replacement, fresh leases with
latest full text, useful current/new cards, no expired-old-timer effects and no clicks or reload.
Cover idle connection closure and ordinary reconnection with zero repeated
SOURCE/STYLE/preparation/geometry work over ready cards: an owned helper must exit and release its
buffers/timers, while the shared service keeps its PID.

Also cover repeated stop during recovery, preexisting ordinary failure, Native Off/on,
paused/frozen/removed owners, paced service recovery and the bounded shared-return window. A
pending model response is not a pending Occipital request; the independent shared service must
stay running. Each routine suspend case immediately persists `suspend-lifecycle.jsonl` (also
embedded in `suspend-evidence.json`): transport/mode/operation, wall-clock timestamp and monotonic
nanoseconds at proved stopped state, immediately before `fg`, and after resume.

Intersections of same-host monotonic stopped intervals from independent files prove overlapped
waits; incomplete intervals are diagnostics, not acceptance. Traffic/persisted captures remain
unchanged and do not claim a saved-session replay in every suspend case.

## Production request deadline

When validating an actual production request deadline, use a separate bounded experiment rather
than lengthening the routine job-control cases. Keep the SOURCE transport's original and effective
deadline at 300000ms, kernel-stop the exact guarded Pi process without terminal callbacks for at
least 310000ms, and also stop the controlled helper so it cannot supply a successful reply first.

Prove exact process identities, scope membership, stopped states and separately timestamped
intervals. For a shared arm with module supervision, also stop its exact privately launched
supervising daemon: default health probes can legitimately terminate a stopped helper. Verify the
daemon's executable/hash, parent linkage, starttime and scope without changing health settings.

After continuing Pi alone, require the selected ticket's deadline event followed by the
transport's exact deadline rejection while the helper and any paused daemon remain stopped; a
timer callback alone is not proof that it rejected the request. Immediately continue the daemon if
paused, then the helper, allowing an already-exited owned child, and require useful current-card
recovery before introducing a new card.

Correlate the successful recovery reply with the original source key/generation/version and a new
ticket; it is not success of the expired request. Verify actual owned replacement or same-PID
shared survival, freed old transport reservations/timers/listeners, warm-frame work and shutdown
cleanup.

Resume every stopped process before ordinary failure cleanup, and preserve the actual daemon
journal before removing the private shared-host root. The three-process arm does not establish
survival under continuously running supervision. Run the owned/shared arms in separate existing
600-second scopes; retain the existing 360-second long-PTY cap.

A cheap stop/return precursor must verify the pending default timer, process targeting, resume
order and, for shared transport, the original peer's first useful SOURCE; it is not timeout or
duration acceptance. Re-observing that same already-exact peer source after shutdown may be cached
and is not a second fresh RPC witness. This explicit long experiment must not silently join
ordinary feature or CI discovery.
