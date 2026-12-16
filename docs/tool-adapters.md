# Tool producers and presentation adapters

A **producer** is a built-in Pi tool or an extension that supplies tool arguments and results. A **tool adapter** interprets that producer's saved data for presentation. It does not execute, register or replace the tool.

The adapter boundary separates knowledge of a producer's data format from the shared machinery that shows a card. `ToolPresentationPolicy` selects a view from the supported card and current host state. `ToolProducerPresenter` reads the saved call when the view needs its data. `ToolRoutingPresenter` receives native visibility/renderer checks from the Pi host and does not acquire callbacks itself. The Pi host still owns components and native callbacks; the [prepared-card pipeline](syntax/prepared-cards.md) still owns grants, syntax work, measurements and paint.

## Code and test ownership

Producer-specific modules live under `src/tool-adapters/pi/` and `src/tool-adapters/aft/`; their contracts, shared reader construction and static registry are under `src/tool-adapters/`. The registry has four dedicated cards: `read`, `write`, `edit` and `bash`. Each entry lists its compatible saved formats in precedence order and its stock Pi reader. Adding an adapter is a source-level composition change, not a runtime registration surface. Shared presentation remains reusable; producer-specific decoding stays in the adapter rather than becoming a branch in a shared presenter. Reader contracts use the import-free logical file model in `src/cards/file-model.ts` directly; they do not import those declarations through a heading or spacing helper. Shared numbered/unified saved-file validation, logical decoding and preview selection live in `src/cards/file-input.ts`, with original-row shebang interpretation in `src/cards/shebang-language.ts`; these modules do not know producer objects, host components or provider state. Common side/continuity/segment-order rules live in `src/cards/file-sources.ts`, independently of producer formats, display byte offsets and physical source execution. Width-independent Bash service declarations come directly from `src/rendering/card-values.ts`; `src/cards/bash-card.ts` normalizes those values without forwarding their types. Card builders consume resolved logical values and narrow synchronous measurement and reader capabilities, not producer implementations or host components.
The full adapter reader satisfies the preparation reader declared in `src/cards/display-input.ts`.
Presentation passes the same reader object, but preparation sees only the phase flags, estimates and operations it needs to prepare logical source and service content.
Saved arguments, results and identity selection remain on the adapter side.

| Responsibility | Owner |
|---|---|
| Exact names with a dedicated card; order of compatible readers | Static registry |
| Saved argument/result formats and interpretation | Producer adapter |
| Path and language inputs, compact argument selection | Producer adapter |
| Source/service/diagnostic freshness evidence | Producer adapter |
| Estimates over borrowed input and funded source decoding | Producer adapter |
| Pending excerpts and complete saved error sources | Producer adapter |
| Component attachment, native visibility, callbacks and restoration | [Pi host integration](host-integration.md) |
| Typed per-call presentation intent and shared route predicates | `src/presentation/routing/tool-policy.ts` |
| Native self-shell visibility and exact renderer-owner queries | `src/presentation/routing/tool-routing-presenter.ts` through host-supplied ports |
| Expansion, preview-window state, image children and hit testing | Shared host/presentation machinery |
| Construction grants, source scheduling, retained measurements and paint | [Prepared cards](syntax/prepared-cards.md) |
| Bounded serialization, masking, wrapping, frames and palette application | Shared presentation primitives |

This is an internal static composition boundary, not an extension-discovery service or public runtime plugin API. It adds no producer-specific cache, preparation queue, filesystem reads or persistent records.

Producer tests follow the same ownership while retaining their execution category:

- `tests/product/tool-adapters/<producer>/<feature>/` — format and producer-specific SDK behavior;
- `tests/cli/native/tool-adapters/<producer>/<feature>/` — real CLI scenarios requiring the prepared native helper;
- `tests/cli/tool-presentation/tool-adapters/<producer>/<feature>/` — producer CLI scenarios without that prerequisite;
- `tests/fixtures/tool-adapters/<producer>/` — saved examples and producer-specific drivers.

Shared geometry, syntax authority, retention and lifecycle tests remain in their common scopes. A shared rendering test may use a representative producer result without owning that producer's decoding rules. Preserve feature segments such as `syntax` and `bash`, and keep execution prerequisites at their existing category positions; the [test catalogue](testing/selection.md#test-selection-and-cadence) discovers files structurally rather than registering each producer file individually.

## Select the card by name and decode the saved call by format

A category check reads the current tool name and checks that its arguments are an object, not an array. It does not read result metadata, inspect argument fields or choose a decoder. A tool without a registry entry has no dedicated card or reader. Its ordinary collapsed summary uses the supplied arguments; expansion, native overrides and foreign renderer visibility still follow Pi's presentation rules. A malformed argument update after attachment goes to the native renderer until usable arguments arrive. The list of names left native by default is a separate policy: for example, `powershell` has no dedicated card.

Both stock Pi and AFT calls named `edit` use the edit card. Their saved changes can be a numbered diff or a unified patch. When the card needs content, the reader checks the saved data to interpret that format. A compatible format is not proof of which extension produced the call.
For [Hashline request labels](edit-card-spec.md#hashline-request-label), the host can supply evidence of an appended decoded string, but the adapter owns the request grammar.
The producer presenter retains progress per tool call and gives the shared summary a bounded label. Neither the summary nor the host interprets patch directives.

The AFT adapter interprets [Hashline file outcomes](edit-card-spec.md#hashline-file-outcomes) once for the observed result and directory.
It supplies ordered operations, an optional stopping point and file-local data without formatting a card or decoding diff bodies.
Routing and live recency share that result. A one-line outcome starts no file-body preparation.
An established edit can keep its section when the shared diff decoder rejects the selected format, without repairing the body or changing producer ownership.

### Evidence for a Hashline result

Recognize the saved file envelope separately from validating it. A final Pi error or established default rollback uses the ordinary error presentation.
GitHub comment replies are outside the file envelope. The [AFT 0.73.3 adapter can lose the comment diff](https://github.com/cortexkit/aft/issues/1956), so its zero counts do not establish that the comment was unchanged.
For Hashline, `complete` and `partial` describe the call; the operation classifications describe effects and attempted failures.
If those claims conflict, neither a per-file nor an aggregate diff establishes what survived. The neutral request summary is preferable to a card that implies success.
For example, a claimed rollback conflicts with independently established surviving work.

For the AFT 0.74.0 contract, require `mutation_state: applied` together with `applied`, `applied_tag_unavailable` or `applied_with_validation_failure` as the classification. An applied mutation state alone is not proof of success.
An applied `primary` classification with `remove_file: true` confirms deletion; `false` identifies an ordinary update.
Completed moves require an applied `mv_destination` followed by its applied `mv_source` with confirmed removal in the classification stream.
Associate that pair with the returned file row by both normalized paths, not by matching indices across the two arrays.
The source of a move is not a second deletion. A missing continuation tag cannot reverse an applied operation or change the UI; it tells the agent whether it can refer to the new version in a later edit.
In AFT 0.74.0, completed moves compare the final destination with the original source: a pure move has zero changed lines and an edited move counts only its changes.
AFT 0.73.3 compared the final destination with its previous contents, counting the whole file as added when the destination was a new path.
Neither form yields an additional edited section.
Two file rows with the same normalized name can both remain if the classifications prove two instances of the same effect.
One matching classification for two rows, or competing effects such as editing and deleting that name, establishes neither association. The result does not merge repeated labels.
AFT 0.74.0 refuses a move to a distinct occupied destination before writing anything unless an earlier tagged `REM` removes that destination.
A case-only alias of the source is not a distinct occupied destination.
The refusal takes the ordinary tool-error path, not the partial-result path.

An applied destination paired with `failed_source_unlink` and `partial_mv` establishes an incomplete move, even if only the destination has a file entry.
A failed destination write paired with `not_attempted` and `unmutated` on the source describes a different stopping point.
`failed_write` and `failed_durability` with `unknown_possibly_mutated` warn about a possible change without guessing a rollback or disk error.
For `failed_backup` and `failed_baseline_drift` with `unmutated`, the attempted operation stopped before it could change its target. That does not mean earlier operations were undone, or that the target's contents differed from the expected state.
If a partial result confirms work but does not identify the stopping operation, keep the confirmed sections and the pathless stop notice. Do not display operations that were not attempted.
To name a stop, require one unambiguous attempted-failure classification with a compatible mutation state and usable path evidence. It need not have its own file row.
As with successful moves, use the paired roles to establish both endpoints. `not_attempted` does not by itself qualify as a stop.

The file list determines section order and supplies file-local diff and counts. A missing or malformed list or an unusable required path does not authorize reconstruction from its remaining fields.
Every file row and its required paths must be usable; a completed move also needs a usable `sourcePath`. Rejecting the list prevents a damaged response from looking like a shorter complete one.
A path that is blank after display normalization is unusable in both file rows and classifications.
Do not trim spaces from otherwise usable names when matching them.
Distinguish that from a complete result with an intact list and an unconfirmed operation: keep only independently established effects, with a single notice that some outcomes are unknown.
An ambiguous association cannot establish an operation just because the diff looks valid. Keep an independently established stop without attaching unconfirmed file data.

For a confirmed ordinary update without contrary evidence, an absent diff and both per-file counts present at zero establish no net change in the text compared by AFT.
This applies in a complete result or before a confirmed stop; it does not establish identical bytes or prove that AFT never wrote the file.
AFT computes counts independently of retaining its previews, so the same rule applies in an omitted group: an unchanged update and a `1/1` edit retain different outcomes.
The response budget removes patches together. The renderer does not treat a single unflagged missing body as budget omission or reconstruct it from a sibling's diff.
The Pi adapter can substitute zeros when the producer omitted counts. This rule relies on the supported AFT producer supplying both for a confirmed ordinary update; saved `0/0` alone is not general proof.
An empty deletion or a move onto identical text can report the same zeros with different effects.
A completed single ordinary update with explicit omission still uses the [single omission panel](edit-card-spec.md#successful-edit-with-an-omitted-diff), not `[no changes]` inferred from zeros.

Offline tests exercise the normalized payloads; the independent [AFT contract runner](testing/file-cards.md#hashline-results-and-producer-contracts) compares complete normalized replies and disk effects against the same catalogue.

A session can retain results from an earlier tool registration, so the active registry is not proof of who produced an old result. Recognize saved formats from the individual call; do not infer historical ownership from the currently installed extension. Recognition is deliberately separate from full validation: choosing a candidate must not split or decode the complete body. Synthetic registry names in tests exercise shared card routing, summaries, spacing and expansion, including the actual Pi tool component and retained foreign callbacks; they do not add production tool names or demonstrate loading a third-party extension.

AFT numbered reads can use the default or Hashline saved format.
For a nonempty numbered block, the adapter validates the returned metadata and every outer number before removing producer decoration.
Hashline requires a header matching the returned path and four-hex tag; the [empty-file contract](read-card-spec.md#confirmed-empty-files) also recognizes the exact tagless empty-range response.
Neither `structuredContent` nor the live file supplies card data.
Unsupported shapes remain literal or follow existing native policy.
See [read cards](read-card-spec.md#saved-text-numbering-and-colors) for saved-format rules and [read-card tests](testing/read-cards.md#native-callbacks-aft-and-stock-cli-traffic) for producer and UI checks.

## Observe cheaply, prepare under funding

`ToolCallStates` keeps one weak record for each attached component and current call ID.
Routing, summaries, details and preparation share its category, reader and observed file outcomes.
An ordinary success needs a usable path. A Hashline group supplies its section paths from the result and does not choose a primary path.
Pending and failed calls can show details without one.

Host update callbacks refresh the observation after the native method returns. `invalidate` also re-observes fields that producers may have changed in place. Width, theme and view changes do not invalidate an established result type. Native renderer visibility is checked separately at the actual width. A different call ID, true detachment or appearance shutdown retires the record. A synchronous renderer transfer preserves the same record; an update during that transfer reconciles it at attachment before display can reuse old facts. The record also owns the manual file view choice; the automatic window keeps weak membership separately from computed data.

A deferred reader captures the observed argument/result references and phase values, not a mutable live component. Later source work must correspond to the identity under which it was admitted. Component updates and the existing stale-publication barriers remain authoritative.

Observation selects the relevant saved values without joining, cleaning or parsing a full body. The first edit/write preparation reports the validated result type before geometry or paint is built. For a preview, validate the saved diff without building its body. Keep only candidate rows needed for the ten visual rows and the facts needed for pane choice and gutters. When the producer does not specify the format, this validation detects it in the same pass. For a first full view, ordinary body construction also determines the type. The presentation owner accepts it only for the current call observation. A refusal before validation leaves the type unknown. Result-type dependencies use the selected full saved metadata rather than the visible prefix. Unsupported metadata and temporary resource refusal remain distinct. Source, service and diagnostic identities stay separate:

- full read identity includes saved text values and metadata that controls decoding, not merely object identity or part count;
- same-object argument/result updates must invalidate changed source or diagnostics;
- result replacement retains its existing weak service identity;
- edit/write source keys identify the same saved input in both views, including the actual submitted content when it can supply the body and changes beyond the preview; the selected view is tracked separately for display and syntax work;
- unchanged render/resize visits reuse the already observed input rather than repeatedly decoding it.

Edit uses one eligibility rule in both views: only an `error` entry with a string message can appear.
The preview retains at most its first four candidates and the total count. Preparation uses the actual width to choose the visible prefix; redraw does not rescan the diagnostic array.
Write retains its existing presence-only preview notice.

The host supplies the same observation for the service key and the prepared diagnostics. This keeps in-place diagnostic edits current even when the producer reuses the result object. Both views use the same saved representation, format detection, original physical row boundaries and first-line hints. Controls inside source text are sanitized after decoding. Deleting controls cannot manufacture a supported patch envelope. Pending excerpts keep their separate bounded, whole-prefix cleaning.

Readers expose source identity separately from service notes. A producer's `note(view)` supplies service text independently of prepared source rows; when a service-only update leaves `sourceRevision` unchanged, `CardSources` can refresh the note while reusing the prepared file view. This is conditional, not a universal no-rebuild promise: current AFT file source keys still include `truncated` and `noOp`, so changing either can advance the source revision and trigger source preparation. If a replacement reader carries unchanged semantic-source and service revisions, `CardSources` adopts that reader at the same revision, releasing superseded argument/result references while retaining prepared rows.

The full reader estimates construction from borrowed strings before materializing the display.
A successful preview borrows original text and funds its bounded row descriptors independently of the saved input length.
It funds normalized text and glyphs as it prepares the requested width.
Covered width changes reuse those measurements; additional demand funds only newly needed text and glyphs.

Compact Read still prepares no result body.
For an AFT warning candidate that needs numbered-row verification, the adapter supplies the evidence and a temporary-space estimate.
Shared preparation requests the grant and adopts the outcome only for the current saved call.
This does not put body decoding in the summary formatter or create another preparation queue.
See [read output limitations](read-card-spec.md#read-output-limitations) for what qualifies as evidence in each format.

Pending details use the existing **total** limit of 8192 UTF-16 units and ten rows across the entire call, with bounded part/edit visits. Giving every part its own allowance would make a many-part result unbounded before funding. Completed file errors are different: expose all saved error parts through borrowed source iteration, then fund joining and cleaning. Do not apply the pending cap to a completed error or include a failed write/edit proposal. See [expanded file errors](read-card-spec.md#expanded-file-errors).

## Presentation compatibility is not native ownership

A compatible third-party renderer can supply data for an owned card without surrendering its callbacks or renderer-local state. Conversely, matching a tool name or saved shape does not prove that a callback belongs to stock Pi.

The [lazy stock renderer mechanism](host-integration.md#lazy-stock-file-renderers) separately verifies exact native callback ownership. Only that proof permits deferring stock presentation work. Producer decoding must not broaden it, and foreign callbacks retain native visibility authority. Appearance Off, native/compact flags and restoration continue to use the actual registered name.

## Adding or changing a producer

Keep format recognition, field precedence, compact-argument selection, source/service identities and producer-specific decoding in that adapter. Pass the selected data to shared preparation and painting when it fits an existing family; do not add producer-name branches there. Add saved valid/malformed examples and producer-scoped tests, including pending/final errors and mutable updates when supported.

A genuinely new interaction or presentation family can require a shared contract change. That is different from another spelling of an existing tool or another encoding of its result. Preserve original arguments/results and replay data, and verify both format behavior and shared work/ownership invariants. Real CLI captures complement SDK controls; neither implies that an entire external extension was loaded when a controlled saved-result fixture was used.
