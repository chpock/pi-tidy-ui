# Request execution and resource ownership

A native request passes through several different completion points: validation, admission, preparation, computation, encoding and transport delivery. Finishing computation does not release its physical request slot or establish that a continuation’s reply was delivered.

This chapter follows those transitions.
The [protocol reference](protocol.md) owns exact request fields, execution dispositions, accounting definitions and numeric defaults.
The [runtime chapter](runtime.md) describes the threads and transport frontends;
the [source engine](source-engine.md) and [generic style resolver](protocol.md#rule-input-and-style-resolution) describe the computations.

## One request from ingress to delivery

Consider a valid `stream.open` on an already-bound route:

1. The transport inspects the complete application body with the bounded probe from `protocol/probe.rs`.
   It passes the original bytes and the routing observation together to `Route`.
2. `runtime/ingress.rs` uses that observation to select the DATA lane.
3. `runtime/scheduler.rs` reserves a physical route job and decoding allowance.
   `protocol/request/data.rs` selects and validates the operation; `runtime/request.rs` supplies the grant for the owned SOURCE payload.
4. The route submits the owned request to its assigned parser worker. The worker places it in that route’s queue.
5. When the route receives a turn, the scheduler passes only the validated `SourceOperation` to `source/service.rs`, which prepares a job and creates its continuation binding. Correlation/admission metadata and request credit remain caller responsibilities; parser state remains worker-local.
6. `source/engine.rs` advances the job through cooperative parsing turns. Other eligible routes can receive turns between them.
7. The scheduler transfers any newly retained state allowance to its persistent state owner, then constructs and encodes the result.
8. The encoded `Delivery` keeps the original physical slot. Separate worker-owned acknowledgment metadata identifies the continuation whose reply is pending.
9. A successful direct flush or public SDK ownership handoff acknowledges the delivery. The worker then releases acknowledgment metadata. Abandoning the delivery instead causes the worker to discard the affected continuation.

A finite `highlight` follows the same request and delivery path without leaving a parser continuation. `styles.resolve` uses the same DATA authority and scheduler, but prepares a resolver job rather than mutating SOURCE state.

## Routing is not authoritative validation

The routing probe in `protocol/probe.rs` reads the apparent operation and correlation ticket.
It borrows raw JSON values rather than constructing a general JSON tree or materializing source text.
It handles valid JSON escapes in field names and tickets.
Both carriers pass the result of their first probe with the original frame to runtime ingress, which uses it without repeating the probe.
The direct `Route::receive` interface also probes once when given raw bytes.
Stdio still handles transport cancellation before probing.

Before that probe, a quote- and escape-aware scanner bounds nesting. This is separate from typed request validation: the raw/ignored-value JSON scanner has its own nesting storage, so a later typed decoder’s recursion guard is not sufficient protection for the earlier probe.

A recovered ticket permits a correlated refusal; it does not make the request valid.
The DATA decoder still checks its input depth independently.
The authoritative decoders subsequently check operation shape, required and forbidden fields, identity, numbers, strings and operation-specific limits.
`protocol/wire.rs` supplies the shared primitive checks; common operation names and source-free CONTROL decoding live in `protocol/request.rs`.
The DATA decoder reads the operation and selects the SOURCE or STYLE validator after runtime reserves the decoding allowance.
Numeric checks follow the protocol’s JSON number interpretation rather than assuming that integer-valued inputs must use integer-looking tokens.

### SOURCE allocation

The SOURCE decoder in `protocol/request/data/source.rs` checks size, version, instance and correlation before applying the finite/open, append or close schema.
Its public Rust entry point is `source::request::decode`.
The decoder owns `SourceRequest`: the correlation ticket, common admission metadata and a typed `SourceOperation`. It retains the ticket and passes its storage charge, not the ticket buffer, to the operation decoder. Each operation decoder keeps its forbidden-field checks, admission policy, value validation, additional reservation and owned-operation construction together.

`source/model.rs` owns computation inputs and results, not the request envelope. `source::Service::start` consumes a validated, admitted operation without requiring JSON, a ticket or a queueing policy. The scheduler retains the original decoded header while queued and releases its residual ticket as soon as preparation returns, before state reconciliation or result encoding. The existing request credit continues covering its obligation; releasing metadata does not release the physical job.

The finite/open decoder first measures the supplied source strings and their aggregate logical-line count. It also validates source identities and rejects duplicate keys within a finite batch. Only after the complete plan passes and the owner grants additional capacity does it construct owned source strings.

Each valid operation requests one additional allowance. Finite/open charges the request header, borrowed-plan capacity, output source headers, metadata storage and twice the decoded source bytes. Append charges the request header, ticket/key/lease storage and twice the decoded append bytes; close charges the request header and ticket/key/lease storage without a text payload. Owned metadata is charged by capacity, not encoded JSON length. A refused grant reports `data_limit` without starting computation or constructing the owned operation.

This prevents a valid early member of a batch from causing unbounded owned allocation before an invalid later member is encountered. The borrowed scan and metadata decoding still operate within an already-admitted frame and decoding allowance; this is not a claim of zero allocation before the additional request grant.

### STYLE allocation

STYLE retains the admitted raw frame while queued. `style::request::StyleRequestPlan` inspects the rule input and context dictionary without expanding the dictionary into owned scope arrays. `style::contexts::ContextPlan` counts the expanded context words, including copied prefixes, and charges each row even when that row contains no scope words. Its context-only errors are separate from portable style-value validation and rule compilation; this does not change reservation terms or operation-specific fault mapping.

When the worker receives the request’s turn, `runtime/scheduler.rs::prepare_styles` inspects that immutable frame again and reserves the combined plan before compiling caller rules or materializing contexts. The second inspection occurs at the ownership boundary where the resulting objects will be created; borrowed plans do not cross threads or outlive their frame.

`style::StyleWork` owns the original physical credit through matching, result growth and error/cancellation handoff. Its private implementation uses the common `Credit`, not a scheduler-owned allocation abstraction. Matching workspace and one allowance per distinct expression retain their existing accounting; consuming work transfers the live guard with the result or failure, rather than releasing and reacquiring a slot.

## Separate CONTROL and DATA lanes

`describe` uses source-free CONTROL admission. SOURCE operations and generic STYLE use DATA admission. Each lane has its own request/reply bounds, physical slots and byte reservations.

The separation lets a route obtain descriptor metadata while its DATA slots remain occupied by computation or undelivered results. There is no theme-catalogue, profile-admission or refresh work in the current protocol.

`protocol/description.rs` builds descriptors from the process's fixed grammar/vocabulary identity, shared configured limits and pure `stats::PoolStats` observations. Runtime supplies the same field-identical pool/ledger snapshots; representation does not depend on a pool handle, ingress implementation or concrete credit guard. It does not parse source, compile caller rules or resolve card palettes merely to answer a metadata request. The counters describe their particular owners; a descriptor is not a barrier proving that all previously submitted DATA work has settled.

## What a credit owns

`credit.rs` implements the shared reservation ledger. A `Credit` is an ownership guard: while the guard exists, its byte allowance remains charged. A route-associated credit also owns one physical DATA or CONTROL job slot.

There are two different uses of the ledger:

- **Request ownership:** a route-associated credit follows an unsettled operation.
- **Persistent ownership:** a credit without a route pays for retained state, compiled definitions or accounting metadata without claiming another physical request slot.

The queued-job counter is a subset of unsettled jobs. Moving a request into preparation marks its credit started and removes it from the queued count; it does not free the job slot.

Byte allowance can grow before allocation, shrink after objects are destroyed, or transfer to another owner in the same ledger. A transfer moves already-admitted bytes without first releasing and then reacquiring them. Physical job ownership does not transfer with those bytes.

The scheduler keeps the request's correlation ticket, delivery sender and receipt in a common envelope.
A queued request holds its input and original `Credit`.
When SOURCE preparation starts, `Funding` takes that credit and records the decoded-input base and the amount already transferred to retained state across SOURCE turns.
STYLE passes the original credit directly to its work instead.
On success or failure, finalization takes the original credit without the SOURCE accounting history.

### Moving work into retained state

A growing SOURCE operation can leave an idle parser checkpoint, binding strings and table capacity behind. That retained memory must outlive the request.

The scheduler compares the source service’s current persistent ownership with its existing idle-state credit. Net growth is transferred from the job that admitted it. The job records the transfer so subsequent absolute work-reservation callbacks do not charge those bytes a second time.

This reconciliation also runs on failure.
On preparation failure, the SOURCE service discards any affected parser work but can leave reusable vector capacity in its tables.
If failure occurs after a job has passed to the scheduler, the scheduler discards it instead.
In both cases, the scheduler reconciles the remaining state against the same request credit before reducing it to the error reply's capacity.
There are no more SOURCE work-reservation callbacks for that request, so this transfer does not need the cumulative history.

“Idle-state credit” does not mean every byte it pays for belongs to an idle parser. Route/binding metadata and slot capacity remain persistent service ownership while a parser state is temporarily moved into a busy job.

## Queue ordering and computational turns

Each worker’s scheduler keeps a FIFO queue for each route and a separate rotation of routes eligible for a turn. An unfinished job returns to the front of its route’s queue; the route returns to the back of the rotation. Later operations on that route therefore do not overtake it.

This is native route fairness, not the consumer’s newest-card-first scheduling policy.

`try_now` refuses rather than joining an existing worker turn sequence. It also refuses a mutation whose lease is still held by an unacknowledged earlier SOURCE delivery. `bounded_queue` may wait, but its deadline belongs only to the queued phase. It is not a timer that interrupts an operation after preparation begins.

A turn first removes cancelled entries and expired queued entries, then selects one eligible route. Preparation returns running SOURCE or STYLE work (or delivers an immediate result); computation advances one existing quantum before an unfinished job returns to its route. A `Finalization` carries credit and optional SOURCE authority into encoding or failure cleanup. A queued refusal uses that same path without implying that computation started; a successful SOURCE result may retain its job for delivery acknowledgment. These ownership types do not replace the ordering rules: preparation is not proof that execution started, buffer replacement still needs overlap funding, and actual transport settlement remains separate from computation.

A full worker mailbox can also produce a correlated `busy` refusal for an already-admitted submission. That refusal still follows the credited reply path; mailbox rejection is not an excuse to detach bytes from their owner.

### Turn boundaries

A SOURCE turn advances the current source within the engine’s line/byte/elapsed-time quantum. The checks occur between parsing units. A single regex call is not preemptible, and the engine permits useful progress before yielding.

A STYLE turn resolves one requested context. Native-definition compilation, caller-rule compilation, context expansion and final JSON encoding are separate bounded phases, not secretly subdivided into one-context turns. Consequently, the quantum is not a hard upper bound on every worker action.

For a finite SOURCE batch, the service advances members in input order. Completing one member does not stream a partial batch reply; its result remains owned while later members run.

### Waiting for an earlier delivery

The scheduler can compute a new checkpoint before its reply has been handed off. It therefore retains the completed SOURCE job’s affected-lease metadata in an `unhanded` collection.

If the next queued operation targets that lease, the route is blocked until the earlier receipt is settled. The scheduler skips such a route while considering other routes. If no route can progress, the worker can block until a receipt wakeup or the next real expiry instead of polling the same blocked queue.

## Encoding and transport delivery

`source/model.rs` owns typed SOURCE result values, and private `source/reply.rs` implements their flat serialization. The scheduler's success finalization accepts either computation's serializable body directly; there is no additional DATA serialization enum. `protocol/reply.rs` composes the generic envelope and writes it through one bounded JSON writer. SOURCE run pairs are serialized directly rather than first being copied into an intermediate JSON value tree.

The writer checks the encoded ceiling while writing and asks one boolean authorization hook for each new absolute output capacity before reserving it. `runtime::encoding::encode` captures the request's existing byte base once and authorizes base plus capacity through the same live credit; overflow or denied growth maps to started `data_limit`, not the ledger's `busy` refusal. Byte-ceiling failure remains started `reply_limit`. Unfunded encoding uses the same bounded writer without a ledger. Structured results and encoded bytes can coexist during serialization, so both must remain funded until the structured reply is destroyed; the caller retains credit with the returned buffer through settlement.

For a successful SOURCE result, the scheduler then:

1. Removes no-longer-needed completed-job buffers.
2. Transfers the affected-lease acknowledgment allowance to a worker-owned guard.
3. Funds replacement acknowledgment-vector capacity before old and new buffers coexist.
4. Reduces the original route credit to the actual encoded buffer capacity.
5. Sends a `Delivery` containing the bytes, receipt and original physical credit.

A `Ticket` initially owns automatic cancellation. Successfully taking its delivery transfers that responsibility to the delivery; destroying the consumed ticket must not cancel the returned result.

### The delivery boundary differs by carrier

For direct mode, `transport/stdio.rs` calls the delivery’s flush completion only after the frame has been written and flushed. The buffer is destroyed before its native credit is released.

For shared mode, `transport/shared.rs` constructs the public SDK’s owning response object before acknowledging the native handoff. Subsequent SDK/router buffering is a different ownership boundary. Native handoff does not prove that a remote consumer received, validated or published the result.

Acknowledgment changes only a pending receipt to committed. If cancellation already won, a later flush or handoff does not turn that cancelled receipt into success. On its next cleanup turn, the worker discards the affected SOURCE continuation.

## Failure and pressure

A refusal before computational work starts can report `not_started`. Once a source job has started, later errors retain that execution disposition. STYLE jobs also carry an execution disposition through preparation, computation and encoding. This flag describes execution authority, not whether a visible result was delivered or whether a parser counter is nonzero.

If a `Ticket` loses its delivery sender, both polling and awaiting report `worker_gone` with the conservative `started` disposition: no delivery means there is no receipt proving that the admitted computation never ran. This applies even if the request might still have been queued. A known failure before worker handoff, including a rejected submission or bind, retains its genuine `not_started` evidence. Sender loss alone proves neither that old computation stopped nor that a separately managed shared service should be restarted.

The important cleanup paths are:

- **Invalid or unadmitted request:** no parser job is created. Any acquired temporary guards are released with their owned data.
- **Queued cancellation or expiry:** the scheduler removes the request and produces its bounded error delivery.
- **SOURCE preparation or execution failure:** the service explicitly discards affected continuation authority, including partially completed work.
- **STYLE failure:** partial contexts, cursor and result data are destroyed, but the physical credit is returned to the scheduler for error delivery rather than released early.
- **Encoding failure:** a successful computation is not published as a partial result. SOURCE cleanup still retires any affected continuation.
- **Abandoned encoded SOURCE delivery:** its receipt causes worker-side continuation discard.
- **Route closure:** queued operations are rejected, route-owned source state is closed, and unhanded results for that route are cancelled.

Capacity pressure is reported at the boundary that cannot obtain its allowance. The ledger does not make arbitrary live ownership reclaimable. Dropping an unrelated waiter does not free a still-owned physical job; a compiled generic rule definition retained by running STYLE work also remains funded after its cache entry is removed.

The native paths do not promise a general least-recently-used eviction pass to make every new request succeed. State expiry, explicit close, route teardown, completed delivery and definition ownership release have their own mechanisms. A caller must handle the resulting refusal rather than treating absent immediate capacity as permission to duplicate work.

## Which cost each guard protects

The exact defaults and accounting definitions are in the [protocol reference](protocol.md). Their enforcement points serve different purposes:

| Protection | Cost bounded and enforcement point |
|---|---|
| Outer framing | Carrier capture before application interpretation; direct framing is in `transport/frame.rs` |
| DATA and CONTROL body bounds | Complete serialized application messages, including envelopes; checked at ingress and during reply encoding |
| Physical route/global jobs | Concurrent ownership of admitted work and undelivered results; reserved in `credit.rs` |
| Queue bounds and wait deadlines | Unprepared work awaiting a worker turn; enforced by `runtime/scheduler.rs` |
| Source bytes and logical lines | Supplied classification workload, including aggregate finite batches and cumulative appends; enforced by request/service/engine checks |
| Classified-line window | The amount passed to a non-preemptible line parser; excess supplied coverage is represented as unclassified, not silently omitted |
| Expanded context words and decoded-result charge | Compact input can expand substantially, and empty rows still consume storage; checked before STYLE expansion and during SOURCE/STYLE result construction |
| Selector and workspace bounds | Rule compilation and matching storage, including depth before native selector calls |
| Lease counts and retained-state allowance | Long-lived continuation ownership; checked by the engine and reconciled by the scheduler |
| Rule/context admission limits | Caller rule structure, trusted scope-name lookup, qualified context depth and generic resolver workspace; checked before selector compilation or expansion |

These are controlled application allowances, not measurements of whole-process memory. Grammar assets, private parser heaps, allocator behavior and private SDK buffers are not interchangeable with ledger bytes. In particular, the public shared SDK can receive or decode data before application admission runs. Producer-side bounded encoding and consumer negotiation remain necessary; post-decode validation cannot undo an earlier large decode.

The daemon refuses source beyond its policy. It does not choose a useful prefix from arbitrary UI text. Prefix selection and retention of the full display text belong to the consumer.
