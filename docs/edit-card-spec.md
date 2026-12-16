# Edit cards: saved rows, source regions and display projection

Edit/write use [producer adapters](tool-adapters.md) for persisted-format validation and share neutral logical rows, source regions and layout. Producer-specific metadata precedence stays in the adapter layer. This chapter owns accepted diff formats and edit behavior; [write cards](write-card-spec.md) owns write-specific classification. Neither reconstructs changes from proposed arguments or rereads a file.

## Internal flow

```text
persisted patch/diff + path
  -> validate complete supplied representation
  -> full logical rows (kind, text, old/next position, hunk or gap)
       |                                      |
       |                                      +-> visible context projection
       +-> continuous old/next source regions       + row/source coordinates
                  |                                           |
             SOURCE / STYLE                     measured glyphs / paired layout
                  +-----------------------------> complete ready card paint
```

The deferred adapter first classifies supplied data under the construction grant. The live prepared owner consumes logical source rows that retain tabs, without eager tab-expanded strings or immediately joined source fragments. Validation/classification is outside the paint callback.

The full view and visible view are separate. `contextRows` in `src/cards/file-display.ts` walks contiguous unchanged runs within each supplied hunk, retaining the configured prefix/suffix beside changes and inserting an interior gap when a longer unchanged run is omitted. Original row objects preserve their full-view index; generated omission markers have no original source row. Leading/trailing generated gaps are removed without stripping literal source ellipses.

For each old/next side, a syntax fragment starts at the first supplied row of a continuous range and ends at the last row selected for display on that side. Keep preceding rows even if they are hidden, and keep any hidden rows between visible rows of the same range. A hidden opener can determine how an entire visible block is classified. Omit hidden rows after the last visible row: Occipital parses from top to bottom and does not need them to classify earlier lines. Keep the LF if a contiguous successor proves the last row was terminated. Do not add LF when preview stops inside a line or when the saved diff does not establish it. An explicit source gap or nonconsecutive position breaks continuity; a display-only omission inside a continuous range does not.

Each selected row records its fragment key, UTF-16 start and UTF-8 byte start from that fragment's beginning. Occipital and Pi fallback share the selected text before their existing workload limits apply. Pi's whole-text grammar may previously have used a hidden following line to classify a visible row. That color change is intentional: sending a different excerpt to Pi would let otherwise identical views change syntax and repeat work on a click. See [prepared cards](syntax/prepared-cards.md#prepare-the-full-display-classify-an-explicit-prefix) for admission, geometry and source lifetime.

Example: if supplied new-file positions are 40, 41 and 45, rows 40–41 share one source and row 45 starts another. Hiding row 40 for display does not remove it from that supplied source; a gap between 41 and 45 cannot be bridged by pretending those missing lines are empty. Wrapped row numbers, source bytes and expanded-tab cells remain distinct coordinates.

Both views pair changed rows within each hunk and wrap at the current pane widths. Mixed diffs split above 120 columns in both views.
The preview uses the first ten visual rows of the selected diff at the same width and padding; a [group](#one-card-with-multiple-sections) shows a body only for its first operation. Titles and service text have separate limits.
Occipital highlights the selected preview fragments with finite requests, without reserving a parser continuation for later expansion. Width changes reuse prepared glyphs and measure more only when needed. Theme changes replace paint without repeating diff parsing. See [prepared cards](syntax/prepared-cards.md) and [shared rendering](rendering.md).

This specification defines the interactive presentation of the exact tool name `edit`. Tool execution, arguments, result bodies and saved session data remain unchanged.

## Authoritative reference

Format reference: OpenCode commit `907b3bc518fa48e90e8ec24dd327d13eee71c36c`:

- `packages/tui/src/routes/session/index.tsx`, `Edit` (2390–2441): `← Edit <path>`, block when diff metadata exists, inline otherwise; filename-derived filetype, language syntax inside the diff, line numbers, automatic split above 120 columns, unified otherwise.
- The same file's `BlockTool` (1994–2044): left-only stripe, title inset, padding and neutral panel. pi-tidy-ui retains its already accepted [shared-frame geometry](card-frame-spec.md), including Pi Output padding as exterior margins, fixed one-column inner gaps and no hover.
- Palette cross-check against OpenCode 1.18.33 (`51ef4be1d3c122f18fefb510dca8d778571f4f18`): `packages/tui/src/theme/assets/gruvbox.json` supplies separate, opaque code and number/sign backgrounds. `theme/index.ts` resolves those authored colors; `tint` belongs to generated system-theme colors, not built-in Gruvbox. Under Follow Pi, pi-tidy-ui derives its own surfaces from Pi roles rather than copying these values; a locally selected owned palette supplies the independent inputs.

OpenCode pins `@opentui/core` 0.4.5. Its published npm `gitHead` is `0c8c4f7cff2927e3df63a9757a45eff9a343611c`; inspected source:

- `packages/core/src/renderables/Diff.ts`, unified/split builders: old/new line numbers, signs **after** the number, unchanged context, paired replacements, blank counterparts and wrap alignment. Code receives a filetype and syntax style; added/deleted backgrounds do not replace token foregrounds. Hunk headers are not code rows.
- `packages/core/src/renderables/LineNumberRenderable.ts`: one gutter space before the right-aligned number, ` +`/` -` after it, one space before code; wrapped continuations have blank gutters.

This is a source-grounded transfer of the display format, not a pixel-perfect OpenCode screenshot or parser-grammar equivalence claim. OpenCode uses Tree-sitter. pi-tidy-ui uses Pi's public filename/language resolver and the [syntax pipeline](syntax-highlighting-spec.md): asynchronous Syntect/two-face classification when Occipital is usable, with neutral-role paint when no compatible input is available or an explicit whole-card Follow Pi fallback under that contract. The Follow Pi palette is the default; a locally selected owned palette supplies the complete card palette without changing diff/frame geometry. No OpenTUI dependency or grammar-equivalence claim is introduced.

## Metadata and scope

Producer readers under `src/tool-adapters/` select and interpret producer-specific saved fields before passing a `FileCardInput` to shared `src/cards/file-input.ts`, which validates the selected representation and prepares logical display/source rows; it neither classifies syntax nor paints the card. `src/syntax/cards.ts` owns prepared text and ready paint, `src/syntax/work.ts` applies classification/fallback authority, and `src/rendering/card-layout.ts` owns the shared layout/painter lifetime while `src/rendering/file-scene.ts` supplies file-specific scene composition. `src/cards/file-card.ts` provides path headings, not logical decoding or metadata-height measurement. Live spacing uses retained scenes or prepared display metadata and temporarily reflows only an already-measured inline heading; the standalone metadata-height reference belongs to `tests/fixtures/presentation/file-card-reference.ts`. `src/index.ts` composes the Pi host adapters with presentation and card owners. See the [common pipeline and ownership map](syntax-highlighting-spec.md#syntax-pipeline-and-ownership). Reuse the existing frame, mouse routing, lifecycle hooks and component-owned rendered-layout retention. Diff presentation introduces no source-file read, execution interception or dedicated render timer; native provider lifecycle is separate. When native presentation is selected, Pi's renderer methods—including asynchronous edit preflight—remain unchanged. The public resolver defers only the exact stock callback pair; compatible third-party callbacks remain untouched and may run at their ordinary native visibility/fallback boundary.

Select the path with nullish precedence, `args.path ?? args.file_path ?? args.filePath`, then require a nonempty primitive string.
An empty or wrong-type non-nullish earlier field blocks later aliases; this is not a search for the first usable string.
Card titles and compact summaries use the [shared path-display rule](tool-summary-spec.md#filesystem-path-display) with the native component's `cwd`.
Source arguments are unchanged.
The compact edit/write shortcut recognizes only a nonempty primitive `path`.
For a patch-only Hashline request, use the [Hashline request label](#hashline-request-label) instead of generic arguments.
Use persisted result metadata only:

1. `details.patch !== undefined` takes precedence and must be a string single-file unified patch. Null and other non-string values are unsupported, not absent; never fall through to `diff`. Empty string is supported empty metadata. Write has a separate [explicit-truncation override](write-card-spec.md#saved-source-and-classification) before this selection.
2. Otherwise accept string `details.diff` as a unified patch or Pi/AFT's numbered diff.
3. Validate patch hunk counts and numbers, including the tail beyond a bounded preview.
   For a recognized successful AFT edit with a known file outcome, an unreadable supplied diff does not invalidate the outcome.
   Keep the edit heading, show any reliable nonzero count pair and explain that the diff format is unsupported.
   Keep other file sections and diagnostics. An empty supported diff still gives a framed view.
   Unsupported metadata from other producers retains its owned unavailable preview and native full view.

The host adapter selects presentation by lifecycle state. Before a final result (argument streaming, actual execution, or any partial result), use the compact `edit <path>` summary and its shared execution-only spinner when `path` is a nonempty string, without inspecting any other argument. Otherwise use generic argument formatting. Both follow the [compact preview budgets](tool-summary-spec.md#3-values-budgets-masking-and-sanitization), not the diff-card rules. Expanded pending details show string fields already received from each streaming edit entry; a missing `oldText` or `newText` is not itself reported as truncated content. The omission note is reserved for source-unit, row or entry limits that actually cut the bounded view. A final `isError` uses the same compact summary with every visible segment in the active `error` role, never a stale/proposed diff or result-body preview. Its explicit expanded details remain an owned, funded presentation. They show all saved text error content, not proposed `args.edits[]` or legacy `oldText`/`newText`. Submitted edits are not applied source and remain unchanged in session data. The expanded failure uses the [shared file-error panel](read-card-spec.md#expanded-file-errors). Final-error details do not use the pending excerpt limit: construction and measured geometry must obtain ordinary funding before the complete body is retained; refusal shows a bounded unavailable-details message without retaining partial text. This is saved data only: it does not re-read files or parse proposed edits as a successful diff. A failed summary may be expanded by an in-panel primary click; a still-pending call requires Ctrl+O and ignores mouse expansion. Pending and collapsed failed file owners use this owned compact presentation, preserving the shared spinner and error styling without constructing full card details or invoking the verified stock file renderers. A compatible third-party self-shell callback may still run at the actual width when native visibility must be established. Results carrying image content remain native even when marked failed. The image decision is weakly cached by result identity and invalidated at Pi's `updateResult` notification boundary, so warm paint and predecessor-spacing checks do not reread result content. Only a final result without `isError` can enter the edit-card presenter. This policy is shared by rendering, predecessor spacing and mouse handling; final updates stop summary animation immediately.

A confirmed final default AFT rollback (`rolledBack: true`) uses those same failure views even when Pi did not mark the result as an error.
The change did not survive, so it does not open automatically or occupy the recent-card window.
Preserve the saved response and show its explanation through the normal error panel.
An interim flag, empty diff, zero counts, diagnostic text or invalid syntax alone does not prove a rollback.

Do not infer success from output, derive a patch from proposed edits or reread the file.
Empty supported diff metadata gives a titled block. Missing metadata for an established ordinary edit gives an inline success heading.
An ordinary glob with no saved body stays `← Edited <pattern>` in both views. Its zero counts do not prove that no files changed.
Do not expand the glob or interpret the tool's textual report as source.
Rejected metadata on an established edit uses the owned replacement described above, whereas unrecognized full results retain native delegation.
A construction-budget refusal stays owned, shows a bounded limitation and releases any unadopted work.
A later geometry-only refusal drops that scene but retains the logical display and measurements for retry.
An accepted demotion adopts its bounded display and releases the prior full representation.

Image results and deliberately hidden components remain native.
Native row construction is skipped only for the verified Pi `ToolExecutionComponent` with the exact public stock edit renderer pair and a plain current call `Box` using stock methods.
The pair alone is insufficient because Pi can reuse a custom box after the renderer changes.
Recheck proof at each visit without traversing rows. Unrecognized, foreign and mixed renderers retain native visibility checks at the actual width.
A compatible third-party result can use the shared card without wrapping or clearing the producer's callbacks.
`--tidy-ui-card edit` restores native presentation. `--tidy-ui-compact edit` takes precedence and uses ordinary compact rules.

Diff rejection on an established edit does not change ownership on expansion.
Native fallback here is for results without a supported presentation, not a second attempt to decode the same rejected body.

### Successful edit with an omitted diff

For a final successful default edit, `truncated: true` with neither `patch` nor `diff` and without `noOp: true` selects the omission panel.
The corresponding Hashline case is one confirmed ordinary edit with `diffPreviewOmitted: true` and no saved diff.
Even `0/0` does not turn this explicitly omitted body into `[no changes]`.
Show a framed `← Edited` heading with the neutral [file frame](card-frame-spec.md#paint).
The Pi UI theme supplies the `warning` stripe, `error` foreground for the truncation notice and `syntaxComment` foreground for the explanation.
Wrap the notice and explanation separately, with a blank row between them.
Show eligible saved diagnostics below with ordinary detail funding. The call remains successful, with no failure footer.

This panel does not prepare source or wait for syntax. It has one view after execution or replay; neither a primary click nor Ctrl+O changes it. Explicit native and compact overrides remain authoritative. A present patch or diff, including a valid empty representation, stays on the existing path. Do not infer truncation from absent unflagged metadata or reconstruct the missing diff from arguments or the current file.

When the result also supplies nonnegative integer addition and deletion counts, show the nonzero pair under the heading.
Do not print counts beside a valid diff. An absent or zero pair adds no rows.

### Hashline request label

For `edit` with a single string argument named `patch`, read intended paths while Pi receives the argument.
Recognize a bracketed source directly, or after a `*** Begin Patch` line; a still-possible prefix shows `← edit …`.
A mismatched prefix, non-string `patch` or additional argument restores ordinary formatting immediately.
The request label does not establish execution or the format of a successful result.

Use only line-context source headers and the first `MV` per displayed source.
Ignore addresses, inserted lines and other directives so an edit to a patch example does not manufacture another target.
Keep unfinished paths in their supplied form until line end or argument completion.
Within a header, the last `#` separates the name from its tag. Keep earlier `#` characters as part of the name.
For example, `[/project/foo#bar#1234]` shows provisional `/project/foo#bar`; the newline completes it to `foo#bar` when the working directory is `/project`.
The tag can be missing or invalid without hiding an identifiable filename; validity is AFT's decision.
Normalize completed paths with the [shared formatter](tool-summary-spec.md#filesystem-path-display), group equal source labels in first-seen order, and show moves as `source → destination`.
Quote path labels as in ordinary summaries. Changing directory can regroup the bounded supplied paths; it never rereads the patch.
If normalization leaves only whitespace, the name is unavailable. Use `…` when no source is visible or a move has no visible destination.
For a move, take the rest of the directive line and strip one matching pair of outer quotes.
`MV x y`, `MV 'x y'` and `MV "x y"` all describe `→ "x y"`; the label does not validate the directive.
Use the earliest move in a shared display slot rather than predicting which destination would win.
Keep the bounded supplied paths and their moves so a different working directory can separate previously grouped entries.

Bound scanning to 1,048,576 UTF-16 units of the patch, including ignored directives and data. Appending or repainting does not restart this allowance.
Allow 4,096 units per source or destination and 8,192 across retained names, including those needed to regroup. Limit the display to 64 distinct source labels and 8,192 formatted units including quotes and separators.
These limits are inclusive. On overflow, keep the longest fitting prefix of whole entries and reserve space for `… [list incomplete]`; never guess the hidden count.
If scanning stops inside the first `MV` destination, omit the entire move, including its source. Keep any earlier complete move for the same displayed source.
The ordinary compact budgets would hide valid targets. The larger limits still protect presentation without changing what AFT receives or Pi saves.

Before a final result, Ctrl+O shows the same updating label and `Waiting for file content.`
It never shows a projected change. Mouse clicks do not expand a pending edit.
Actual execution animates the prefix in both views. A final error colors the compact label red and uses the ordinary expanded error panel, without taking a path from the patch for the panel heading.

The optional [Pi host observer](../src/host/pi/hashline-arguments.ts) uses the bundled streaming parser introduced in Pi 1.5.0. It marks snapshots only when it can identify their decoded `patch` generation.
The [request reader](../src/tool-adapters/aft/edit-request.ts) advances over new units for a confirmed append.
A new decoded string resets progress even if its length is unchanged. Keep evidence weakly attached to the exact Pi snapshot and progress separate for each call.
Pi 1.0.1 and newer hosts without usable evidence use an exact comparison of the previously read prefix on live updates.
Continue only after an exact prefix match; a shorter value, mismatch or unusable previous value resets progress. Do not assume an object mutated in place still contains the previous argument.
Borrow the current immutable string when observing the arguments. Never read the previous value back from the live object: it may already have changed before Pi supplies a copy.
Recheck the argument shape and value on explicit invalidation, argument completion and final results, even if the object is unchanged.
This avoids silently showing old names after replacement, though the comparisons can cost more than incremental parsing.
A final correction or a restored call is read from its authoritative arguments, never reconstructed from provider events.
Body-only updates keep the layout when the label is unchanged. Warm rendering, resizing and spinner frames do not rescan the patch.
The compatibility tests check both the current path and work counters: correct labels alone would not show that a newer Pi silently fell back to comparing the old prefix.

### Hashline file outcomes

Interpret final file results against the AFT 0.74.0 result contract while retaining support for compatible saved results from earlier versions.
Classifications establish edits, deletions, moves and attempted failures; the returned file list supplies the order and individual diffs.
Associate paths with the [same normalization used for display](tool-summary-spec.md#filesystem-path-display), independently of quoting and wrapping.
Match effects and multiplicity, including the two endpoints of a move. Neither array indices nor the proposed patch prove an association.
AFT 0.74.0 preserves literal Unix backslashes in file rows and classifications ([AFT #1953](https://github.com/cortexkit/aft/issues/1953)).
If the saved normalized paths do not match, do not guess a substitute path.
Old saved results with mismatched paths remain unknown after an AFT update; replay uses their saved evidence, not the installed tool version.

Conflicting call-wide claims take precedence (`complete: true` with `partial: true`, for example). Keep the request and add `[outcome unknown]`.
A complete result with an unusable file list shows `[file details unavailable]` if work is independently confirmed and `[outcome unknown]` otherwise.
Both summaries preserve the suffix and show no frame, diff, counts, diagnostics or expansion. Neither enters the recent-card window.
If the list is intact but some outcomes are unknown, show only the confirmed sections and `Some file outcomes are unknown.` in both views.
Use a group even when only one operation is confirmed: a simple success line would describe the entire call. Unconfirmed operations use no preview places. When none is confirmed, use `[outcome unknown]`.
In a final partial result, an independently established stop can still be shown without the unusable file details.
Neither the request nor an aggregate diff can replace a damaged association. A deletion and a surviving empty file can have identical minus rows.
Editing GitHub comments is outside the supported file-result view.

A single ordinary edit uses the shared edit card. A confirmed no-change Hashline edit shows `[no changes]` instead.
Calls consisting entirely of deletions, entirely of moves or entirely of unchanged updates use ordered one-line outcomes, with no diff and no place in the recent-card window.
A mix of these actions needs separate titles so one suffix does not misdescribe some of the files.
Use the [bounded result-list format](tool-summary-spec.md#hashline-result-summaries), not request grouping, for these outcomes.
An unchanged edit among other outcomes gets an `Unchanged` heading. Zero counts identify an unchanged edit only in the context of a confirmed ordinary update without a diff and without contrary evidence.

### One card with multiple sections

One call uses one frame, one expansion choice and one place in the recent-card window regardless of the number of files.
Keep operations in result order. Separate sections with a blank row; each diff keeps its own path, language, line numbers, context and pane selection.
An ordinary edit gets its own diff. Do not show diff or count rows for `Deleted`, `Moved` or `Unchanged` sections.
A valid diff with no added or removed rows uses the ordinary title-only projection: context is visible only around a change, so it does not make a later section expandable.
When `diffPreviewOmitted: true` removed the saved bodies, substitute reliable per-file counts for lost edit diffs, not for moves, deletions or unchanged text.
Show counts only for a nonnegative integer pair with at least one positive side: `1 line added, 1 line removed` or `17 lines added`, for example.
Give the card a warning stripe and explain the omission once after the operations, in both views, when any operation lost a normally visible diff.
For example, unchanged `a` and edited `b` with `1/1` show a warning and `← Edited b (…)` in preview. If `b` is ninth, the warning still shows even though the operation does not.
By contrast, an omitted move or deletion alongside `Unchanged a` needs neither counts nor a truncation warning: neither operation would show a diff.
A completed move compares the final destination with the original source.
A move with sufficiently large changes may still exhaust the tool's size budget, but its own counts and diff do not belong in the card.
For a partial result, put the same notice after the stop: `Diff unavailable: the tool reported truncation.`
Use the neutral explanation `The tool did not return the file diffs because the response size limit was exceeded.` rather than saying the call succeeded.
An absent, unflagged body does not establish an omission. A rejected body gets `Diff unavailable: unsupported format.` in its own section without changing the others.
Reject the affected diff completely, preserving its heading and any independently reliable counts. Do not switch to native rendering or try the other saved representation on expansion.

In preview, take at most eight sections, and show a diff or counts only for the first.
Put ` (…)` on a later visible heading when its diff or counts are hidden, not when its explanation is still visible.
If `Deleted a` comes first, a later `Edited b (…)` still hides its body in preview. Do not move the edit forward to fill the available rows.
Pair and wrap the first diff before limiting it to ten screen rows, followed by `…` if cut.
Wrap each heading and the final hint to at most four screen rows, without middle shortening or special space for the suffix.
Expand only when details are hidden. `… N more operations (Click to expand)` counts entirely hidden operations, not clipped headings or hidden diff bodies.
The separate limits prevent a long title or a large operation list from using the whole preview and preserve the order across resizes.

A final non-error Hashline result with `complete: false` and `partial: true` describes stopped execution, not an interim Pi update.
Its card has the warning stripe, muted completed headings and an error-colored failed heading when a stop is identified.
Keep confirmed operations before the failure and omit operations that were not attempted.
Reserve one of the eight preview sections for a known failure so the stopping point is never hidden.
For example, eight applied operations and a named stop show the first seven operations and the stop, with one hidden operation in the hint.
Keep its explanation outside the title and diff limits. If the failed operation cannot be identified, show `Execution stopped.` without a fabricated title or operation slot.
For a failed ordinary write, use `Failed to write` and `Execution stopped. The file may have been modified.`
A failed standalone deletion uses `Failed to delete` and `Execution stopped.` No outcome of the attempted deletion is inferred.
For a failed move, use `Failed to move <source> → <destination>` and explain the failed step.
A failed destination write still identifies one attempted move by its two paths, even if removal of the source was never attempted.
A failed destination write may have modified the destination; a failed source removal confirms a destination write, not the current presence of either file.
Do not show the incomplete move's destination again as an edit. A completed move before that stop stays a separate `Moved` section.
Backup and file-state check failures use the intended edit, delete or move in the title, with the producer-confirmed reason below it.
A backup failure does not establish which endpoint was inaccessible; a file-state check may have failed to read a file rather than found changed contents.

### Diagnostic preview

Both edit views show only eligible errors. Preview gives their text four screen rows in total, separate from the diff, title and operation limits.
Scan the full diagnostic list in saved order, skipping warnings and malformed values. Read message text only as needed for the visible prefix at the available width.
Use no separate raw text cutoff. Unread input alone does not establish overflow: trailing stripped controls need not contribute any visible text or an expansion hint.
Count all eligible errors so the diagnostics service can append `… N more errors` for entirely hidden errors.
A partially visible last error still enables expansion but does not increase the count. Expanded view shows all eligible errors under ordinary funding limits.
Diagnostic and operation counts are separate. A change in diagnostics alone does not require a new diff or syntax source.
Write cards and one-line edit outcomes do not use this preview.

### Accepted saved formats

**Numbered diff.** Each source row has one leading kind character (` `, `+` or `-`), optional spaces, a positive safe-integer line number, one mandatory space, then source text. A row of one or more spaces followed by exactly `...` marks an unavailable gap. Context numbers are old-file positions; the running addition/removal delta supplies their new-file positions. Invalid original or corrected positions reject the metadata. Source rows need not be contiguous: unavailable positions form separate logical syntax sources rather than guessed intervening text.

**Unified patch.** Hunk headers have `@@ -start[,count] +start[,count] @@` with an optional trailing label. An omitted count means one. Starts/counts and nonempty-range endpoints must be nonnegative safe integers; nonempty ranges start at one or greater. Context consumes both counts, removal only the old count, and addition only the new count. Counts must be exhausted before another hunk and at end of input. Skip the exact `\ No newline at end of file` annotation. Preamble/file-header rows before the first hunk are not display content; their filenames are not checked against the argument path. The parser validates supplied ranges, not file identity or current filesystem contents.

Empty string is accepted as empty metadata. Normalize CRLF and standalone CR to LF.
Unified input tolerates one final newline; numbered input does not discard a final empty row and rejects a terminal newline.
`patch` always selects the unified parser. For string `diff`, a matching unified hunk header selects unified parsing; otherwise use numbered parsing.
Unsupported input is never repaired or interpreted as proposed edits.

In diff bodies, show NUL as `␀` and NEL, LS and PS as `\u0085`, `\u2028` and `\u2029`.
Otherwise inserting NUL between `a` and `b` would display `ab` on both sides. The Unicode separators are row payload, not physical diff line breaks; keep CR and LF as the existing boundaries.
Strip terminal sequences before projecting the remaining text. A NUL or separator inside a stripped sequence does not appear in the diff.
Convert these characters before measuring or assigning syntax offsets, including restored context. Count three UTF-8 bytes for `␀` and six for each escape under the syntax budget.
A preview can stop inside an escape and resume after resizing without copying the hidden suffix or repeating part of the escape.
This applies to every owned numbered and unified diff, not plain file bodies, diagnostics or path labels. Keep saved text exact; literal visible notation can look identical.

The same decoder validates saved metadata for both views. A collapsed card can validate the whole diff to establish its title, pane count and gutter width. It does not build the full body. It selects context and pairs before wrapping, and cleans and measures only the text needed for the visual cut. Patch headers do not use the visual budget; there is no raw UTF-16 limit for successful previews. A malformed tail rejects the metadata even when the first rows could be displayed. The call record retains the validated type until its result dependencies change. Pending excerpts keep their separate raw bound.

## Syntax-colored diff

The syntax language comes from the edited file's path, **not** from a language named `diff`. For example `.ts`, `.py`, `.json` and `.rs` use TypeScript, Python, JSON and Rust highlighting. Highlight removed and resulting source streams separately so removed strings/comments cannot incorrectly color new code. Prepare logical source before tab expansion/wrapping, reset parser context at unavailable gaps and borrow exact ready semantic ranges/styles or permitted flat Pi fallback. Completed Pi ANSI is converted once outside render, not reparsed during layout. Preserve code indentation, whitespace, joined Unicode graphemes and syntax spans. Unknown extensions remain unclassified in the selected palette's neutral code color, without guessed language classification; permitted whole-card Follow Pi fallback follows the syntax contract.

- Keep native syntax foregrounds for keywords, strings, numbers, comments, function/type names and other supported tokens in both removed and added code.
- Under Follow Pi, use `toolOutput` for ordinary code, `dim` for line numbers and `toolDiffAdded`/`toolDiffRemoved` for signs. An independent theme supplies every corresponding card role from its authored TUI data, never from Pi.
- Follow Pi keeps the neutral `toolPendingBg` panel and ordinary `borderMuted` stripe. Locally selected owned palettes provide their own panel/frame/diff palette. Follow Pi derives subdued code and separate number/sign backgrounds; owned TUI themes use their authored context/added/removed surfaces without correction, as specified below. Do not multiply by the bright sign foregrounds. Preserve syntax/sign foregrounds, unchanged rows and exterior frame paint; no global theme edits or OpenCode palette constants.
- Empty split counterparts, wrap-alignment blanks and the final internal right padding retain the effective neutral panel (`toolPendingBg` under Follow Pi), even after a changed cell closes its own background. The common prepared painter explicitly emits those neutral cells; its measured frame does not reopen paint after child resets; do not extend change tint into the exterior margin or alter pane widths.
- Title: muted `← Edited <path>` at the shared frame content origin, exactly like Bash's `# <description>`, without an additional inset. Inline titles use that same absolute content origin and reserve the current exterior right margin before wrapping; only the display label changes, not the tool name or status rules. All file titles, including bounded previews, use [shared fragment wrapping](rendering.md#shared-fragment-wrapping): an oversized path starts beside the label rather than moving to a row it cannot fit. Diff starts at that content origin without an extra inset: the shared frame supplies one neutral padding cell on each side. The gutter's own leading space/right-aligned number and code indentation remain part of the diff.
- Addition-only or removal-only diffs use full-width unified view at every component width. Decide from parsed source-row kinds across the entire supplied diff, not proposal arguments, file/header text, code punctuation, a single hunk or wrapped rows. Context/gap rows do not count as changes; context-only metadata also stays unified. Both views use unified layout at component widths up to 120 and split above 120, even when additions and removals belong to different hunks. The style of the panes depends on the whole projected diff, not the first visible rows. The result title is established separately and requires no file read. Split shows old/new context and pairs runs of removals/additions within each patch hunk, never across unrelated hunks. Independently wrap the panes and insert blank counterparts so the next logical pair stays aligned.
- Display all changed rows, without a Bash-like preview limit. `const DIFF_CONTEXT_LINES = 3` in `src/cards/file-display.ts` limits unchanged logical source rows to at most three before and after each change block, within supplied hunk boundaries. Overlapping windows are merged without duplicates; zero hides all unchanged rows. This is a display-only cap: larger values cannot recover context absent from persisted metadata (Pi's default producer supplies four). Do not reread files or modify result/model/session bytes.
- The full view and the preview share the [syntax excerpt rules](#internal-flow). A preview that ends within a wrapped line includes only the part it prepared for display. Both views retain the preceding continuous source needed within the existing syntax admission limits. Hidden context is not measured or drawn. A hidden opening comment or string can still determine visible syntax. If its context is unavailable, uncovered visible text uses the neutral code color. The [highlighting volume policy](syntax/work.md#highlighting-volume-policy) limits each continuous old/new logical source to a cumulative 64 KiB UTF-8 / 8,192-line native prefix, with a smaller 8 KiB Pi fallback. The whole SOURCE batch also obeys its aggregate limit. Remaining text stays fully visible in the ready palette's neutral code color; it is not parsed by continuing after a skipped suffix. The internal per-line window does not grant another allowance on each line. Preserve original old/new positions and hunk IDs. Hunk headers/file headers/no-newline annotations are not rendered as source. Remove generated omitted-context rows only at the beginning/end of the projected diff; keep interior omission markers, including when reducing a long unchanged run, and never strip literal ellipsis from source code.
- Unified context uses new-file numbers; removals use old-file numbers and additions use new-file numbers. The numbered format's insertion/removal delta corrects context numbers. Unified patches supply their own hunk starts.
- Tiny widths prioritize code over decorations; omit gutters when no code column would fit. A wide grapheme impossible in a one-column content area uses a safe replacement cell; source/model/session bytes remain unchanged.
- Flattened diagnostics must be an array. Display only object members with exact `severity: "error"` and a string `message`, using the ready palette's `diagnostic` role below the diff: Pi `error` under Follow Pi, the selected TUI palette's authored error color. A positive safe-integer `line` produces `Error [N]: message`; otherwise show `Error: message` without a location. Sanitize and flatten the message. Other severities, numeric LSP severities, range maps and extra fields are not interpreted; columns are not displayed. This is compatible AFT shape coverage, not producer identification, actual AFT execution or an LSP subscription. Pi's built-in edit has no such metadata.
- File tabs expand at four-column stops measured from the original logical-line origin; a soft wrap does not restart those stops. Bash instead uses eight-column display stops. Sanitized logical source retains tabs until measured layout, and source offsets never refer to expanded-tab cells.

### Prepared diff backgrounds

The [color model](color-model.md#derived-diff-backgrounds) owns Follow Pi's four derived changed-code/gutter backgrounds and the separate authored TUI policy. Owned themes also retain independent unchanged-diff code/gutter styles, including diff-number ink distinct from ordinary source numbers. Surfaces are width-independent and do not modify semantic foregrounds. Plain source cards use ordinary `code`/`numbers`; empty split counterparts and exterior padding remain neutral.

## Interaction and retention

Skipping native row construction can leave native self-render height stale while custom output is active. Custom hit testing uses custom row counts and frame geometry; before delegating mouse handling to native, the adapter first renders the native component at the event width to refresh its geometry.

A selection-safe fullscreen primary click inside a completed framed edit toggles its owned bounded/full view unless the accepted layout proves the views are identical.
Ctrl+O remains Pi's global flag. Explicit compact and native modes, unavailable outcomes without a frame, and the one-view omission panel retain their own routing.
An owned full view refused during preparation shows a bounded limitation, not a native fallback; a later geometry refusal can retry using retained measurements.

The automatic window retains the latest ten eligible write/edit owners in first-seen order, not completion order.
During a live turn, a matching successful completion and an accepted final file outcome reveal the card, in either arrival order.
Eligible final partial groups reveal on the same matching live completion. Each group occupies one slot even if its views are identical; one-line outcomes and errors do not enter the window.
`turn_end` applies the ceiling and demotes older automatic owners. Empty turns do not alter it, and removal does not promote a demoted owner.
Restored cards start in preview unless globally expanded. A manual choice stays separate from the automatic window and Pi's global setting.
Under global expansion, a direct click can collapse just this card. Clearing the global flag restores its manual choice, or the automatic view if unset.
The single-card policy avoids making a large edit ineligible for the window merely because it touched many files.

Retain only the latest rendered rows and frame/native classification in weak component-owned state, without byte/count eviction. Native argument/result updates, expansion, invalidation, width, Output padding, theme and `cwd` changes rebuild the affected custom layout. Warm frames perform no additional custom syntax highlighting or wrapping. Explicit layout-cache clear, off, shutdown and reload release custom retention; lifecycle teardown restores only owned hooks. Same-owner renderer transfer follows the exception below.

Computational performance: prepare logical diff pairing once, retain color-free glyph measurements, and reflow using numeric coordinates. One painter walks ready flat ranges and rows monotonically; it does not parse/slice ANSI or search the whole source/group for each row/range. Palette changes reuse measurements, pairing and reflow; resize retains measurements and semantic/style results. Preserve every space, grapheme, token foreground and multiline state. Resolve owned-palette surfaces outside render once per palette generation, not per row/symbol. Stream source validation and diff emission; avoid argument-spread limits on large changed blocks. Final failures reject stale diff metadata before parsing it, and source without tabs needs no tab-expansion segmentation.

Successful framed diff layouts belong to the `cards` accounting group with Bash and successful write cards. Compact edit lifecycle states, metadata-free headings and native fallback rows belong to `ordinary`. A weak tool state owns just one current layout/group/entry; lifecycle/kind/width invalidation releases its old entry before replacement. Neither group imposes admission, count, byte or recency limits. Ordinary detached removal/nested clear or owner collection releases the component's presentation. Current-renderer clear preserves synchronous same-owner transfer under the [shared lifecycle rule](render-cache-spec.md#invalidation-and-ownership), rather than discarding ready data before the final transcript. No duplicate widths or extra height/visibility cache is introduced in presentation; logical source/colors use the separate shared bounded syntax pool; see the [cache contract](render-cache-spec.md).

Neighbor spacing and rejected mouse events read the same prepared classification as rendering.
Use the retained scene when available. Otherwise a framed mode needs only its multirow classification, while an inline title temporarily reflows its existing measured text.
The test-only `measureFileCard` reference is not the live spacing API; see [prepared-file measurement](rendering.md#neighbor-spacing-without-another-body-build).
Do not reparse a body or start syntax work to measure a predecessor or reject an event.
Unknown self-render visibility, explicit native presentation, hidden and image guards, and unsupported foreign results still route to native.
One-line outcomes reuse the [separated summary projection](render-cache-spec.md#work-per-frame) without adding a transcript separator.

### Clicking equivalent file views

For a successful owned `Edit` or `Write`, the accepted layout records whether the bounded and full views are identical at its width and Output padding. The proof uses the actual projected rows and wrapping, the continuous source excerpt on each side, and the service text. Hidden trailing text does not distinguish views. Preceding context must be available in both, including within the preview's restoration limits. A preview that omitted rows, has unproven source context, or shows a different diagnostic notice or note is not marked identical. Asking for this decision never builds the hidden full layout or submits its source.

A click reads the retained decision without changing the per-card choice or scheduling preparation, painting or highlighting. The decision applies only to the accepted layout and current input. If it is unavailable or out of date, keep normal click behavior. For a view switch or the first live card, [ready file reveal](syntax/prepared-cards.md#revealing-a-ready-file-card) can hold the previous rows for up to 150 ms while syntax work proceeds. Ctrl+O and the automatic full-view window still select the view as before.

See [card validation](testing/file-cards.md#cards-and-native-data) for metadata, physical-terminal and native live/replay controls.
