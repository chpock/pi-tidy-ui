# Physical Pi, replay and terminal evidence

[Testing](../testing.md) · [Local limits](containment.md) · [Affected subsystems](coverage.md)

## CLI isolation and evidence

Each Pi process starts with a fresh temporary HOME, agent directory and settings.
By default the test settings mark the Radius intro as seen (`radiusIntroShown: true`)
so Pi 1.9.1 sends the first fullscreen input to the editor.

Workspace/session sharing is explicit for same-data execution and replay controls.
The offline driver exercises actual built-in tools, not replacements presented as native execution.
Representative metadata fixtures are separate explicit opt-ins.
Constructed histories use message ordinals as timestamps. The scripted response uses its history position.
These values are test data, not elapsed times. Pi still owns its session entries and real timers.

Native, pi-tidy-ui, off/on, reload and replay controls use the same supplied data and owned
workspaces. Child processes use isolated settings and do not inherit model credentials. The
integration-profile helper reads only locked prepared packages, never the user's installed
inventory; tests do not modify user settings, publish packages or change user installations.

Inspect physical cells, including foreground, background, attributes and cursor width.
Apply the [strict comparisons](#strict-control-comparisons) to live and replay controls.
Register [cleanup](containment.md#safe-assertions) before startup and [reap each process](harness.md#terminal-cleanup) after its last live observation.

## Hold and release a fixture operation

Use `new PiTerminal(name, { gates: true })` when a test driver inside Pi must wait for the test.
The driver records the intermediate event, then awaits `gate(name, signal)`.
For example, in a ready terminal with an empty session:

```js
terminal.send('run pending\r');
await terminal.event('provider_gate');
terminal.gates.release('provider-go');
await terminal.event('tool_gate');
const partial = await terminal.capture('partial');
assert.equal(partial.tools.at(-1).partial, true);
terminal.gates.release('tool-go');
await terminal.event('agent_end');
const result = terminal.events().find(event => event.type === 'result' && event.name === 'tidy_ui_stream');
assert.equal(result.isError, false);
assert.deepEqual(result.content, [{ type: 'text', text: 'STREAM_COMPLETE' }]);
```

A release lets all current and future waits for that name proceed in this terminal.
It works even if Pi has not reached the wait yet. It does not prove that the tool finished.
Check the actual result, frame or work counters separately.
For a second hold, call `terminal.gates.reset(name)` after observing the first result and before starting the next operation.
Reset does not retract a grant already sent. Reloading Pi extensions does not reset the terminal's permissions.

Pass the operation's abort signal when cancellation must end the wait.
Omit it for a deliberately late reply that must be delivered even after rollback.
A missing grant fails at the fixture deadline; neither a timeout nor a closed channel grants permission.
The [private channel](harness.md#terminal-permissions) does not control external editors or shell commands.

## Helper launch failures across reload

An owned Occipital spawn without a PID has a separate append-only test receipt.
It carries a fixture-run ID, the Pi session start reason, the acquisition ordinal and the safe spawn phase/code; a successful reload does not overwrite earlier failures.
The syntax shutdown check surfaces that receipt independently of process reaping and still requires `ESRCH` for a recorded PID.
The native logging scenario also reports the safe receipt if it fails before reaching its shutdown check.
On Linux, a physical reload control deliberately holds an isolated helper copy open for writing and checks `ETXTBSY` across a subsequent successful reload.
[Diagnostics checks](diagnostics.md) cover both Node spawn error paths.

## Frames and input

The selected CLI receives a test-only observer through Node's synchronous load hook.
For any selection containing physical CLI files, the runner first starts a short-lived Node process.
It follows the selected CLI's import graph and locates the native interactive and autocomplete classes.
It records the bindings, source hashes and visited modules in a private plan for this run.
The process exits before test workers start, so the parser's memory does not stay resident in every worker.

Workers reuse the plan, not a running Pi or an evaluated module.
Each terminal still records `native-observer.json` in its own evidence directory.
The preload checks the instrumented source against the recorded hashes even on a warm compilation cache.
Performance measurements add their own layout information; ordinary sessions do not discover layout bindings.
Command and frame receipts observe the existing input loop, submit promise, native render scheduling and autocomplete work.

`/reload` waits for native submit completion (including shortcut rebinding) and its parsed frame;
it does not require the terminal to reprint unchanged `Reloaded` status cells.
Receipts neither request extra frames nor accelerate native timers.
An ordinary fence completes only after xterm
parses its nonprinting receipt after the native frame; detached operations such as the native
session picker have their own loaded-screen condition.
`waitForScreen` checks the screen as xterm parses the matching input receipt.
If loading continues, it observes natural progress, ignores incomplete synchronized output and confirms the loaded state
once at the next requested frame receipt. Later bytes in the same write cannot change either result.
Use `waitForFrame` instead when the observation must not send input, request a redraw or insert a fence.
Its synchronous predicate checks the current complete screen and runs again on parsed progress or a natural frame end.
When the test needs the cells that satisfied the predicate, use `captureFrame`.
It copies those cells before xterm can parse a later update in the same write.
Use `waitForProgress` for journals and command receipts, which do not need a screen update.
Neither a notification nor the failure deadline is evidence that the requested condition holds.

Ordinary `settle()` waits for a physical frame, not a quiet interval or elapsed animation time.
Explicit `observeAnimation()` retains the full 220ms observation window and final physical fence
where clock movement or zero warm work across native frames is the requirement; source/provider
gates remain separate.

Draft-clear keys respect Pi's real double-interrupt exit window rather than relying on unrelated
screen delays.

## Settled capture

`PiTerminal.captureSettled(name, { action, signal, screen = true })` is the passive result path.
The optional action receives the capture's abort signal and must return its actual completion
Promise. The observer first permits requested normal rendering, awaits the registered highlighting
client's producer boundary, and rechecks the renderer, producer identity and normal-frame count.

A later frame invalidates the earlier proof and may admit more work; this uses native
frame/producer notifications, not silence, repeated successful assertions or forced rendering. The
syntax fixture registers its existing weak client identity and counter sampler at the actual
client-start lifecycle for the attached runtime, without waiting for a card or diagnostic snapshot
to access it; empty-history startup therefore uses the same boundary without priming commands.

The transparent wrapper preserves original start arguments and the exact return Promise and
restores the original method at fixture teardown while still owned. The owned fallback logging
fixture uses that same attached-runtime/source identity and weak start/attach registration, with
transparent delegation and owned restoration on teardown/reload.

It does not bind whichever client happened to start last. The observer knows no card/source
readiness schema. It samples once immediately before the existing OSC receipt, then xterm detaches
the corresponding screen once inside that receipt's parser callback. The default helper returns
`sample`, `screen`, `cells` and a small `receipt` containing the existing request,
renderer-generation and frame identities; it never invokes `/tidy-ui-dump`.

Explicit `screen: false` uses the identical action/producer/render proof and receipt but returns
only `sample`/`receipt`, without detaching cells or writing screen artifacts. This choice belongs
to each active correlated request, including interleaved counter/screen requests; it introduces no
new protocol kind.

Component diagnostic/render tests and deliberately held-work frames retain the separate existing
capture paths.

Syntax CLI `settledStats` awaits that shared boundary once with `screen: false`, then asserts its
expected outcome once; it does not retry correctness predicates.
For a held operation, first observe the matching event and then sample the intermediate result.
Each explicit syntax counter request uses a new sequence number even when its label repeats.
The command or draft shortcut writes synchronously. After its receipt, a missing or malformed reply fails the test;
neither a previous file nor an unrelated notification can satisfy the request.

When a test also requires component rows, branch or palette metadata, `captureThenRenderDiagnostics`
takes the natural-frame counter/cell capture first and only then executes the explicitly rendered
component dump.
Each component dump must have its own name within that terminal's output directory.
For repeated captures, include the observation ordinal, not the current time.
The harness rejects an existing result before it sends the command.

The component dump describes that separate action, not another passive snapshot. Keep the
natural sample as the cold work baseline and assert subsequent diagnostic/warm work against it;
metadata rendering must not prewarm first adoption. Owned and shared shebang split/unified checks
retain that cold sample across resize and compare the entire native/local-work vector, rather than
replacing it with post-diagnostic counters.

`scenario` opts owned fallback results into that same final path explicitly with
`{ ownedFallback: true }`; genuine stock/no-owner and `awaitClassification: false` held-work paths
retain their explicit diagnostic captures. Fallback completion does not require native success.
Its primitive logger snapshot is only a sample, not journal-drain proof; `loggingFrame` and the
explicit journal-drain/render tests remain separate.

Recovery results observe the actual acquisition, released fixture gate or clock action before
awaiting current work; settlement does not predict a future process-loss notification.
For helper loss, mark the journal position before the action and wait for the attached client's
unavailability event with the same controller and a newer provider generation.
Process reaping remains a separate observation.
Frozen retained paint is not itself held work: completed SOURCE/STYLE and local rebinding use the same final boundary.

Truly held replies and SIGSTOP-pending operations keep event/frame observations until release.
Resource diagnostics after appearance Off follow the completed UI teardown action rather than
asking a disposed owner to report successful settlement.

### Cancellation and replacement

Settled capture has one watchdog across action and receipt, supports caller cancellation, and
rejects producer cancellation/replacement, renderer replacement and process exit rather than
accepting a successor's result. Ordinary acknowledgements copy no cells. Only active receipt waits
retain request identities; completion, caller abort or exit retires them without keeping
cancelled-ID history.

Late capture/cancellation packets and correlated errors with no active waiter are discarded before
copying cells, including output queued in the terminal parser when the bridge exits. Native
cancellation still travels on the existing correlated channel. Pending producer subscriptions are
reused across cancelled captures, not attached again to an unchanged unresolved Promise.

A delivered `false` completion cancels the covered request before normal-render/autocomplete
readiness checks, including a pending or stopped renderer. Frame changes invalidate only
successful drain proofs, not cancellation. Receipt waits are armed before sending their existing
request; startup `ready` remains the one unsolicited receipt. The original row-wise screen
persistence is unchanged.

### Autocomplete observation

The same selected-CLI import-graph pass identifies native `Editor` as well as the interactive
class; the loader checks both original module hashes. Start/cancel wrappers retain native
arguments, returns, Promise identities and debounce/request ordering. Native cancellation only
schedules another guard check: an abort-ignoring current request still owes its real Promise
completion.

A cancelled debounce wakes the observer without a 2 ms poll, and a successor retains the native
previous-task chain. Performance-mode preload instrumentation is unchanged.

## Diagnose a failed capture

When a settled predicate fails, the helper writes one bounded record to the test log.
The startup capture uses `syntax-startup`; later captures use `syntax-settled-result`.
Both project the failed receipt, readiness terms, provider counters and the matching owned
attempt. They do not request another sample, show the caller's label or expose the full snapshot.
A fixture-owned directory creation, copy or acquisition failure identifies its stage and any
allowlisted code. The broker distinguishes its own deadline or abort from request rejection,
metadata preflight rejection, and descriptor decoding. A describe count is not proof that the
broker accepted its reply. A stdio trigger describes why the transport retired. A deadline
trigger does not mean each pending request reached its own deadline. A verified cache digest
mismatch is evidence about the earlier cache check, not proof of what made acquisition fail.
A cache miss alone proves no mismatch. An offline fetch rejection is marked only for the
attempt that reached the fixture's network block. When a child exit is the first terminal event,
its exit code or recognized signal can be shown. This does not identify the OS-level cause.
If an EOF or deliberate shutdown came first, a later exit cannot replace that origin.

For a synchronous `ETXTBSY` in the fullscreen truecolor Follow Pi case, check
`syntax-startup.ownedStartup.launchProbe` in the log (the label precedes the JSON object).
The probe compares the cache file's device and inode after copying and at launch failure.
For a matching cache selection on Linux it counts writable descriptors still visible in Pi and
its direct children before cleanup. A partial scan can miss matches.
Even a complete scan with zero matches cannot rule out a writer that already closed the file.
The probe does not observe the kernel's execution target or identify the original writer.

For an unexpected exit in the editor padding test, check `editor-padding-failure` for the
active operation, last completed observation, recent input events and bridge termination.
Compare the requested shortcut with the keys Pi parsed and the handlers it actually entered.
An exit code of zero alone does not distinguish a shortcut from a quit action.
Missing or truncated history leaves the corresponding events unknown.

The Follow Pi matrix uses syntax-scoped cleanup. If readiness already failed, cleanup still runs
and any secondary failure or post-close spawn receipt is reported as `syntax-cleanup`. The
original assertion remains the test failure. When there is no primary failure, cleanup failures
still fail the test. The diagnostics remain in the existing CI job log; no capture is uploaded.

## Compile caches and PTY capture

Cache regression controls release two independent workers before first cache-directory creation
and two actual CLI processes before Pi startup against an empty private Node/Jiti cache. The
physical pair is followed by serial warm-hit and same-length changed-source checks; warm-loader
source-hash rejection stays mandatory.

A cold racer may reuse a peer's newly published entry, but at least one actual miss and subsequent
Jiti/native hits are required. Sharing compiled source never shares module evaluation, HOME or
sessions. Startup gates are bounded test controls, not cache locks or retries. The maintained
executable fixture `tests/fixtures/terminal/compilation-cache-control.mjs` owns a separate child TMPDIR so
other scheduled files cannot warm its cache first; no function serialization or nested test-runner
pool is needed.

Pi processes share only a fresh suite-private cache of compiled Node/Jiti source. All test-file
workers in one runner invocation use the same cache; the owning runner removes it after the suite,
not when an individual worker exits. Every process still evaluates modules anew and gets its own
HOME, agent, settings, workspace, temporary directory and session.

Jiti's documented temporary cache subdirectory is linked to the private compiled-source cache; no
other temporary files or runtime module objects are shared. A real CLI control checks accepted
native cache reuse, Jiti hits, fresh process/module execution, same-length source invalidation and
warm-loader source-hash rejection.

These controls check behavior and work counters, not V8 source-coverage precision; dedicated
unit/GC launch environments are unchanged.

### PTY bytes and terminal cells

Python transports actual PTY output into `@xterm/headless`. Explicit capture fences detach screen
text and complete cells synchronously in the matching OSC parser callback, before later bytes can
advance the emulator. Ordinary command/frame acknowledgements copy no cells. The parsed receipt
already orders all preceding bytes, so fences do not drain unrelated following parser work;
shutdown still drains its owned queue.

Cells are persisted row by row in the unchanged JSON array format, without building another
whole-screen JSON string. Physical-screen assertions inspect terminal cells, including
foreground/background/attributes and cursor width, not only calls to `component.render(width)`.
The terminal emulator answers native cursor/device queries.

Each PTY has a streaming UTF-8 decoder before xterm. Each transport chunk still queues one native
FIFO write, even when it yields no text. The decoder completes split characters in order, leaves
ASCII control sequences intact, replaces malformed UTF-8 and discards an incomplete character at
EOF.

Saved `terminal.ansi` bytes are not decoded or rewritten. The latest write callback drains the
text queued from all preceding chunks; a partial character still needs its remaining bytes. This
input adapter avoids the byte decoder bug in the pinned xterm 6.0.0
([issue #6003](https://github.com/xtermjs/xterm.js/issues/6003)); it can be removed once a
released dependency containing [fix #6004](https://github.com/xtermjs/xterm.js/pull/6004) passes
the split-stream and receipt controls.

### Row overflow, shutdown and resize

Row-width checks first apply the selected Pi's native cursor composition to component rows:
internal hardware/fake-cursor metadata is not terminal output. They then queue independently reset
painted rows and check overflow in every row's parser callback, retaining complete
text/attribute/cursor/cell controls and draining queued rows before disposal even on failure.

ASCII and wide-glyph cursor regressions require real overflow rejection and no parser errors; this
is not control-sequence stripping or log suppression. During the existing two-second SIGTERM
grace, the bridge continues forwarding PTY bytes so a graceful exit cannot block on a full output
buffer.

Buffered tail data precedes the reaped exit status and numeric shutdown receipt; a drain/transport
error fails the test after cleanup. Resize waits with a bounded deadline for a fresh, matching PTY
ioctl receipt and the fixture's observed Node TTY width/height, not a fixed sleep or quiet output;
unchanged dimensions still require a fresh receipt.

The observer samples geometry on native resize/session-start events, adds no render requests or
draft commands and removes its listener on shutdown. A controlled regression delays ioctl and
pauses Pi after ioctl acknowledgement, checking width-only, height-only, identical-size and
repeated-target transitions in both modes.

Input exercises real keyboard sequences and normalized mouse clicks/selection; no production
pointer observer is introduced.

## Strict control comparisons

- Compare actual call arguments, results, cumulative model contexts, persisted metadata and saved session bytes
  exactly before and after UI actions. They must remain unchanged. Presentation checks cannot relax these comparisons.
  Replay must produce zero new tool calls, results or model requests.
  Representative third-party metadata tests the shape, not execution of installed AFT.

- Compare native opt-out/restoration with appropriate native controls, retaining all available
  output. Normalize only an explicitly variable field, such as native execution duration across
  separate executions; never erase semantic text to make a comparison pass.

- If expected Bash output is missing from a card, compare the saved tool result, the next model
  context and the expanded card for the same call. If the text is present in both records but
  missing from the card, investigate presentation. If it is missing from both records, rendering
  alone cannot explain the difference.

  A controlled run on Pi 1.0.1 with Node.js 22.19.0 on Linux x64 reproduced Pi closing the output
  stream before receiving bytes Bash had already written, without pi-tidy-ui loaded.
  `exit_code: 0` and `truncated: false` do not guarantee complete capture or establish the cause
  of a new failure. Keep the exact comparison and retain the failing run.

- Pi 1.0.0 is a historical example: native live edit preflight differed from persisted replay.
  Compare an edit native override with unpatched replay of the identical session, not a fresh execution whose
  header may include an asynchronous preview. Native Bash can also have a renderer-local `Took`
  row when the saved result has no recorded duration; compare reload/fresh history with a real
  unpatched replay rather than removing timing rows.

- Check complete source/command reconstruction without trimming source characters. Distinguish
  frame padding from actual source indentation and trailing spaces.

- At narrow widths find complete expected summary row blocks, not only shared title prefixes. When
  user cards are present, identify Bash frames by actual `$ ` content, not by assuming every `┃`
  panel is Bash.
