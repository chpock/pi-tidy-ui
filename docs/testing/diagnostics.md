# Diagnostics and runtime health

[Testing](../testing.md) · [Choose a subsystem](coverage.md)

## Session and journal lifetimes

Session-observation controls use the actual extension factory. A held real syntax-disposal Promise
requires zero journal-close calls until settlement and no new native reporter while cleanup is held.
An outgoing cleanup sentinel must still survive in the single closed journal.
A disposal-entry record alone cannot detect closing the journal in parallel with unfinished cleanup.

A supplied journal-clock control invokes the actual deferred native owner's report during
construction and requires the current health sink to be selected already, without materializing a
stock leaf or installing presentation. This certifies the embedding callback order, not an
observed ordinary-production race.

A separate actual-renderer-owner control retains one selected failure callback across replacement
and requires that callback to stay scoped to its original health, while the same native owner
resolves the current provider for a later report. These are two distinct lifetime requirements.
An abandoned synthetic host control keeps the native provider reachable and requires its active health observer to be collected.
Separate controls retain actual health sinks across a different-session start, require old
records and incidents to reach neither the replacement journal nor its health, and verify live
health and journal delivery after advancing jobs and calling GC.

The binding must strongly own active context cells even though observer edges are weak. These
checks retain writer instances for inspection and do not claim collection of retired journals or
OS-level I/O settlement.

A separate real-factory/SDK-footer control follows actual journal sink invocations across a
session replacement while the public footer view remains installed. View records and disposal keep
their installation sink; explicit footer/color release selects the current journal. Shutdown
releases that current reference before the corresponding lifecycle logs, while an outgoing view
can still invoke its captured sink.

A closed `SessionLogging` discards that late invocation, so this is destination evidence, not a
claim that a closed file gains another record.

`diagnostic-session.test.ts` supplements that factory evidence through the diagnostic binding's
own interface: same-ID sink and writer reuse, selection for live reports only between begin and health retirement,
capture Off with no filesystem work, independent warning and health contexts, restart after release,
exact writer-close Promise identity, and outgoing journal delivery until final observation release.
A same-ID begin reopens live reporting without reviving retired health.
The binding captures the writer for an explicit snapshot even if a supplied clock changes the binding during emission.
A held retry that resumes after writer release reports inactive without reading a released writer.
The factory replacement test verifies distinct final reads: snapshot reads no retired or replacement writer, while retry reads the current replacement once.

Its filesystem-failure control observes one real failed write and the corresponding warning
destination. Dependency controls restrict the binding to explicit observer/configuration imports
and keep native/source/preferences/footer/color ownership outside it; entry cannot directly import
health/journal implementations or forward the moved debug observation.

Parser negative controls cover aliases, mixed and type-only imports, namespace/re-exports and
literal alternate loads. The entry diagnostic check normalizes explicit `.ts` paths without
requiring synthetic probe targets to exist; actual production inventory separately requires those
files.

Other path spellings use the existing source resolver.
The uninvoked diagnostic capability consumer permits read-only selected sinks, detached status and journal operations.
It rejects direct access to the journal writer, source/native/snapshot-aggregation authority and an application-owner bag at construction.

## Notifications, journal I/O and work counters

Notification controls require exactly one `[pi-tidy-ui] ` prefix at the actual Pi UI boundary for
error, warning and info, while preserving the body, level, native receiver and caller-owned error
policy. Check missing-theme episodes, journal failure, coalesced runtime errors, expected
missing-local-build warnings, headless command information and repeated command warnings.

Keep producer callbacks and journal records unbranded. The opt-in real-CLI notification observer
delegates unchanged and removes only its still-owned wrapper at shutdown; both terminal modes
verify physical error/warning text, foreign info without a prefix, `/reload` episode counts and
unchanged settings/session/tool traffic. Syntax observers recognize the new UI prefix without
normalizing messages before assertions.

Filesystem/child-process controls cover private permissions, batch/rotation/retention bounds,
partial writes, dropped records, write/overview failure and bounded shutdown. SDK/GC and real
offline Pi live/replay controls cover capture Off, writer-independent owner-specific health,
coalesced error notifications, recovered versus owner-removed disposition, stale callbacks and
exact tool/model/session preservation.

The owned-helper launch checks exercise async `ENOENT` without a PID and a real Linux `ETXTBSY` exception with the prepared helper opened for writing.
They check the same safe phase/code in the transport snapshot and diagnostic sink, no retained child on failure, and a valid descriptor and actual process reaping after the writer closes.
A disposable Linux process with its own descriptor limit checks async `EMFILE` cleanup when Node creates no pipes.
The [physical reload control](cli.md#helper-launch-failures-across-reload) checks that a later successful run cannot hide an earlier failure in the CI assertion.
[The journal contract](../debug-logging-spec.md#runtime-health-is-not-log-writer-health) explains the distinction between a launch diagnostic and a runtime-health incident.

Active-logger warm frames add zero records or I/O. Before no-work assertions, prove capture is
active and drain startup/pending records. Exercise two runs of the same saved session, late
old-owner callbacks, explicit retry and logging Off; useful mixed native/Pi/plain decisions
require real Pi/helper boundaries, not an earlier RPC alone.

GC controls exclude strong card/source retention. Do not infer runtime health from log-line
counts, provider readiness or success of another owner; do not infer Windows ACL/watch behavior
from POSIX results.

- Logging overhead controls first prove active real journal writes, then drain pending
  startup/snapshot work before the baseline. A test-only zero-row public widget acknowledges
  actual native frames without calling `render` itself. Unchanged frames and repeated same-size
  resize receipts add exactly zero journal records, detailed writes, rotations or cleanup scans;
  native classification/Pi bridges and strict stock tool/model/session data remain unchanged.

  Reload/replay keep session identity and obtain distinct runs; cancelled session replacement
  keeps the active run. Real-file errors and disabled capture are separate SDK/unit controls.
  First-tool/user/editor/footer/color/spinner GC probes keep an actual writer alive. The text
  journal never stores command/source bodies; test traffic/session evidence remains the separate
  existing harness data. Linux/POSIX checks do not establish Windows ACL behavior.
