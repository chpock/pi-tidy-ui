# Rendering: representations, geometry and retained rows

The presentation pipeline converts already supplied Pi data into terminal rows without changing tool execution, model text or session records. Its central rule is to keep **source meaning, geometry, paint and surrounding composition separate**. A change in one need not invalidate the others.

[Host integration](host-integration.md#presentation-dispatch) captures host facts and supplies native-renderer capabilities. `src/presentation/` turns those facts and producer snapshots into typed intents and owns weak per-component sessions/latest layouts; its purpose-specific presenters reuse the common pipeline below. [Producer adapters](tool-adapters.md) interpret tool-specific fields and provide deferred, funded inputs to those presenters; the shared pipeline does not decode each extension's wire format. This chapter explains the common representation and reuse model. Exact visible behavior belongs to [summaries](tool-summary-spec.md), [Bash](bash-card-spec.md), [read](read-card-spec.md), [edit](edit-card-spec.md), [write](write-card-spec.md), [user/queued messages](user-queued-cards.md), [editor](editor.md) and [footer](footer-spec.md).

## The representation pipeline

```text
Pi arguments / result / saved metadata / native rendered rows
  |
  +-- bounded description ------------------------> summary spans
  |
  +-- complete latest command ----------------------> complete Bash display
  |
  +-- saved file arguments/result -> select preview/full -> selected file display
                                                   |
                     useful syntax preparation <---+--> measured glyphs
                     scopes -> styles -> ready paint     |
                                                   width-dependent scene
  |                                                       |
  +-- native user/editor rows ----------------------> geometric projection
  |
  +-- queued text + inline-code/reminder colors ----> prepared full/ending rows
                                                          |
                                               component-owned latest rows
                                                          |
                                           outside separators / spinner prefix
                                                          |
                                                native Pi composition/output
```

Not every arrow runs on every render. Write/edit preview/full selection happens before the chosen view is normalized or admitted for syntax preparation; compact read contributes no body, while explicit expansion supplies its saved result text; a usable Bash frame displays the complete latest command, while unavailable command/context or preparation uses the ordinary bounded summary. File/Bash input and syntax preparation happen through owned useful-work updates outside render; a normal warm visit consumes their prepared state. User/editor projection deliberately calls the native renderer on the appropriate cold/live path because native Markdown and editing behavior remain authoritative.

The stored representations have distinct purposes:

| Representation | What it means | What it does not prove |
| --- | --- | --- |
| Supplied text/metadata | Original tool or native message facts | Availability of source omitted by a producer |
| Logical display text | Sanitized Bash text or the selected full/bounded saved-file view, with source boundaries/positions preserved | Already expanded tabs or viewport rows; a bounded file view does not include its hidden suffix |
| Semantic source ranges | Validated byte ranges and context identities for a source version | Current theme or row breaks |
| Measured glyph data | Color-free grapheme widths and coordinate mapping | A width-specific layout or active colors |
| Scene/reflow | Rows/cells for width, padding, expansion and logical geometry | Current style readiness |
| Ready paint | One compatible palette and source-style publication | That an unrelated/new source was parsed |
| Painted rows | Complete terminal strings for the current scene/paint | Ownership of native/parser work that produced an earlier display |

Expanded pending/error details use `src/presentation/file-details.ts` rather than syntax-card preparation. The file-detail presenter chooses bounded service-row insets and borrows Pi's existing Text projection without owning native components. The tool-preparation presenter builds the draft from the current producer at the cold update boundary; the detail owner retains text and numeric measurement under the existing geometry funding hook. Rendering borrows only current flags and asks that owner for width-specific rows, without receiving retained text, measurement or a grant. If an argument update leaves the file call without a reader, the native view takes over. The update releases both the retained detail text and its measurement; release does not wait for another frame or for the component to be removed. The [detail lifetime contract](render-cache-spec.md#pending-and-failed-file-details) explains refusal, refresh and cleanup.

[Prepared syntax cards](syntax/prepared-cards.md) explains source grouping, measurement and flat-range painting; [syntax storage](syntax/storage.md) explains bounded logical-data ownership.

## Text domains and coordinate systems

There is no universal “sanitize and wrap” operation. Each input has a different preservation contract.

| Input | Preparation | Preserved or excluded |
| --- | --- | --- |
| Compact arguments | Select bounded raw grapheme prefixes, sanitize and serialize a bounded logical description | Structural punctuation and selected argument meanings; not complete source/output |
| Bash / queued plain blocks | Strip terminal sequences, normalize CR/CRLF to LF, remove unsafe terminal/bidi controls; retain logical newlines and indentation | Complete supplied text, joining marks and tabs until display layout |
| Saved file rows | Validate the saved envelope; select context and pairs, then sanitize source while keeping logical tabs and line positions | Supplied hunk boundaries and omitted-source gaps; no file reread; successful previews prepare only the text needed for the first ten wrapped body rows |
| Expanded read text | Prepare saved result text parts as one plain file-code view, starting at the supplied valid offset | Returned notices and text; no reconstruction of missing source, no body preparation while compact |
| Read image rows | Borrow current public host Image output at useful content width, preserving opaque protocol/empty reservation rows | Host image IDs, conversion and width-cache ownership; no syntax measurement or retained payload copy |
| Native user rows | Render native Markdown at the content width, remove known padding, and apply the Bash reminder foreground only to recognized AFT blocks | Native transformations, surrounding Markdown colors, link targets, attributes and interior blank rows |
| Native editor rows | Native wrapping first, sentinel-delimited projection and cursor-safe column slices | Editing state, semantic inverse/selection and cursor marker; not a replacement editor |
| Footer producer statuses | Keep opaque producer ANSI and fit/pack whole entries, isolating boundaries | Producer content, not parsed native-footer output |

Summary sanitization collapses whitespace **before** removing remaining controls. Removing a control between spaces can therefore leave adjacent spaces. This is a documented implementation limitation, not a claimed canonical whitespace normalization or a deliberate new formatting policy; see [summary limits](tool-summary-spec.md).

### Units must not be interchanged

| Unit | Use |
| --- | --- |
| JavaScript UTF-16 code units | String slicing and logical-description span indexes |
| Unicode scalars | Historical Bash prefix comparison; never split a surrogate pair |
| UTF-8 bytes | SOURCE/range coordinates and eligibility prefixes |
| Grapheme clusters | Indivisible displayed characters and preview limits |
| Terminal columns/cells | Wrapping, padding, cursor borrowing, hit bounds |

For example, before `e` in `a😀é`, the JS offset is 3 code units and the UTF-8 offset is 5 bytes, while the usual Pi cell-width result is 3 columns. The final `é` is two scalars but one grapheme. Expanded tab cells are neither source bytes nor new source characters.

Files use four-column tab stops from the original logical-line origin; soft wrapping does not restart that file origin. Plain Bash/queued wrapping uses eight-column display stops. An overwide grapheme in a narrow plain-text content area becomes a replacement cell rather than a split grapheme. Native user/editor projections instead delegate impossible projections to native rendering at the real width. These policies are intentionally different preservation boundaries, not interchangeable helpers.

## Shared fragment wrapping

Compact tool descriptions and read/write/edit headings use the single fragment algorithm in `src/rendering/text/text-wrap.ts`. A fragment is bounded by spaces or CJK characters; the summary adapter additionally marks commas inside named parameters as soft boundaries. Paths are not parsed into a separate wrapping grammar.

- A fragment that fits a whole content row moves intact when the current remainder is too small. A fragment longer than a whole row instead starts in the current remainder and continues across rows. A following space cannot evict a word that already fits.
- At a necessary cut, take the farthest whole grapheme that fits. Prefer the nearest boundary after a standalone ASCII `/`, `\`, `.`, `-`, `_`, `:`, `,`, `;`, `?`, `!`, `&`, `=`, `+`, `@`, `#` or `%`, at most **20 graphemes** before that hard boundary and using at least **half the current row's free columns**. Otherwise retain the hard boundary. Do not rebalance the suffix. A separator combined with a mark is not standalone.
- Only standalone U+0020 graphemes are disposable layout spaces; a space joined to a combining mark or Unicode Prepend character remains part of a complete visible grapheme. Leading/trailing standalone spaces do not create whitespace-only rows. Cuts do not insert source characters, split graphemes, truncate a heading or alter saved paths. JSON escape eligibility and parameter boundaries are supplied only by the summary adapter; a literal heading path is not JSON.

`wrapUnits` consumes measured widths and boundary flags and emits source-unit intervals. Fragment traversal is linear with a bounded 20-unit lookback per cut. `wrapText` is the string adapter: it segments and measures the input once per call and restores strings from those intervals. Summaries use it when building a layout. The [Diagnostic logs detail block](settings-menu-spec.md#entry-and-navigation) uses it for rows that exceed the available width. Both apply color after wrapping. The metadata-only height reference in `tests/fixtures/presentation/file-card-reference.ts` also uses it for validation, outside runtime rendering.

Prepared headings instead annotate their existing numeric measurements once, using spare flag bits without enlarging glyph records. Only headings pay for that classification. The file-heading layout and inline predecessor-height paths select the same fragment policy; resize does no segmentation, width calculation or UTF-8 measurement. A policy marker rejects fragment reflow of an unannotated measurement. The existing painter consumes the resulting numeric spans; no second string-row painter or persistent cache is added. Impossible-width headings keep file replacement-cell semantics, whereas summaries retain their existing indivisible over-wide character behavior.

Source/diff rows, Bash bodies, native renderers, editor and user messages retain their own preservation and wrapping contracts. Warm retained layouts invoke neither adapter nor the shared algorithm.

## Shared frame geometry

`cardGeometry` in `src/rendering/frame/card-frame.ts` floors/clamps the component width, then allocates a possible stripe, up to two inner padding cells, exterior Output-padding margins and the remaining content width. It reserves useful content before all decorations can fit. `panelX`/`panelWidth` delimit the painted hit region; `contentX`/`contentWidth` delimit the caller's text area. Exact narrow-width allocations and paint roles are in [frame geometry](card-frame-spec.md).

Transcript Output padding is independent of native user Markdown padding, Editor padding and full-width footer placement. The adapter passes effective Output padding; presenters do not read global settings. The frame has no tool names, lifecycle, parser or theme-policy knowledge.

### Two framing APIs, two input contracts

| API | Input | Work |
| --- | --- | --- |
| `frameRows` | Styled strings whose cell width still needs checking, plus panel/stripe paint callbacks | Add top/bottom rows, measure visible widths, reject overflow, frame each row and restore enclosing panel paint after standalone SGR 0/49 resets |
| `frameMeasuredRow` | A fully painted child row and an already known valid cell count | Frame/pad that one row without scanning its ANSI or reopening parent paint across its explicit child resets |

User/queued projections use the first contract. Prepared Bash/read/edit/write output in `src/rendering/card-layout.ts` uses the second, explicitly producing top/bottom and body rows with prepared roles. Its child painter already paints complete cells, including diff/neutral surfaces. Reinterpreting that ANSI in the frame would duplicate work and could overwrite intentional child backgrounds.

Neither API truncates oversized body text to make a caller error disappear. Measured framing validates a safe integer cell count within its allocation; generic framing checks actual visible width. The common outer shell resets inherited background before the stripe and leaves exterior spaces unpainted. Panel hit tests are component-local and require the adapter to subtract any outside transcript separator.

`CardTheme` is the shared lightweight theme interface. The exported `toolCardPaint` helper is not the production prepared Bash/file painter; that path compiles roles before `frameMeasuredRow`. The metadata-only `measureFileCard` reference belongs to `tests/fixtures/presentation/file-card-reference.ts`, not the runtime API or current neighbor-spacing path. `src/cards/file-card.ts` provides sanitized heading text only. Validation references must not be mistaken for runtime call flow.

## Latest-layout identities

There are two related retention paths, not one monolithic cache key.

### Compact and native-projection rows

A component's weak-keyed state owns its latest layout entry. All compact summaries use the `summary` layout key, including summaries of tools with a dedicated card. File-detail layouts use `read`, `edit` or `write`. The key also includes width, Output padding, theme/callback identity, argument/result identity, expansion/partial state, directory and file-view mode. A tool name without a dedicated card does not acquire a layout-accounting category. Existing host update/invalidation methods also release layouts, covering mutation inside an otherwise identical argument/result object.

User rows additionally depend on native text, padding, Markdown-child identity/theme/transformers and paint callbacks. Queued preparation depends on text, width, Output padding, paint and the last-card hint; screen height only selects already-prepared rows.
Both message types recognize AFT notifications in the full source text and track the reminder foreground only when used.
User cards also verify the boundaries against Pi's rendered Markdown.
The editor does not participate in these retained-row caches.

### Prepared Bash/read/edit/write scenes

The live adapter reads `syntax.visit(...)`, which validates the current prepared display and paint. It compares the previous retained scene against width, padding, expansion and `geometryStamp`:

1. If geometry is still retained and all geometry inputs match, reuse the scene.
2. If its output is still valid and `paintStamp` also matches, return the existing rows: a warm hit.
3. If only paint changed, paint the same scene with the new complete ready publication.
4. If geometry changed, construct a new scene from measured data and paint it.
5. Publish a candidate only after the outer prepared-card visit succeeds and the adapter remains active.

The prepared-layout presenter samples the host expansion flag before borrowing the card. Bash uses that flag; file geometry uses the borrowed display's preview mode. Returning matching rows requires neither a full producer snapshot nor adapter selection inside this presenter. On a miss it resolves the current tool kind before requesting geometry funding, so refusal, cache accounting and publication use the same decision. The validated warm-hit check precedes geometry funding. Stopping terminal work denies new geometry or paint allocation, but does not invalidate an otherwise current paid scene and row output: the still-installed adapter can borrow those rows for the final transcript without new preparation. Width, padding, expansion, geometry/paint stamps, retained storage and the complete outer borrow must still match. A deferred Bash update that may affect the display (arguments, result, expansion, or execution state) makes the previous full rows ineligible even when their stamps still match the retained display. An active return frame uses the compact summary until the deferred observation accepts current data and requests the replacement frame. A miss obtains operation-scoped funding before layout or painting and retains the ordinary refusal behavior; a provisional cached candidate is never returned after a rejected or exceptional visit.

Read image blocks are composed outside the retained prepared text rows. Their opaque protocol and literal empty reservation rows bypass text framing/measurement, with only safe anchor positioning. Pi's current Image instances own their data/cache; the block can change after public image settings without invalidating or rebuilding saved text. See [read images](read-card-spec.md#images-a-host-owned-opaque-block).

A scene is the width-dependent layout, not a retained parser. Source/style/geometry funding can be refused or genuinely evicted under the separate logical-data authority even though rendered-layout accounting has no LRU policy. If a valid selected file view cannot be funded, it remains an owned bounded limitation presentation rather than falling through to hidden stock preparation; genuine unsupported full metadata and other documented native exceptions still use the native renderer. Missing syntax within an accepted view uses the ready palette's neutral role and does not fabricate permission for duplicate classification.

### Transactional replacement and cleanup

A retained prepared entry has detached cleanup receipts for its scene and output. When new paint reuses the old scene, the new entry takes over its geometry receipt and the old cleanup packet relinquishes that receipt **before** old-entry removal. Otherwise dropping the old entry would release geometry still used by the replacement.

Unadopted newly painted output and newly created geometry are disposed in `finally`. Reused old geometry is not disposed merely because a candidate failed. This makes publication atomic at the representation level: stale visits and exceptions cannot leave half-new palette/rows installed.

The complete source/palette atomicity rules remain in [prepared cards](syntax/prepared-cards.md); this section describes how the host adopts their layout/paint result.

## Neighbor spacing without another body build

Outside transcript separators are not retained inside a body. Parent/index edges are recorded during attachment; a visit first checks its recorded index and lazily repairs it after structural changes. It then walks backward to the previous visible sibling.

- Owned Bash can be compact or framed. A current compact entry or unavailable prepared display uses bounded-summary height; a usable prepared display needs only the multiline frame classification. A successful frame adoption releases the interim summary. Spacing never builds hidden Bash output merely to classify it.
- A compact sibling uses its latest bounded summary layout.
- User projection supplies cached body metadata rather than recursively invoking predecessor spacing.
- Unknown/native renderers may still have to render at the actual width to establish visibility.
- File spacing prefers the **already prepared file display**; when no prepared scene is available, it derives height from the same selected owned fallback used by rendering, not from a one-row compact approximation.

For files, the predecessor-measurement path in `src/presentation/tool-view-presenter.ts` first uses an exact retained scene when available. Otherwise it derives fallback height from the same owned selected layout as normal file rendering: bounded preview, full view, unavailable-preview row, funded pending/error detail, or a bounded limitation after funding refusal. Only genuine native cases (including unsupported explicitly full metadata) call native rows for visibility. A non-inline accepted file mode needs only the framed/multiline classification; no source rows need reflow. An inline heading needs an exact height, so the adapter temporarily reflows its existing heading measurement and disposes that temporary result immediately. Failed/currentness-rejected visits do not publish a measurement.

This is not an extra height cache, a source-classification retry or another body admission. It exists because separation needs “one row versus multiline” and sometimes heading height, not a freshly painted diff.

Read's stock constructor spacer is not an image spacer and is not borrowed into the owned body. A hidden foreign read is skipped like any other hidden predecessor, whether compact or explicitly expanded. Its unknown self-shell visibility can still require native rendering; exact stock read does not need that probe.

The next tool owns any required outside separator. An unchanged owned body can [reuse its final rows](render-cache-spec.md#work-per-frame) with or without a separator. Composing an animated prefix still creates a transient array. Exact separation and interaction rules are in [summaries](tool-summary-spec.md#6-separation-and-visibility) and [frame hit testing](card-frame-spec.md).

## Retention, accounting and pressure are different

`RenderCache` in `src/presentation/cache/render-cache.ts` is a weak accounting registry. Component state owns an entry and its value; the registry keeps only a weak entry reference, fixed presentation kind, numbers and a detached cleanup receipt. `drop` clears the entry value immediately and releases accounting/receipts once. Finalization cleans dead accounting. Reading statistics copies the maintained counters and does not touch weak references or cleanup receipts. An explicit journal capture can reconcile dead entries before reading the counters; receipt release is idempotent if finalization arrives later.

Two groups, `ordinary` and `cards`, attribute latest rendered layouts; neither imposes byte/count/recency eviction. They are not global strong row stores. The reason is Pi's repeated whole-document visitation: evicting still-live rows to fit a small global count makes the same long transcript rebuild on every visit. Component lifetime and replacement bound each individual retained body; a growing live transcript still grows retained presentation.

Logical source/context/style/geometry data use the separate bounded [syntax storage](syntax/storage.md) authority. Do not infer unlimited semantic admission from uncapped row accounting, or claim a whole-Pi heap bound from either mechanism. Native caches, signatures/raw source and transient allocations are not all represented by the row-byte estimate.

The [cache reference](render-cache-spec.md#memory-accounting-and-controls) owns the exact estimator, diagnostics, invalidation and clear controls. Native removal/collection releases owners; synchronous renderer transfer follows the [host exception](host-integration.md#tree-removal-versus-renderer-transfer).

## Animation is transient composition

The compact spinner selects its glyph from elapsed monotonic time; the stored logical summary has no animation phase. `PresentationSpinner` in `src/presentation/spinner.ts` owns participation/time/deadline state; `NativeSession` supplies the existing document-pass notifications. One sample per normal document pass makes parallel calls agree. Native `Working` usually supplies frames, so a second periodic timer would repeat history traversals without changing body data.

A single inactivity deadline requests one ordinary frame only after successful document visits stop arriving, then waits for the next successful visit before rearming. The observer sees document layout, not actual terminal presentation. Details, weak participation and the accepted lack of an after-present API are in the [spinner contract](render-cache-spec.md#execution-spinner).

## Worked change paths

### Width change

For an already prepared file, source scopes/styles remain valid. Stored glyph widths are reflowed into a new scene at the real width, then painted. The component replaces its one latest scene/output; it does not keep the old width as a history entry or issue another SOURCE/STYLE request just for geometry. Native/editor projections retain their own host rendering obligations.

### Palette change

The source identity and measured glyphs remain. The syntax layer resolves only missing style dependencies and prepares the complete selected palette. Until it can publish the replacement atomically, retained ready paint remains visible. A matching geometry scene can then be repainted without remeasurement, diff reparsing or source parsing. [Follow Pi](syntax/follow-pi.md), [owned palette preparation](syntax/palettes.md) and [color provenance](color-model.md) define the actual colors.

### New Bash suffix

The full latest normalized command becomes current display geometry. Only a validated scalar-prefix-compatible historical basis can color its matching prefix; the proof uses UTF-8 source bytes and belongs to the current revision. New text remains visible even while classification is waiting. That historical paint is display continuity, never evidence that a parser checkpoint or lease can be resumed. See [Bash streaming](bash-streaming-contract.md).

### Read collapse

Full read and compact summary are different representations, not a clipping flag over a retained full source. Collapse releases owned full display/geometry/paint and demand while keeping the original result in Pi. Warm compact frames neither scan that saved body nor render its images. Reopening prepares current saved text; host image lifetime remains independent.

### Grouped edit view changes

A [grouped edit](edit-card-spec.md#one-card-with-multiple-sections) has one measured scene and hit area.
Each file keeps its own hunk pairing, line coordinates, gutter width and syntax language; the scene never joins the diffs as text.
Prepare only the selected view. Preview validates saved metadata independently of preparing the bounded visible text and does not submit unshown sections for highlighting.
When a view changes, retire hidden source inputs and reuse only exact matching prepared coverage. Resealing after eviction does not recreate source input from the accepted colors.
Spacing, wrapping, paint and interaction use that same accepted scene rather than measuring or preparing another body to decide a click.

### Removal or failed candidate

Native removal releases that owner's rows and useful syntax work, unless it is already attached elsewhere or in the specific synchronous renderer-transfer check. A failed unpublished candidate releases its temporary allocations without replacing the old valid presentation. Neither path rewrites the session result to manufacture a new source owner.

## Implementation map

- `src/presentation/file-details.ts`: funded pending/error detail retention, current render borrows, numeric row projection and weak detached cleanup.
- `src/presentation/routing/`: `ToolPresentationPolicy` decides whether a view is eligible and chooses a presentation intent.
  `ToolRoutingPresenter` checks native visibility through the supplied host operations.
- `src/presentation/`: `ToolProducerPresenter` captures supplied calls, and `ToolPresentationSessions` owns weak per-tool session and layout handles.
  `ToolSummaryPresenter`, `FileDetailPresenter`, `PreparedLayoutPresenter`, `UserPresenter` and `QueuedPresenter` own their respective latest projections.
  `PreparedLayoutPresenter` alone stages, validates, adopts or releases prepared scene candidates.
- `src/presentation/tool-view-presenter.ts`: current render/mouse/update routing, predecessor spacing, transient execution prefixes, numeric image windows and cold event invalidation. It borrows current sibling identities and native rows through host capabilities; it does not inspect Pi component classes or retain native image/renderer callbacks. `tool-preparation.ts` owns revision-fixed preparation observations and deferred palette reconciliation; `card-preparation.ts` describes only its per-owner preparation/lifecycle/accepted-visit consumer.
- `src/index.ts`: actual application/presenter/source composition and public lifecycle sequencing, not native component shapes or descriptor mutation. Application bindings own footer slot lifetimes and terminal-color widget lifetimes.
  The footer projection is in `src/host/widgets/footer.ts` and the channel operations are in
  `src/host/terminal/terminal-colors.ts`.
- `src/host/pi/`: one native session, private native hook families and exact renderer/shell/tree/image/Markdown borrows. Prototype wrappers forward the opaque owner, arguments and original method into existing presenters without a universal per-frame observation or retained routing answer. Native editor/status/widget observations share one owner; the [host chapter](host-integration.md#concrete-native-binding-owners) specifies restoration order.
- `src/rendering/frame/card-frame.ts`, `src/rendering/frame/card-theme.ts`: geometry/framing and paint interfaces.
- `src/tool-adapters/summary.ts`, `src/rendering/text/summary-args.ts`: producer-selected compact arguments and the shared bounded-description formatter; `src/rendering/text/plain-text.ts` owns plain-block normalization.
- `src/tool-adapters/`: producer-specific saved-field interpretation and reader identities; `src/cards/file-input.ts` and `shebang-language.ts`: shared supplied-file decoding, validation, bounded previews and original-row language hints. `file-model.ts`, `file-sources.ts` and `file-display.ts` own logical shapes, canonical segment rules and display cleaning/context selection; `bash-preparation.ts`, `file-preparation.ts` and `preparation.ts` perform operation-scoped deferred construction through caller-owned measurement/append capabilities. `src/cards/bash-card.ts` retains shared service normalization; `src/cards/file-card.ts` provides path headings, not saved-result parsing or metadata-height measurement. The standalone metadata-height reference is test-only in `tests/fixtures/presentation/file-card-reference.ts`; live spacing uses retained scenes or prepared display metadata. Source and presentation responsibilities are explained in their respective chapters.
- `src/rendering/messages/user-card.ts`, `src/rendering/messages/queued-card.ts`: native Markdown projection and prepared plain queue rows.
- `src/rendering/card-values.ts`: prepared geometry, service and synchronous paint/range contracts, imported directly by their consumers. Its numeric measurement reference is type-only within rendering; it cannot reach card/source-work policy. `card-styles.ts` stages literal tables from supplied styles, roles and caller-held credit; `src/appearance/style-ansi.ts` performs concrete ANSI conversion.
- `src/rendering/measured-rows.ts`: one numeric measurement/append owner and shared packed row/span writer; private Bash and file policies differ in prompt, tab origin and word boundaries, without exposing storage/funding internals. `flat-paint.ts` owns the one monotonic literal painter.
- `src/rendering/card-layout.ts`: provisional scene construction, the central ledger, accepted `CardLayout`/`CardRows` lifetimes and shared painting. `bash-scene.ts` composes command/service/output/reminder previews; `file-scene.ts` composes headings, unified/split rows, hunks, gutters and bounded visual previews. Their `scene-model.ts` contract exposes read-only numeric row/entry views, derived digits/expandability and synchronous funded construction/removal operations, not cleanup receipts, measured owners, layout-disposal methods, source or host state. The construction helper neither adopts nor releases data and is not retained in the scene; the root alone releases provisional children on failure and transfers successful ownership to `CardLayout`.
- `src/syntax/cards.ts`: prepared-source lifecycle, revisions, funding/receipt adoption and accepted visits, not numeric layout or scene algorithms.
- `src/presentation/cache/render-cache.ts`: weak row accounting and detached release receipts.
- `src/host/widgets/editor-card.ts`, `src/host/widgets/editor-status.ts`, `src/host/widgets/footer.ts`: separate input/status/footer projection and fitting, not another tool-card parser.
