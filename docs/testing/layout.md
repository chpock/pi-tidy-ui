# Retained layouts and animation

[Testing](../testing.md) · [Footer counters](footer.md) · [Syntax counters](syntax-work.md#work-and-volume-counters) · [Performance runs](../performance-testing.md)

## Performance counter discipline

Use observable work counters, not timings as the sole proof. For domain-specific counters see
[the subsystem checks](coverage.md).

- An unchanged retained frame must build no custom body and repeat no custom
  highlighting/wrapping/color work. Updating one tool rebuilds that tool; actual width/theme
  changes legitimately rebuild affected layouts. Height-only changes/scrolling should reuse
  retained bodies.

- Proven stock edit custom states must make no discarded native visibility render calls.
  Unpatched/expanded native controls must remain positive. Custom/mixed/reused-Box self-render
  visibility must remain native-authoritative, with no phantom neighbor spacing.

- Component-owned entries survive former count/byte pressure and oversized layouts. Check one
  latest layout per owner, exact kind/group/aggregate arithmetic and footer estimates;
  clear/off/shutdown; immediate ordinary detach/nested-subtree-clear release even while owners
  stay held; weak microtask retirement for the stable TUI's current-renderer clear, preserving
  synchronous same-owner transfer and already-moved descendants while blocking detached queued
  work; pending-retirement owner GC and unload; weak rows/owners/accounting GC with an active
  adapter; and repeated attach/render/remove cycles without accumulation.

  Retired command arguments must report usage without evicting data. Real CLI controls
  remove/reinsert an actual built-in owner without changing saved traffic/session bytes, then
  check both regular/fullscreen warm and clear/replay counts. Lookup misses are not body builds:
  metadata-only spacing may miss without materializing a diff.

- Retained-byte statistics are accounting estimates; reported process heap is the whole Pi
  process. Neither establishes pi-tidy-ui heap ownership, GC pauses or user-session latency.

- SDK synthetic workloads prove mechanisms, not real tool execution. Keep their results separate
  from actual CLI traffic/replay evidence.

**Display cache → Clear saved layouts** reports the number of live layouts the action removed,
separately from the live table. A diagnostic capture can itself materialize current-width layouts.
For a strict spinner warm interval, clear through the popup and verify the receipt against the
previously retained count.

Then close it, make a preparation capture, and read live counters to verify that all tool/user
owners are represented before defining the baseline. The cold preparation is outside the
no-new-build interval; do not replace exact counters with delays or retries.

Alternate-width manual dump probes intentionally replace the latest-width cache. Diagnostic
scenarios suppress those probes when measuring warm frames; generic captures keep them for width
coverage. Spinner diagnostics also avoid width-zero probes, which intentionally stop animation
participation.

Native asynchronous startup/grammar invalidation can add cold work; establish a controlled
cache-clear epoch before asserting exact warm deltas.

Use counters to prove unchanged frames build no custom bodies; one mutable-object update rebuilds
only its owner; neighbor measurement does not build hidden Bash/file bodies. Exercise warm
full-document scans beyond former count/byte caps, oversized live entries, one latest width/state,
exact group/kind/accounting totals, clear/off/disposal, held detached subtrees, active-first-owner
GC, later method owners and renderer transfers. Estimated layout bytes are not exact V8 or
whole-process attribution.

## Host-driven spinners

Spinner checks distinguish host-driven prefix changes from fallback wakes. Deterministic SDK
visits every 80 ms must yield zero pi-tidy-ui requests, changing time-based prefixes and unchanged
custom builds. A 100 ms silence deadline makes one request regardless of participant count, queues
no duplicate while awaiting a document visit, and rearms from successful return rather than a
fixed interval phase.

A native request before the deadline with delayed document completion must still permit exactly
one fallback; holding completion queues no further deadlines/requests, and resumed successful 80
ms visits suppress fallback again without rebuilding bodies. Verify one shared deadline, a
call-local phase for slow passes, no acknowledgement from mere requests/direct tool/unrelated
renders or failed document visits, obsolete callback rejection, silent-detachment pruning on
host-driven passes, lifecycle stops and zero idle resources/requests.

The isolated actual-SDK `spinner-gc-probe.ts` also holds the real unreferenced Node handle and
production callback until the last owner is collected, then dispatches expiry: zero rearming,
requests and retained entries. Only dispatch is controlled, so early expiry cannot release an
accidentally captured owner and make GC falsely pass. Native clock identity/lifecycle controls
remain unchanged.

The real CLI spinner scenario runs in both regular and fullscreen modes. During native `Working`,
prove physically moving compact glyphs and native Working glyphs, one pi-tidy-ui request per
expired document-inactivity deadline, and unchanged body/invalidation counters. Zero fallback is
required for timely successful document visits (covered deterministically), not merely for an
enabled native indicator; a queued native request does not acknowledge document completion.

Use public `setWorkingIndicator({ frames: ["●"] })` to stop native animation while the actual tool
remains running, then prove moving physical glyphs and exactly one request per eligible fallback
wake; restoring native animation must resume physical native Working movement and document visits
while retaining the same one-request-per-expiry and unchanged-work guarantees.

The fixture observes production timeout allocation/cancellation/expiry/unref counts separately: at
most one pending deadline, and `starts - cancels - ticks == active`; cancellation/rearming is not
an animation wake. Sampling physical frames does not call `render` or submit diagnostic commands.

Retain unchanged body/invalidation counters, native partial/full-information,
completion/cancellation/off/on/reload/replay, strict tool/model/session equality, UI-only
session-byte equality and active-first-installer GC. A direct document diagnostic still counts as
the accepted layout signal; these tests do not establish a public after-present hook, precise
physical cadence, total CPU/latency or O(1) host layout.

For compact spinners, separately count elapsed-time phase, successful document visits, fallback
deadlines and explicit render requests. Deterministic controls require zero fallback with timely
80 ms document visits, one request after an expired deadline, no repeat while that request awaits
a successful document visit, successful-return-only rearming and stale-callback rejection.

Merely enabling native Working is not proof of timely document completion. Real regular/fullscreen
controls use Pi's public one-frame Working setting to stop native animation, prove physical
fallback movement, then restore native animation. Preserve body/invalidation counts,
lifecycle/visibility/selection/data guards and active-first-installer GC.
