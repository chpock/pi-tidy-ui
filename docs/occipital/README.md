# Occipital internals

Occipital is a persistent, theme-independent syntax service. It accepts **supplied source text**, parses it with bundled Syntect grammars, and resolves portable scope contexts against a caller-supplied generic style definition. It can run as an owned stdin/stdout helper or as a user-managed shared module. Neither mode requires Pi as a host.

The daemon does not execute source, read the files named by source hints, select palettes, decide which transcript rows are visible, measure terminal columns, paint ANSI or manage Pi settings. Those are consumer responsibilities. Toolview is one consumer; its [highlighting pipeline](../syntax-highlighting-spec.md) is documented separately.

## Start here

| Question | Chapter |
|---|---|
| How is the executable started; who owns threads, pipes and routes? | [Runtime and transports](runtime.md) |
| How does a request enter the worker, receive turns and release resources? | [Requests and resources](requests-and-resources.md) |
| How do finite parsing, checkpoints and provisional tails work? | [Source engine](source-engine.md) |
| What can a generic rule definition express? | [Application protocol](protocol.md) |
| Where do grammar assets, scope IDs and fingerprints come from? | [Assets and maintenance](assets.md) |
| How do I obtain, verify and patch a grammar source? | [Grammar maintenance](grammar-maintenance.md) |
| How is a binary built, selected and distributed? | [Release delivery](../releases.md) |
| What changed in a helper version? | [Occipital changelog](CHANGELOG.md) and [independent release-note workflow](../releases.md#changelogs-and-release-notes) |

The protocol reference is the exact source for wire fields, advertised limits, numeric interpretation and operation semantics. Source paths are checkout-relative. The manual is packaged; source, test harness and conformance fixtures require a repository checkout.

## Theme-independent computation

```text
supplied text + syntax hint
        │
        ▼
SOURCE: parser state → byte ranges + ordered scope contexts
        │                                     │
        │                       generic rule definition
        │                                     │
        └─────────────────► STYLE: common property resolver
                                              │
                                              ▼
                                indexed style expressions
                                              │
                                              ▼
                            caller binding, layout and paint
```

SOURCE is theme-free. A palette or rule change does not invalidate parser checkpoints or require new source text. STYLE is source-free: it receives vocabulary-qualified contexts and a generic definition, not text to parse. The Rust resolver uses trusted scope-name lookup and Syntect matching; context-qualified rules can restrict a path to its nearest owner without introducing a language-specific matcher or parser pass. Caller bindings are opaque numeric references. Rust has no knowledge of Pi's `mdHeading`, `syntaxKeyword`, local palette IDs or card-role names.

A context is an **ordered full scope stack**, not a language token category. An empty parsed context still proves classified coverage. Unclassified text has no such proof and must not be represented by inventing an empty classified context. Replies carry self-contained context/style tables; there is no synchronized per-client dictionary protocol.

This separation lets consumers reuse parsing across recoloring, reuse styles for repeated contexts, and retain geometry independently. It keeps grammar/selector interpretation on one implementation side rather than recreating Syntect matching in JavaScript.

## Runtime topology and state ownership

```text
stdio carrier                         shared SDK carrier
reader → route facade                 SDK callbacks → route facades
                  \                   /
                   ingress + shared credit
                     │             │
                CONTROL           DATA
                     │             │
                describe     route-affine parser worker
                                   scheduler → SOURCE / STYLE
                                             │
                                             ▼
                                   credited encoded delivery
                                             │
                              pipe flush / SDK ownership handoff
```

| Lifetime | State and owner |
|---|---|
| Process | Instance identity, immutable grammar/vocabulary assets and shared physical-credit ledger |
| Parser worker | Syntect state slots, scheduler/route queues, source-service bindings, compiled generic definitions and active work |
| Route | Revocable authority to use that worker; external streaming leases cannot be used from another route |
| Request | Correlation, input/preparation, cancellation/deadline state, result construction and physical reservation |
| Delivery | Encoded reply and enough authority/credit to finish or abandon its handoff safely |
| Consumer | Palette/settings, UI usefulness, logical source versions, retained results and final presentation |

Parser work is constructed, mutated and destroyed on its owning worker. The asynchronous runtime handles transport/control orchestration, not arbitrary concurrent mutation of parser objects. Revoking a route makes its authority unusable even when a delayed callback still holds a facade.

## Walkthrough for another consumer

1. Start the framed helper, or bind the advertised internal service through the public shared SDK. Stdio is **not JSON-lines** and is not a command that prints colored input.
2. Send `describe`. Admit the exact v4 capability/revisions, asset and vocabulary identities, result bounds and operations before using the provider.
3. Choose supplied logical source text, its client identity/version and a syntax hint. For finite text, send `highlight`; a path is only a syntax hint, so source bytes must be supplied. Streaming uses `stream.open` and acknowledged `stream.append` transitions.
4. Validate the SOURCE reply's correlation, source/version, byte coverage and context table before retaining it. Byte offsets are UTF-8 scalar boundaries, not UTF-16 positions or terminal columns.
5. Send missing contexts to `styles.resolve` with the current generic rule definition and its bindings. The daemon returns indexed expressions only; the consumer materializes palette/card roles locally.
6. Validate those expressions and indices, bind local colors, then measure/reflow/paint according to the consumer's own presentation policy.
7. Close streaming work when no longer useful. Cancellation is a request to stop work, not proof that nothing ran. Keep resource ownership until actual transport settlement.

The [protocol operations](protocol.md#source-input-and-syntax-hints) give exact request/response shapes; [request execution](requests-and-resources.md) explains when observable stages occur. Finite work needs no retained streaming lease. A compatible style request can reuse source contexts, but incompatible assets/vocabulary must not reinterpret old IDs.

## Configuration and observation boundaries

Occipital has no theme or profile catalogue and no theme-refresh operation. The consumer's locally selected palette is separate from the daemon's readiness and SOURCE/STYLE lifecycle. Source paths and palette selection never trigger daemon file reads. `describe` reports daemon capabilities and runtime counters only; it cannot prove that a consumer displayed a result.

Fatal executable errors emit a safe code on stderr and exit nonzero. Descriptor/runtime fields expose application state and cumulative counters; they are not a full daemon log, a terminal screenshot or whole-process RSS accounting. Toolview's journal and runtime-health UI belong to the [extension diagnostics layer](../debug-logging-spec.md).

Controlled budgets bound admitted application work and retained logical data. They do not preempt a running regular expression or account for every parser/allocator/SDK byte. See [resource guarantees](requests-and-resources.md) before interpreting a limit as a time, security or physical-memory guarantee.

## Implementation boundaries

- `main.rs`: process composition and mode selection.
- `runtime/mod.rs`: canonical thread/route, admission, scheduling and guarded-delivery interface. Private `runtime/pool.rs` owns startup/join and route facades; `runtime/worker.rs` owns the entire scheduler/message/cleanup lifecycle. `runtime/ingress.rs`, `runtime/request.rs` and `runtime/control.rs` own lane admission, DATA decoding credit and source-free authority respectively.
- `transport/{stdio,shared,frame}.rs`: carrier lifecycles and direct framing, with separate pipe-flush and SDK-handoff settlement.
- `protocol/`: common identity and admission metadata, request decoding, routing and depth probes, bounded output and descriptor representation.
  `protocol/request/data.rs` reads the DATA frame and selects the exact SOURCE or STYLE validator under `protocol/request/data/`.
  The validators use typed SOURCE values and the STYLE context and rule admission plans.
  The feature facades re-export the request adapters, but parsers and matchers do not call them.
  The decoder uses the SOURCE grant supplied by runtime; it has no concrete worker or credit ledger.
- Private `runtime/scheduler.rs`: one queued/running/cancellation/receipt state machine with fair computational turns and physical delivery ownership. Public `runtime/encoding.rs` connects generic output capacity to the existing credit; shared `credit.rs` owns the ledger independently of runtime.
- `source/mod.rs`: canonical Rust SOURCE interface; private `source/model.rs`, `source/engine.rs`, `source/service.rs` and `source/reply.rs` own domain values, parsing, continuation authority and flat result serialization respectively. `source::request` exposes the protocol's SOURCE decoder and request envelope.
- `style/mod.rs`: canonical portable values and resumable work, with private `style/model.rs` and `style/work.rs`; public `style/contexts.rs`, `style/rules.rs` and `style/resolver.rs` own bounded context admission, rule compilation and matching. `style::request` exposes the protocol's STYLE request adapter.
- `fault.rs`, `limits.rs`, `stats.rs`: execution failures, shared fixed/configurable policy and field-identical resource/pool observations without live ownership.
- `build.rs`, `src/grammars.rs` and `src/vocabulary.rs`: load the prepared grammar set and assign portable scope IDs.

The SOURCE facade exposes typed commands/results and worker-local parser/service ownership independently of private filenames. `source::Service::start` takes a validated `SourceOperation`, not a transport ticket or queueing policy; runtime owns those separately. Rust callers can decode a SOURCE request directly through `source::request::decode`.
The common DATA reader uses the same decoder when the operation is SOURCE.
Shared configuration is `limits::Limits`, failures are `fault::Fault`, and common request admission is `protocol::Admission`. This separation lets another consumer manage its own usefulness, caches and presentation without changing source computation or embedding today's UI controller into the daemon interface.

The STYLE interface exposes portable `style::{Ink, Expression, StyleKind, Styles, StyleError}` and `style::{StyleWork, StyleFailure}`. Context admission, rule compilation and matching each have a separate error domain under `style::contexts`, `style::rules` and `style::resolver`; value validation cannot return a context error. Matching depends on style values and trusted grammar scopes, not the context JSON decoder or SOURCE. The request adapter composes borrowed context/rule plans, while resumable work deliberately retains the existing common credit guard. These are generic daemon responsibilities, independent of consumer palettes, caches or UI scheduling.

`protocol::reply::Reply` represents and serializes generic envelopes without a concrete ledger. Its capacity authorization hook runs before output growth; `runtime::encoding::encode` connects it to the caller's existing credit. SOURCE and STYLE bodies serialize directly rather than through a redundant DATA result enum. Descriptors consume common `stats::{PoolStats, Snapshot}` observations supplied by runtime, not a pool handle or a completion barrier.

The [runtime interface](runtime.md#implementation-map) exposes the existing operational types through `runtime` rather than committing consumers to its private file layout. Carrier entry points remain explicit under `transport::{stdio,shared,frame}`; no generic transport interface replaces their different settlement rules. Shared failures, policy, observations, credit and vocabulary stay independent leaves because both computation and orchestration use them.

The integration test directories mirror the five subject areas under `src/`, not individual source files.
Cargo does not discover individual test files nested in those directories.
Register each new target in the crate's `Cargo.toml`.
To select one from the repository root, use `cargo test --manifest-path crates/occipital/Cargo.toml --locked --offline --test <name>`
with [prepared inputs](../testing/inputs.md#rust-and-the-shared-host).

These paths are relative to `crates/occipital/` (`src/` for runtime modules).
The separate `crates/grammars/` project builds the Syntect set from pinned bat sources.
See [assets and maintenance](assets.md) for dependency and identity details. Return to the [extension manual](../README.md).
