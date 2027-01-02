# Process supervisor control modes

This standalone test helper supervises a single noninteractive root. It is not the project test runner.
Run `cargo test --frozen --all-targets` with the pinned Rust toolchain and cached dependencies.
Tests launch real processes. The ignored test functions are subprocess payloads, not coverage claims.

## Exchange

Start the helper with `--control-v1 RUN FILE CASE LIFETIME GENERATION` or `--control-v2` with the same arguments.
Keep the owner's stdin writer open through completion. Send commands on the separate readable stderr slot
and drain replies on stdout concurrently. Windows requires overlapped lifetime and receipt pipes.
The payload receives null streams. Owner loss can trigger disposal without a command.

Each frame is a little-endian 32-bit length and 1 to 1,048,576 bytes of UTF-8 JSON.
Check `HELLO`, then send `START` with command sequence 1. Use the selected version in every envelope.
Require matching `run`, `file`, `case`, `lifetime`, `generation` and contiguous sequence numbers in each direction.
The launch profile is `require: "root"`, `shutdown: "discard"`, `stdio: "null"` with `budgetMs` from 1 through 2000.
See `tests/control.rs` for encoding the program, arguments, working directory and environment.
`STARTED` is not application readiness. `EXIT` and `COLLECTED` concern the root only.
Send `DISPOSE` with sequence 2 and an empty body to end a successful exchange, even after root exit.
Check `ACK`, `FINAL` and the helper's exit independently. Missing evidence is not success.
Neither version certifies a whole tree as empty or a workspace as reusable.

## Version 2: intervention evidence

Require `v: 2` and `HELLO.body.interventions: true`. Never retry with version 1 when the journal is required.
Version 1 has no journal. In both modes, the early `INTERVENTION` receipt concerns the root shutdown path;
it is not a record of all actions or their effects.

`FINAL.body.interventions` contains `complete`, `omitted` and an ordered `actions` array.
`FINAL.body.complete` describes the disposal exchange, not the completeness of this evidence.
A truncated journal can accompany successful cleanup. Reject incomplete evidence when evaluating nonintervention.

Each record contains the action `id`, `reason`, `method`, `scope`, opaque `target`, `phase` and `result`.
IDs are local to the lifetime generation. A target is not a PID or a signaling capability.
`beforeRootExit` and `afterRootExit` refer to the supervisor's observation of root exit, not wall time.
`accepted` means the call succeeded, not that it caused a particular exit. `targetAbsent` records Unix ESRCH.
`failed` includes a sanitized `error` category. Treat any unknown outcome as unverified.

Linux records SIGKILL attempts against the root and adopted members. macOS records direct-child kill attempts only.
Windows records `TerminateJobObject` as one Job action even for an empty Job. `before` and `after` report observed
`active` and `total` counts or null when unavailable. Job accounting alone cannot establish process exit.
`membership` distinguishes matched initial counts from a mismatch, unknown capture or subsequent total-count drift.
`killOnJobClose: "armed"` records the automatic policy, not its effect. If the Job might still act on close,
the journal remains incomplete. Losing the supervisor or the receipt cannot establish nonintervention.
Signals from other processes are outside the journal.

On Windows, `cargo test --frozen job::disposal` exercises two failures with real processes.
One test restricts only the Job handle used to query the process list. The other adds a member between
capture and termination. Both require a failed disposal result and incomplete evidence despite successful
termination. The tests check process handles independently before closing the Job.

The lifecycle thread reserves space before launch, records intent before each call and then records the return.
It retains the first 1,024 actions, counts further attempts in a saturating counter and marks the journal incomplete.
This leaves space for the envelope within the frame limit. Rescue never waits for the reader between actions.
The journal is delivered only in `FINAL`; it cannot replace an independent witness armed before the operation.
