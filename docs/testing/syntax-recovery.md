# Provider recovery, retry and suspension

[Testing](../testing.md) · [Normal source and style work](syntax-work.md) · [Terminal suspend](terminal.md) · [Real protocol](native.md)

## Recovery and readiness fixtures

The broker, client and SOURCE fixtures each inject a fresh `Clock` from `tests/fixtures/native/provider-clock.ts`.
Use `advance(ms)` to visit each deadline, including follow-up timers scheduled within the interval.
Use `jump(ms)` to model one late wake. Callbacks see the wake time and cannot replay missed slots.
In both modes, a callback can cancel a later callback even if both were due at the same time.
Use `elapse(ms)` to move time without dispatch, for example when a host continuation wins a race with a due timer.
`jump(0)` then delivers the pending wake.

Timer delivery does not prove asynchronous work finished.
Await the owning producer's completion before checking the result; use the actual process exit for reaping.
Physical Pi tests advance only the injected broker cadence. Transport deadlines still use real time.

Terminal-stop controls distinguish immediate cancelled observation from completion of bounded
connection cleanup before counting remaining timers. Broker observer controls validate every cold
snapshot, including error sanitization, and require actual delivery of recovery admission after
the acquisition guard clears; a raw cold-count range alone cannot witness that opportunity.

Publication and guard-clear notices may coalesce, but warm snapshot/stat/repeated-start reads add
exactly zero notices and factory calls. The recoverable-card completion control keeps its original
client Promise through readiness, checks the exact foreign jobs/bytes and describe-only traffic
while credit is held, and proves that foreign-owner disposal alone does not refund it.

Only actual request settlement may wake one current SOURCE and the observed missing STYLE; the
same observation must then include matching native acknowledgement, actual compiled native ranges
for the current card and physical-credit release without another Pi classification. Synchronous
preparation receipts are not asynchronous native-completion receipts: a prior `waiting` receipt
need not be reissued when SOURCE/STYLE later update paint.

Terminal-loss siblings separately retain their local-completion behavior while foreign requests
remain held. Client snapshot assertions await client-level completion, including coalesced
provider delivery; awaiting the broker's acquisition operation alone does not mean its cached
client projection was delivered.

### Preference changes and parser restarts

Client palette/menu inspection controls preserve initial-shared history but create no native
recovery demand; explicit Off→On preserves an existing service deadline, and due activation is not
another automatic recovery cycle. Return-window tests count any legitimate preference probe before
Off separately, then require no new episode/timer/probe from ordinary reactivation;
service-spacing waits are not proof that no earlier preference tick occurred.

The former lifetime owned-restart-limit control follows this selected pacing contract rather than
expecting the removed limit. Paused-target and retired-reply controls separate truthful captured
acknowledgement from current accepted classification/exactness instead of resetting execution
evidence on every new target.

Legacy parser-restart controls retain fresh parser/wire identities and prior committed semantics,
but require minute-spaced later reconstruction rather than permanent exhaustion; repeated growth
preserves that gate. Provider-change controls reject late adoption/useful-classification credit
while automatically serving the already admitted unmet target, without requiring a redundant equal
observation.

An unclassified rejection through the real broker wrapper retains unknown execution/Pi veto but
creates no timed retry, even when its arbitrary message resembles a temporary cause; the control
advances beyond a minute, preserves an independently successful peer, and proves genuinely changed
Native input still runs without erasing old shared uncertainty.

Existing malformed-body and typed-temporary controls supply the paced-retry contrast. Legacy
unknown-outcome controls distinguish Native replacement permission from the stronger Pi veto: real
pressure must still evict the uncertain target, and eviction/re-admission/ready-namespace changes
cannot release held credit or overlap same-key Native operations.

New useful Native work and successful recovery preserve historical Pi barriers; frozen sources
remain excluded. Retained rewrite paint stays unchanged through serialized CLOSE and the next held
SOURCE, without suppressing that permitted replacement.

### Provider cleanup and replacement cycles

Provider cleanup controls compare physical close starts and successful completions separately.
Repeated suspension, Native Off and disposal of the same transport must produce one actual close
and one completion; awaiting cleanup does not authorize an extra close or imply that a timed-out
owned process exited.

The native controller recovery control kills and reaps real helpers across five replacement
cycles, including three after a validated six-byte SOURCE. Its injected broker clock advances the
absolute one-minute acquisition gate; factory, metadata, transport and actual-exit operations
remain real and retain their existing timeout limits.

A successful SOURCE must not reset that gate, impose a lifetime restart cap or cause repeated
SOURCE/STYLE work when compatible complete scopes remain retained.

## Actual client, retry deadlines and retained work

The two client suites use the actual `SyntaxClient`, broker and source owner with explicit
transport and clock fixtures:

- `tests/product/syntax/client/occipital-client-recovery.test.ts` covers failures and automatic
  retries. Useful current SOURCE must re-enter after an uncertain shared-connection end or failed
  initial acquisition without terminal callbacks, reobservation or Off/On.
- `tests/product/syntax/client/occipital-client.test.ts` covers ordinary client operation, including
  deliberate terminal stop and return, admission and execution scheduling.

Selecting `occipital-client.test.ts` alone does not run the recovery cases.
Select both files for the complete client suite:

```sh
make test-focus INPUTS="$INPUTS" TEST_FILES=occipital-client.test.ts,occipital-client-recovery.test.ts
```

The clock follows the next scheduled opportunity rather than asserting an unselected retry
duration; a recovered source must actually become exact, and earlier shared uncertainty must still
prohibit duplicate Pi fallback. Completion is awaited only after supplying the new SOURCE reply,
so the observation cannot deadlock on the work whose progress it is meant to verify.

### Demand during acquisition

A separate proven-loss control starts with no card demand: cleanup must still close the failed
route, but neither that event nor elapsed time may acquire a replacement. A later actual useful
SOURCE must activate recovery and become exact. A real `CardSources` consumer additionally
prepares a file through the selected SDK's actual Pi classifier after failed startup, before any
native SOURCE execution.

Useful preparation must already admit the bounded native SOURCE input while the provider is
non-ready, without manufacturing an acknowledgement, blocking the eligible never-ready Pi path or
sending an RPC. That useful card must retain native acquisition interest and become exact through
ordinary recovery without text changes or terminal callbacks; successful native publication must
leave warm visits free of new classification or RPC.

The sampled and active Pi theme are the same instance. This distinguishes useful-work-driven
failure recovery from explicit initial activation or the broker's independent bounded
healthy-owned-to-shared preference return. A separate provider-observer control holds the recovery
factory after its actual second entry: coalesced availability must report the pending transition
before release, while completion remains pending and repeated recovery admission joins the same
operation.

Final metadata, describe-only acquisition, cleanup and warm no-notification checks follow the
actual factory release.

### Metadata refusal and negotiated limits

The non-ready metadata-refusal case in `occipital-client.test.ts` requires a real native offer with
insufficient native bookkeeping but successful SDK Pi preparation.
Its bounded long native path makes native metadata cost more than Pi's path-free source record;
the shared bookkeeping cap must fund the card and Pi record, not accidentally refuse both.

Before checking the ordinary card offer, direct boundary probes admit/remove a small native record
with an exact bookkeeping refund and refuse the long-path input without changing that charge;
probe calls are not counted as card offers. The refused input must create no native record or
recovery/acquisition interest; changed text must still republish through Pi.

Its ready-route counterpart preserves the no-healthy-route-churn control. Pre-ready admission also
pairs direct-source and actual FILE consumers with fitting versus smaller negotiated SOURCE caps:
retain funded input without acknowledgement or RPC before descriptor validation, then progress
without a new caller observation or refuse oversized dispatch while preserving the eligible Pi
result.

Pairing with fitting-input success prevents a permanently inert owner from satisfying the
refusal-only check. Both arms remove the input and require its snapshot charge to be released.

### SOURCE retry deadlines and eviction

Affected-SOURCE retry controls in `occipital-client-recovery.test.ts` deliver a correlated invalid
body or a documented temporary `busy`/`queue_expired` outcome while a sibling request succeeds on
the same shared route. They require no resend before sixty seconds, one automatic resend at the due
opportunity, no peer resend or healthy-route retirement, passive completion that excludes the
future wake, and no further resend after success.

Typed no-start keeps its existing Pi permission; an invalid SOURCE and even its later native
success must preserve prior shared uncertainty. These injected outcomes test the approved retry
policy; they do not establish an ordinary-production malformed-response defect. Separate eviction
controls use a bounded public geometry grant to remove the prior unpinned input, release that
grant and explicitly re-admit either an equal logical alias or changed text.

They require immediate access to the latest admitted input but no native resend before the
original remaining cooldown; readmission must neither erase that deadline nor restart a whole
minute. Native retry must then use the latest text/version. This is source-admission evidence, not
a substitute for actual card text/cell acceptance.

Effective-native-disable controls contrast typed no-start with an invalid SOURCE result inside the
minute. Disabling native work must remove the delayed wake and payload, retain records only for
independent execution evidence, and allow a fresh useful same-input attempt after re-enabling.

Earlier shared uncertainty must still bar Pi even after SOURCE and STYLE success; finish both
before contrasting fallback permission so queued styles cannot supply an unrelated veto. This
reset is not terminal suspension, provider replacement or surviving-card parser-reconstruction
pacing.

Owned-route contrasts receive no-start `busy` or started `data_limit`, then complete actual owned
cleanup and reconnect. The old execution barrier may truthfully end, but equal-input reobservation
must preserve the original failure-time deadline rather than reset it or measure another minute
from connection replacement.

### Wake lifetime and partial passes

Wake and continuation controls are in `occipital-client.test.ts`.
The wake-lifetime controls retain a cancelled callback across Off/On and invoke it after a
successor is armed, requiring that successor's handle, deadline and eventual one-time retry to
survive.
A detached first client/source owner with a live execution timeout must collect while a second
client remains active; cancellation and exact bookkeeping refund use the same handle, with GC
before weak dereference.

A partial-pass control holds the real two-entry host-turn continuation before the older delayed
source is visited: direct/microtask flushes preserve its wake, and timer firing must not reset
quota or dispatch until the normal continuation is released. A deferred-retirement SOURCE control
uses real geometry pressure to evict a held request's payload while holding the actual
continuation before abort.

A typed late no-start still settles its physical reservation, but must not seed a delay that
blocks explicit funded reobservation; retry permission and warm/no-restart checks stay separate. A
separate tight-bookkeeping control prepays the existing128 controller lifetime allowance plus
exactly two source records, then requires one delayed execution wake despite exhausted
bookkeeping.

Removing the earliest source cannot dispatch the other before its own deadline; firing,
cancellation and final source/owner release must preserve exact logical charges and refunds. The
injected clock's live set removes both cancelled and fired handles; its ready shared route has no
unrelated broker timer.

These are declared ownership/accounting checks, not measured timer allocation sizes or physical
RAM claims.

### Exhausted stream capacity

Stream-capacity controls in `occipital-client-recovery.test.ts` use a protocol-legal descriptor
fixture with one open slot; the real native default is unchanged.
A correlated unusable open result leaves conservative unaddressable liability, while a valid open
leaves a known stream.
Both cases hold a real finite SOURCE request alongside the stream and forbid route retirement or
abort before that peer succeeds.

Fully unaddressable exhausted capacity must recover through ordinary connection cleanup; a known
holder instead waits for its actual close acknowledgement and admits the waiting stream on the
same route. Namespace replacement must preserve earlier shared uncertainty and reusable complete
peer scopes.

These are injected-policy controls, not evidence of native malformed replies or a reproduced
default-limit saturation.

### Coalesced STYLE retries and cache misses

Coalesced-STYLE retry controls in `occipital-client-recovery.test.ts` share one real missing-context
request between two preparation owners, pause one before an invalid-body or temporary no-start
result, and revisit it thirty seconds later with changed local bindings.
Both owners must use the original failure time: no early resend, one shared resend at sixty
seconds, both latest-binding publications after success and no further SOURCE or STYLE retry.
A late visit cannot start a new minute; palette/binding-only changes cannot erase a generic
deadline.
The preparations remain strongly owned through publication while their registry registrations stay
weak.

The separate STYLE cache-miss control in `occipital-controller-styles.test.ts` starts with three
owners and counts preparations and context visits across twenty unchanged refreshes after a
temporary rejection and unrelated cache progress.
A newly observed miss must remain remembered during the original retry delay, while a later
missing-context cache fill still publishes both relevant owners locally.

The held-group tests in `occipital-controller-styles.test.ts` keep a two-source STYLE request pending
while a separate card finishes SOURCE and dispatches its own STYLE request.
For each eligible revisit, check that the held group enumerates no contexts, receives no temporary
memory grant and performs at most one expression lookup.
Verify independent publication before releasing the held reply, then check both sources and warm work.

Append to the second source to distinguish a changed input from later parser progress.
With one expression already cached, remove it during encoding or after dispatch, or install the missing expression early.
Check renewed collection for each source separately. An early cache fill permits local publication.
After injected loss, the old reply cannot publish incomplete coverage; rebinding the palette with the same rules
provides a new opportunity to request the lost expression. This does not test automatic recovery without a trigger.

### Native Off and late settlement

Native-lifecycle controls compare the same typed local no-start settling before and after
explicit Off. Both preserve truthful permission and credit settlement, then the same funded On
input must retain queued native priority and run to exact acknowledged SOURCE; an unchanged active
refusal remains a separate no-loop control.

Shared-history contrasts retain the same incarnation across either settlement ordering, permit
native progress after On and continue forbidding Pi even after the newer SOURCE succeeds.
Re-enabling before the old no-start settles separately keeps the held-key veto until physical
settlement and then progresses without another input change.

This uses a typed local rejection, not a native error code inferred from its message. Neutral-role
controls distinguish appearance changes before and after a generic rejection; neither creates a
different semantic subject. A separate twenty-toggle contrast requires unchanged RPC, preparation
and context-visit counts, then a genuine text rewrite must parse and resolve its new styles.

These synthetic rejected-Promise controls do not establish a deterministic native error code from
message text. A compatible-generation held-success control separately requires reuse of complete
parse and captured valid expressions without an extra STYLE request; it is not a
transport-retirement witness.

### Retained styles after disconnect

Retained-STYLE controls in `occipital-client-recovery.test.ts` disconnect an idle shared route
after actual SOURCE and STYLE success, then select either cached generic rules with changed local
bindings or genuinely missing rules. With no presentation callback, cached expressions must publish locally
without reacquisition; missing styles must activate useful connection recovery and resolve STYLE
without another SOURCE, generation change or source observation.

Positive final publication precedes the warm-frame no-new-RPC/context-traversal assertions. They
test exact local need derivation, not acquisition on lack of a fast cache-coverage proof.

### Parser resynchronization

The parser-resynchronization control in `occipital-client-recovery.test.ts` follows two
streaming-state losses separated by an acknowledged useful result, on the same functioning connection. The first
full reconstruction is immediate; the next cannot begin before sixty seconds from the first, but
must remain automatically available without reobservation, terminal callbacks or Off/On.

It requires the latest full text and exact acknowledgement after recovery, no provider replacement
and no requests from later unchanged visits. The injected clock advances the actual client/broker
composition; it does not replace the source owner or its scheduling logic. This is a controlled
protocol-outcome check, not evidence that a physical process pause caused the state loss.

## Terminal stop and protocol outcomes

The terminal-stop admission control in `syntax-entry-lifetime.test.ts` uses the actual extension
factory, public terminal binding and SDK tool components. See the
[three extension entry SDK suites](file-preparation.md#extension-entry-sdk-suites) for the full
selection. An active prepared card positively controls the
observation; while the terminal is stopped, a new component and changed arguments must produce no
accepted-input or prepared-publication receipts and no provider reacquisition, even though SDK
updates continue without frames.

Normal useful return must prepare both the cold component and the latest changed input, not revive
stale source. This is distinct from gating native dispatch or cancelling completion observers
alone.

A direct SOURCE control in `occipital-client.test.ts` separately requires observation itself to
refuse admission while stopped, without creating a record, payload, RPC or future wake.
Ordinary return accepts and executes the current input.

Separate cases cover streamed Bash command/output, pending and failed file details, and a cold
foreign self-rendered read whose deferred work is already queued when the terminal stops. They
positively observe active prepared output or the real detail owner before stopping; queued-work
coverage proves that no preparation ran on the initial render stack.

Stopped SDK updates cannot build details or revive the queued callback. On useful return, ordinary
frames must show the latest SDK data without stale old content, even while the optional native
provider is unavailable.

### Resource failures and reconstruction deadlines

The protocol controls in `occipital-client-recovery.test.ts` distinguish execution evidence from
resource retry permission.
SOURCE `data_limit`, `state_limit`, `session_limit` and started `busy`, and STYLE started
`data_limit`, require useful-only retries sixty seconds after the actual failed settlement without
retiring the functioning route.

Started SOURCE outcomes continue to bar Pi fallback after later native success; typed no-start
retains its separate execution meaning. Coalesced STYLE owners retain the same failure deadline
across delayed visits and local rebinding. A contrasting STYLE not-started `data_limit` control
must remain suppressed through elapsed time and local rebinding, then resolve genuinely changed
generic rules without reparsing SOURCE.

Requests remain held for five controlled seconds before failure, so the assertions distinguish
failure-time pacing from request-start pacing.

A separate SOURCE action-table contrast in `source-state.test.ts` permits useful connection
recovery during an individual SOURCE delay, while refusing oversized targets and preserving the
original deadline before any data dispatch.

Separate real-owner continuation controls deliver compatible growth and same-text finalization
before or after a loss reply; neither may append against the lost continuation or start a
reconstruction early. Contrasting incompatible-rewrite and changed-syntax controls permit ordinary
fresh parsing, then require a subsequent loss to retain the same card's earlier reconstruction
deadline.

A reduced-credit contrast holds an independent real SOURCE job across reconstruction allocation:
its reply releases bytes, reconstruction dispatch establishes the actual new start deadline, and
the next loss must still wait that interval; allocation and waiting never count as starts.
Retryable cases then require progress through three consecutive failures and a fourth successful
attempt, and no resend after success; no finite run proves an unlimited count, but these cases
reject a small lifetime allowance.

These controls supply bounded protocol replies; they do not induce OOM, exhaust native memory or
reproduce a worker panic.

### Worker loss and close failures

Worker-availability controls in `occipital-client-recovery.test.ts` deliver correlated
`worker_gone` outcomes with both execution dispositions through the actual client. They require retirement of
only the affected connection, useful SOURCE recovery without disturbing a held independent
client's request, and missing STYLE recovery from retained complete scopes without SOURCE replay.

A failed CLOSE after source removal still requires connection cleanup, but cannot manufacture
useful replacement demand. Wrong-ticket envelopes, local error text and a delayed old-generation
fault must not retire a functioning replacement. Diagnostics preserve the received typed
disposition; worker availability and SOURCE execution evidence are separate.

These bounded protocol controls neither crash a worker nor prove that reconnecting repairs a
separately managed shared module.

### Stop or palette replacement during publication

A reentrant stop control in `occipital-client.test.ts` first publishes a real SOURCE/STYLE-ready
group, then stops the actual client from its public preparation selection predicate during cached
local rebinding. An already entered visit cannot increment publication counters or replace the
ready palette after that stop.

Ordinary return must finish the desired binding from retained complete scopes and cached
expressions without SOURCE/STYLE RPC. The predicate delegates no private algorithm and the
preparation stays live through recovered publication. Separate asynchronous-settlement controls
arm the same public predicate only after a real STYLE request is pending, then stop the client or
replace its palette while the successful reply is being accepted.

They require physical credit release, no inactive/stale publication and ordinary reconciliation
from the installed expressions without another SOURCE or STYLE RPC. Lifecycle or selection
invalidation must not become a cached local funding refusal; genuine owner-local pressure controls
remain separate.

## Service recovery and route replacement

Service-recovery controls in `occipital-client-recovery.test.ts` use the real `ExpectedOwnedUnavailable` boundary
to identify an absent optional helper. Count factory starts, not elapsed time.
While useful demand remains, require minute-spaced retries without a lifetime cap.
Removing demand stops retries. A separate real-client control establishes an actual owned-route loss,
successful useful SOURCE on its replacement and then explicit native Off/On; On must preserve the
remaining service deadline without joining a minute-long operation.

Individual SOURCE-delay reset at native disable is a different policy and keeps its separate
controls. Paired busy-stop/return controls first establish actual useful recovery, then require
normal terminal reconnection before the old minute expires. A subsequent fault before that
deadline must wait its remainder; a fault exactly at the original deadline must recover
immediately, proving that normal return neither erases nor advances the service deadline.

A separate interrupted-acquisition control holds the first actual automatic factory at time zero,
stops at five seconds, closes its unpublished late candidate and returns at eight seconds. It must
wait until sixty seconds, then start a newly charged cycle; another useful fault must wait until
one hundred twenty seconds.

This is failed recovery, not normal working-route return, and cancellation refunds neither the
service deadline nor physical resources.

Service-recovery clock controls count actual shared/owned factory invocations and their
cycle-start times. Require an actual successful SOURCE before testing whether success resets the
failure interval; distinguish normal terminal reactivation from a subsequent failure cycle, and
deliver an overdue timer after a large clock jump to reject catch-up.

Repeated owned loss must exceed the former lifetime restart cap without SOURCE success resetting
it.
Parser reconstruction has its own pacing, and the healthy-owned shared-preference probe check in
`occipital-client.test.ts` concerns ordinary Off/On, not a new failure cycle.

### Idle stop and deferred Bash demand

The idle terminal-stop control in `occipital-client.test.ts` first establishes a ready metadata-only
connection with zero SOURCE/STYLE jobs.
It requires connection close and cancelled observations on stop, then proves ordinary useful
activation and warm stability.
It does not require idle-generation retention after stop.

The prepared-Bash and admission-interest controls are in `occipital-client.test.ts`.
The prepared-Bash cases keep the command/source revision unchanged when formation completes:
pair ready-route final append with completion prepared during held replacement negotiation, then
require the complete current input after readiness without another text update or UI refresh.
Establish real open SOURCE and STYLE publication first; visible exact text is not proof that
completion was offered to native.

Interest boundary controls retain the paid card slot when first native bookkeeping admission
refuses without a source record, and separately prepare an initially empty Bash command while
unavailable. A first bookkeeping refusal creates no native source record and must not
retire/reacquire its healthy route, including after a meaningful new input is offered and refused
again.

Initial empty input sustains no acquisition; pair it with an actual new nonempty deferred input
that must request a route. A readonly opportunity cannot guarantee future metadata funding;
distinguish an actual refusal in the current preparation from a later legitimate useful
preparation whose native offer is deferred.

## Physical recovery and held work

The parser-pressure return scenario restores a saved Bash card in real Pi, hides it with PageUp
and observes a matching eviction receipt before PageDown. It inspects the first returned terminal
cells before a frame-requesting fence, repeats the round-trip, resizes, and requires unchanged
SOURCE/STYLE counters.

SDK checks in `syntax-cards-display.test.ts` keep both Bash colors within a shared 460 KiB budget.
The ordinary two-card case records each card's accepted paint grant separately; normal-only
structural paint lets both cards fit without evicting the first parser. A separate over-budget
geometry grant verifies that the first parser is actually evicted while both accepted colors stay
readable and warm visits issue no repeat SOURCE/STYLE requests. Other checks retain Pi-only FILE
ranges through parser pressure and cover rebinding, corrected Bash text and a same-turn
Occipital Off→On. A budget control holds the remaining credit during Off and verifies that
discarded lookups return usable credit only after the old read unwinds, while structural roles
remain available without replacement.

Multi-segment edit controls in `card-layout.test.ts` count one full group borrow at capture and
zero parser validity checks when reading the accepted ranges.
Bash and FILE controls in `syntax-cards-display.test.ts` require adjacent contexts with the same
materialized style to emit one ANSI segment while preserving a real change in font attributes.

### Idle helper loss and new work

The native Write volume control kills its idle owned helper only after complete prefix parsing,
STYLE and physical ready rows, then awaits actual process reaping and an explicit passive
provider-loss observation before one completed correctness sample. Signal delivery alone is not an
exit receipt, and process reaping alone is not delivery of the client's loss notification.

It requires an exited child, unchanged provider-factory/acquisition/SOURCE/STYLE/Pi/work counters,
exact retained full rows/colors and unchanged session/traffic. This is retained-display and
no-useless-acquisition coverage, not proof of useful failure recovery; the latter needs an
actually unsatisfied demand. A palette-only rebind does not create missing generic STYLE.

The regular/fullscreen online-wait controls separately restore two finite saved Bash parses, reap
the lost helper, observe the client's loss notification and require unchanged shared/owned factory
and reconnect counters while idle. Passive state checks do not wait for expected work counts.

The existing new Bash calls then create useful missing SOURCE before the second factory gate is
required. While that acquisition is deliberately held, plain intermediate observations require
unchanged native work and no repeated saved-prefix scans, allowing only the new commands' local
preparation.

Completed syntax observation resumes after gate release and must prove current native colors,
exactly the two new SOURCE parses, no saved-source replay or Pi classification, and unchanged
raw/session/traffic plus warm work and cleanup. Waiting for completed syntax while holding its
acquisition would invalidate this contrast.

### Shared takeover and return

The shared takeover/return control keeps its original three Bash/Write/Edit calls and initial
palette/status traffic intact. It first observes the client's loss notification and proves idle
loss retains physical colors without any shared/owned factory or reconnect attempt, rechecking
those attempt counters after the color diagnostics and peer disposal before any new useful input.

It then uses one existing real `bash-prefix-contract` turn to create missing work. Release its
three prefix gates promptly; hold the existing owned factory gate until the new arguments and tool
execution complete. Plain intermediate observations require one pre-ready SOURCE record and no new
native work or Pi classification; after release, require one complete exact-input native SOURCE,
its successful matching-ticket reply and physical current string ink.

The intentional turn makes four calls/four results/six model contexts: preserve the original data
prefix and compare all subsequent UI-only actions against the completed new baseline. SOURCE/STYLE
and local preparation counters read from the main Pi process must stay unchanged across shared
handoff; the independent peer's counters prove only that peer's work.

Pi classification and adoption counters must remain zero through handoff, palette changes and warm
frames. Retain actual owned-child reaping, shared/peer survival, local palette rebinding and
warm/width zero-work checks.
