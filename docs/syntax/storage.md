# Syntax storage, identities and lifetimes

The client separates logical source ownership from actual storage holders. This chapter explains numeric admission, retained data and release; [work](work.md) owns execution/fallback authority and [requests](requests.md) owns outstanding physical operations. Transcript rows use a [different retention policy](../render-cache-spec.md).

## Follow the storage holder, not just the source record

`SemanticRetentionPool` in `src/highlighting/storage/semantic-retention.ts` owns the source-entry index, the context arena and all retained-data pressure decisions. `SourceExecution` owns the pool and exposes operation-scoped `GeometryFunding` through the card-facing capability. That funding capability supplies numeric grants for card construction, palette preparation, paint and measured geometry; it neither authorizes SOURCE work or fallback nor owns retained payloads. Execution passes the shared storage dependencies to `StylePublication` and the Pi fallback coordinator.
Both use the same data budget as geometry; neither has a separate capacity or charge ledger. Publication owns selection/cache/coverage/group charges in the existing cleanup sets; execution alone owns physical job credit and consumes release receipts synchronously. Erased record views add no per-source/job/group allocation. The calculation-only STYLE helper uses scratch funded by its publication caller. Semantic data, Pi projections, measurements and compiled presentation therefore participate in one existing local logical-data authority without making the budget retain UI objects.

The allocation path is concrete:

```text
operation needing storage
    → root pressure decision, with protected generations
    → DataBudget.reserve(additional peak)
    → DataGrant
    → consume storage charge(s)
    → storage holder(s)
    → last holder releases each DataCharge
```

The peak is **additional** storage while old data may still exist. Replacing a source snapshot, growing a numeric vector or building a new palette must fund the overlap, not assume that the old allocation can be freed first.

`DataBudget` in `src/resources/data-budget.ts` stores numbers only. `DataGrant.close` returns unused reservation; consumed storage remains charged. `DataCharge.retain` gives another holder a share of the same charge, and only the final release returns its retained credit. Closing the budget prevents new admission but does not pretend that existing holders vanished.

Not all resource counters are this budget. Controller bookkeeping and physical request/frame/workspace reservations have their own bounded authorities. Native service credits and transcript-row retention are different again. A low source-entry count is not proof that all of those liabilities are gone.

## Card construction and compact read owners

Card construction participates in this existing geometry/logical-data authority. An expanded read includes its returned text and row-descriptor contribution in the construction peak before joining text parts or allocating a full prepared view. Its small path/argument envelope is not a substitute for that returned-data charge. Refusal publishes no body and invokes no stock read renderer as an escape; only bounded bookkeeping can remain. No separate read-specific quota is introduced.

A compact read owns its summary, not a prepared result body. Collapse releases full display/measurement/paint receipts and syntax demand while the Pi component keeps its original saved result. Host-owned Image payloads/conversion caches remain outside these text-storage claims. See [read ownership](../read-card-spec.md#preparation-retention-and-refusal) and [prepared-card construction](prepared-cards.md).

## Latest text, acknowledged basis and displayed text

A source entry can hold three snapshots:

- **Basis:** initially the admitted source seed, then the text associated with adopted semantic acknowledgement.
- **Latest:** newer observed text not yet replaced by an adopted basis.
- **Displayed:** the text belonging to the current ready presentation.

`AccountedSnapshot` in `src/highlighting/storage/semantic-capture.ts` separates snapshot metadata from the text charge. Equal text can share the underlying charge while preserving distinct version records.

`replaceSnapshot` admits a newer latest version without discarding the acknowledged basis. `installChunk` validates the captured request text against the entry and installs the corresponding semantic result. This matters when an intermediate request completes after the latest text has advanced again: its result belongs to its captured version, not automatically to latest.

To decide SOURCE work, one lookup reads the latest snapshot version (the basis version if no latest exists) together with the version, completion flag and vocabulary of any installed ranges. Inspecting pending or satisfied work does not promote the entry in the eviction order: a queue sweep is not renewed use of the underlying text. An absent entry is distinct from admitted text with no parser result. These checks do not borrow text, walk ranges or construct an accounting report. The execution owner still checks compatibility and demand; there is no retained readiness flag. After a route reconciliation that can replace or lose the generation, execution inspects the current entry again. Observing an unchanged demand still promotes its admitted snapshot, as do borrowing the actual text and adopting a result; the passive read is specific to inspecting SOURCE and fallback decisions. A wait before the card's preparation runs does not count as use of its previous source keys: they may not describe the new input. Once a particular source generation is eligible to parse, its first wait for a full dispatch slot counts as one use of that generation. If dispatch already borrowed the text to size the request and then lacked byte credit, that real borrow counts instead. Rechecking an outstanding byte denial does not count as a borrow, nor does later slot exhaustion renew a generation already counted. The waiting generation is not pinned or granted a retry; a later real borrow of a peer can still change the pressure victim.

Three checks in STYLE preparation use a narrow read: choosing the vocabulary for a queue visit, qualifying each member’s ranges, and checking whether the published display is current. The pool returns only the entry key, installed range version and vocabulary, and semantic stamp. Other paths, including publication from cached styles, can still read full status. An admitted entry with no ranges still has its key and stamp, but no range version or vocabulary; a removed entry has no result. Each read updates eviction priority just like a full status read, without collecting memory statistics. The ready display keeps its own vocabulary and stamp, which can differ from the current parser basis.

Ready publication owns its own snapshot reference. Parser progress can therefore replace the basis without silently changing the text against which existing paint was prepared. Keeping that display is not a claim that current demand has been parsed.

The same principle applies to Pi fallback.
`PiFallbackCoordinator` in `src/highlighting/pi-fallback.ts` owns the keyed Pi source records and the funded classification-to-adoption transaction, but uses the root's existing `SemanticRetentionPool`, accounting and generation/notice callbacks.
The coordinator receives the same data budget as the retention pool.
It uses that budget to bound ANSI inspection and validate conversion grants.
`PiPreparation` in `src/highlighting/storage/pi-projection.ts` pins the root-branded snapshot and its 128-byte ticket charge without retaining the pool or source owner or giving its holder access to the budget.
The pool accepts the ticket only for the exact current snapshot, its own root identity and a live ticket charge from its budget.

The flat payload belongs to a source snapshot and projection revision.
The per-entry `PiProjectionHolder` in the retention pool owns the adopted flat payload and funded bridge-header charge.
Its synchronous visits retain that charge through callback unwind even if removal or replacement disposes the entry.
At snapshot transitions the root supplies the surviving basis/latest versions; the holder releases a projection only when its version matches neither.
There is no second pool, budget, source owner or classifier-ANSI cache.

## Committed blocks and the provisional tail

`SemanticRanges` in `src/highlighting/storage/semantic-ranges.ts` stores committed range blocks plus one current provisional tail. A validated append adds newly committed blocks and replaces the tail. It does not copy the accumulated committed prefix into a new flat vector on every update.

Each block owns its numeric ranges and a lease on the context descriptors it uses. The current-context index counts dictionary use incrementally. New committed/tail uses are added before old-tail uses are removed, so a context moving from provisional to committed data keeps its index presence.

A captured `RangeView` records the semantic revision, source version, committed extent and tail appropriate to that view. It shares the relevant prefix store and retains the needed old tail. The active source can advance while a ready display or STYLE job still holds that older view.

Consequently, the physical union can include current blocks, an older displayed tail and another tail held by a suspended reader. Source-progress statistics alone do not describe that union. Entry attribution accounts for owned views; actual charge release still follows every holder.

Disposal invalidates the current range authority immediately. It removes the current-context index and releases active ownership, but blocks or tails still needed by captured views/readers remain charged until those holders finish.

## Context descriptors and expressions have different keys

Creating semantic storage returns the retention pool, its context arena, and the one data budget that backs both.
The controller passes the arena directly to `StylePublication` for expression lookup, installation, and invalidation checks.
The preparation helper estimates how much memory encoding will need without materializing request rows.
`StylePublication` reserves that memory and encodes the context descriptors for the STYLE request.
The retention pool keeps the arena for SOURCE ranges and display validation and remains responsible for shutdown.
It closes the budget and releases its entries before closing the arena; detached lease charges still follow their actual holders.

`ContextArena` in `src/highlighting/storage/context-arena.ts` interns validated ordered scope sequences under an explicit vocabulary fingerprint. A reply-local dictionary index is first translated into an arena handle. The handle is an opaque incarnation with its own lifetime; it is not a scope ID that another provider may interpret.

A **descriptor lease** owns references to those handles. Range blocks, captured views and explicit pins keep descriptor storage alive through such ownership. Cold request encoding verifies every handle against the job’s vocabulary before generating front-coded rows. Drawing and reflow do not read scope words.

An expression is stored under a live context and immutable rule fingerprint. It can contain symbolic binding references; it is not necessarily a ready terminal color. Pi colors, terminal mode and source width are absent from that expression key. A conflicting expression for the same context/rules is rejected rather than replacing an allegedly immutable interpretation.

Expressions can be cleared under pressure while descriptors remain leased. Actual clearing advances the arena’s style-invalidation revision so controller coverage witnesses cannot rely on lost data. When the final descriptor user leaves, that context’s remaining expressions and charges leave with it.

`ready-presentation.ts` in `src/highlighting/storage/` owns a different representation: complete concrete roles and context styles copied into funded presentation storage. A synchronous borrowed expression does not itself lease the arena. A caller retaining materialized output must own and fund that output separately.

`ReadyDisplayPublication` in `src/highlighting/storage/ready-display-publication.ts` owns the synchronous plan/stage/abort/commit lifecycle for a ready display. The retention root first validates candidates, protects the complete generation set, releases any pressure victims and obtains one aggregate old/new peak grant; only then is a publication transaction created. It stages every slot, reusing an identical view or literal table where the current identities permit, and commits only after all slots are ready. Abort releases staged views, snapshots and color charges but never adopted entries. Commit runs no consumer callback; the pool remains the sole entry/index, funding, pressure, receipt, reaccounting and recency authority. The transaction has no separate quota or persistent store.

## Capturing a STYLE job and pinning a ready group

`captureDisplays` creates an asynchronous job’s stable semantic input. A numeric generation selects current semantic data; a display-qualified selection chooses the exact retained presentation view needed for historical recoloring. Captures include snapshot, range view, context handles and primitive identity.

The captured payload keeps its existing charges. The job funds additional capture/group/reference metadata rather than charging an imaginary second whole root. Validation is repeated after pressure/funding because nested acquisition can change what remains owned.

For a multi-segment card, captured membership is one group. Each member must have validated ranges for its exact captured snapshot, and all members must use the same vocabulary. A capture can include either final coverage or a validated provisional tail without changing parser state. File excerpts are finite requests and keep no parser continuation; growing Bash uses its single streaming slot. The capture’s private group identity prevents unrelated otherwise-similar captures from being assembled into one replacement. The ready-display candidate carries a structural read view without release methods. The retention root checks the original capture’s runtime brand, pool owner and live group membership before staging a replacement; an object with the right TypeScript shape alone is not enough. The holder of the owning handle is responsible for releasing capture storage.

Ready controller groups pin their exact generic rule definition, local palette identity and binding revision. Follow Pi retains its sampled input; an owned-palette group retains the validated palette input it uses. Dropping a cache’s ordinary reference therefore cannot free data still owned by a ready group. This is storage pinning, not a guarantee that the group remains current.

## Pressure receipts connect data loss to work ownership

The retention root’s existing entry order is least-recently-touched first. Under pressure it skips explicitly protected generations and temporary funding pins, releases eligible entries and then checks whether enough actual credit became available.

Release returns a **receipt** naming the key, retention generation, reason, attributed storage and actual retained-credit reduction. Those last two amounts can differ: a capture may keep the snapshot and range view alive after their entry is removed.

The controller processes every receipt, including receipts produced by an admission that ultimately fails. For native entries it retires the matching lease/work association, drops affected group publication and records the resulting blocked/absent-data state. For Pi entries it invalidates the matching projection generation. It must not act on a replacement entry merely because its logical key is the same.

This coupling prevents storage pressure from becoming invisible execution-state loss. Eviction is not no-start proof and does not grant unlimited reclassification. Explicit retry, current observation and unresolved native authority still apply.

On acceptance, a card retains its own compact display coverage under the same budget: numeric byte spans and context-to-expression entries for native syntax, or spans and literal styles for a Pi projection. It does not pin the parser entry or its context arena. Charges for accepted coverage and compiled paint belong to the card, not to the parser entry's eviction receipt. They stay paid until replacement, explicit withdrawal or removal, including a concurrent synchronous borrow until it returns. This makes some display bytes unreclaimable while their owners are live; the total limit and the actual-credit check still apply to new work.

Geometry funding protects the requesting group’s current and retained source generations while choosing other victims. Where pressure arises during presentation work, retirement effects can be deferred to the controller’s scheduled continuation; freeing storage is not an excuse to perform transport cancellation inside rendering.

## Synchronous visits are transactions, not retained accessors

A visitor lends data for one synchronous callback. Its final boolean reports whether the whole operation remained valid. A callback may trigger replacement or removal; values delivered before that event are provisional. The full `SourceExecution` and its `pi` capability share the execution lifetime; escaped Pi tickets and readers remain pool-branded/weak borrows and do not retain the source owner.

Readers use weak owners plus primitive identity checks, and temporary holders retain charges while callback frames are suspended. Group range readers also resolve their controller, work node and preparation weakly: keeping a reader does not pin any of them or its publication, and a stale or collected target makes the reader return `false`. Consumers that need a live read must retain the current owner and preparation through the call, stage output, and publish only after the visit succeeds. Removal invalidates authority immediately, but the suspended frame’s arrays are not refunded until it exits. Escaped card accessors are cleared on unwind rather than keeping a source root or old palette reachable.

The consumer must stage output and publish only after the outer visit succeeds. A few successful inner callbacks are insufficient. On failure it releases the candidate layout/paint, leaving the existing accepted presentation intact.

A weak `CardSources` ticket keeps the accepted descriptor and compiled-table charges, a detached palette release receipt, and a set of measurement receipts. These contain no strong card or display payload references. Replacing measurements does not touch the other holds. Discard drains all four obligations after pausing; removal unregisters first and then drains them. On component collection the ticket can unregister and return the same credit even if the `CardSources` object and its display have already been collected.

Neither withdrawal nor charge release settles a dispatched request. A suspended display construction, paint operation or scoped visitor can also still hold its own pin. Physical settlement and synchronous unwind release their own credit independently and cannot restore the removed card’s publication authority.

## Context and style lifetime

A context's identity is its vocabulary plus the **complete ordered scope sequence**, including repetition. Arena handles are opaque, non-reused incarnations, not reply-local dictionary indices or provider-global integers. Leases pin validated descriptors independently of UI/provider lifetime. Such a pin grants neither permission to parse nor permission to serialize the handle under another vocabulary; cold STYLE jobs capture and validate their exact vocabulary before encoding.

Current-source demand is indexed incrementally from newly committed block dictionaries and the replaced provisional tail. Moving a context from tail into committed data adds its new use before removing the old one; enumeration does not rescan committed ranges or accumulated prefix dictionaries. Historical recoloring instead enumerates the retained display's own context set. A visitor's result is provisional until the final validity check, so callbacks that retire or change ownership cannot publish a partial stale view.

Styles are shared by live context and immutable rules identity, not Pi colors, source text or geometry. Conflicting values for that same identity are rejected rather than overwritten. Actual expression loss advances a style-invalidation revision, requiring positive coverage witnesses to be checked again; a metadata visit alone is not eviction. Borrowed style values are not descriptor leases: retaining a concrete presentation beyond the synchronous visit requires separately funded storage. Ready publication and current parser demand therefore remain separate even when they share contexts.

The [allocation contract](#allocation-and-pressure-ownership) defines pressure, generation-qualified release receipts and the difference between attribution and actual freed bytes. Transcript latest-row retention is a different policy and must not be mistaken for syntax-data eviction.

## Allocation and pressure ownership

`DataBudget` and `GeometryFunding` in `src/resources/data-budget.ts` record/admit numeric policy credit only: they hold no source/UI owners and choose no eviction victims. The retention root funds additional peaks by visiting least-recently-touched entries in its existing order, skipping explicitly protected/pinned generations. A successful pressure check is not reusable allocation credit: an actual grant must be reserved and consumed into storage charges. Unused grant credit is returned; shared charges live until their last owner releases them.

Every eviction returns a key/generation-qualified receipt. The controller processes receipts even when the attempted new admission ultimately fails: dropping other entries does not guarantee that captures or physical outstanding work leave enough free credit. Receipts retire matching leases, invalidate ready/display ownership and preserve refusal state; they do not authorize an endless eviction/reclassification cycle. Entry-attributed bytes and bytes actually freed are different when borrowers/captures still own storage.

Acknowledged, latest and displayed snapshots share physical text charges where possible. Committed range blocks and retained display views account their physical union, including old tails and suspended readers. Physical request captures, replacement/suffix buffers, frame families and decoded workspace remain separately funded through actual settlement; cancellation and removal cannot free them by assumption. These are logical policy charges, not V8 heap or RSS measurements. See [context and style lifetime](#context-and-style-lifetime) for the separate descriptor/index ownership.
