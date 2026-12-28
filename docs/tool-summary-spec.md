# Tool summary specification

This specification defines compact tool calls. [Producer adapters](tool-adapters.md) select their argument policy; the shared formatter owns bounded serialization, masking and display. The registered Pi/AFT policies retain the exact-name short-view rule for `edit` and `write`. Native cards, ordinary-tool expansion, non-read images and hidden renderers retain native behavior; execution and persisted data are unchanged. The [read card specification](read-card-spec.md) owns read's compact/full transition and images: collapsed read retains this summary, while explicit expansion uses an owned source/error presentation rather than Pi's stock text card. The separate [bash card specification](bash-card-spec.md) governs bash's default collapsed/expanded card; these summary rules apply to bash while its command/context or prepared frame is unavailable and when explicitly forced compact. The default interim Bash summary stays compact through Ctrl+O; explicit compact policy keeps its existing native expansion behavior. The separate [edit card specification](edit-card-spec.md) governs edit's default collapsed presentation; these summary rules apply to edit by default before completion and on final failure, and to every state when explicitly forced compact. The [write card specification](write-card-spec.md) uses the same compact lifecycle before success and on failure.

## 1. Primary description

Given the explicitly supplied argument object:

1. For exact, case-sensitive tool names `edit` and `write`, a nonempty primitive string `path` takes precedence over everything else, including `pattern`. Show only `<tool name> <formatted path>`: do not enumerate, sort, read or format any other argument. This applies wherever compact presentation is selected, including a forced-compact successful edit/write. Absent, empty or non-string `path` falls through to the generic rules below. This formatting rule does not select the successful file card.
2. Otherwise, if `pattern` is a string, including `""`, it takes precedence. Show its quoted value. If `path` is a nonempty string, append ` in ` and the formatted path. Consume only those used fields. Other object candidates remain ordinary parameters in this branch.
3. Otherwise choose the first nonempty string value in this exact priority: `path`, `target`, `url`, `scope`. Show it as the primary object and consume that field only. Other candidates remain ordinary parameters.
4. Empty strings and all other types (including arrays, null, numbers, booleans and structured objects) remain named parameters; they are not discarded or interpreted as primary locations. A primary location must be a primitive string with supplied length greater than zero; no implicit trimming is performed.
5. If neither generic primary rule applies, omit the primary description. Do not invent an ellipsis placeholder. `query` and `paths` remain named parameters; `paths` never becomes a primary object.

The [Hashline request label](edit-card-spec.md#hashline-request-label) is a separate bounded description for recognized patch-only `edit` arguments.
It uses the same path quoting, wrapping and execution/error roles rather than showing patch text as an ordinary parameter.

Primary strings are unquoted unless empty or containing whitespace, double quotes, backslashes, square brackets or commas; such strings use JSON quoting. Pattern strings always use JSON quoting. Formatting operates within the budgets below, not on the complete unbounded input.

A successful [Default AFT edit](edit-card-spec.md#metadata-and-scope) with a confirmed `noOp` keeps the request label and adds `[no changes]`.
It does not list matches for a glob or use the Hashline operation list.

### Hashline result summaries

Confirmed deletion-only, move-only and unchanged-only calls use a bounded result list and one muted suffix. Examples:

| Outcome | Summary |
| --- | --- |
| One deletion | `← edit a.txt [file deleted]` |
| Several deletions | `← edit a.txt, b.txt [files deleted]` |
| One move | `← edit a.txt → x.txt [file moved]` |
| Several moves | `← edit a.txt → x.txt, b.txt → y.txt [files moved]` |
| Only unchanged updates | `← edit a.txt, b.txt [no changes]` |

Unlike the streaming request, the result lists operations in returned order. One move counts as one operation and includes both names. Matching display labels do not merge completed operations.
The request lists targets, so repeating `a.txt` and `./a.txt` need not repeat a label.
The result accounts for work: merging two confirmed rows because their labels coincide would silently drop an operation.
Use the tool name for a summary and a capitalized action for each section of a card.
For example, deleting `a` and moving `b` to `c` needs `Deleted a` and `Moved b → c` even though neither has a body.

Allow 64 operations, 4,096 UTF-16 units per raw path, 8,192 across raw paths and 8,192 for the formatted list including punctuation and quotes.
Keep the longest fitting prefix of whole operations on overflow, then `… [list incomplete]` and the original outcome suffix. Neither the tool prefix nor the outcome suffix uses the list budget.
The path and list limits match the request so the usual shorter argument limits do not hide targets just as the call finishes.
Clipping through a move would leave a bare path under `[files moved]` with no destination.
The marker describes lost display detail, not an incomplete execution, so it never replaces the outcome.
A summary may wrap, but neither clicking nor Ctrl+O opens a card. A mixture of effects uses a [grouped card](edit-card-spec.md#one-card-with-multiple-sections) instead of applying one suffix to unlike operations.

### Filesystem path display

Compact path fields and owned file titles use the same [path formatter](../src/rendering/text/display-path.ts), including during preparation, failure or output limitation.
With a known absolute render `cwd`, interpret complete absolute and relative filesystem values on the same basis and select the label in this order:

1. For the working directory itself or one of its descendants, show a relative path (`.` for the directory itself).
2. Otherwise, for the native home directory or one of its descendants, show `~` or `~` followed by the platform separator and the rest of the path.
3. Otherwise, show the absolute path.
   Use a parent-relative path instead only when both paths have the same filesystem root and first directory, the label needs at most three `..` components, and it is strictly shorter in terminal columns after display cleanup.
   Equal widths keep the absolute path.

For example, from `/home/kot/.pi` with home `/home/kot`, both `/home/kot/.local/a.md` and `../.local/a.md` display as `~/.local/a.md`, while `/home/kot/.pi/a.md` displays as `a.md`.
Compare complete directory components; `/home/kot-other` is not a descendant of `/home/kot`.
Windows drive and UNC share roots use Windows path semantics; POSIX backslashes remain ordinary filename characters.
The path formatter captures `os.homedir()` once when the extension loads.
An unavailable, incompatible or root-valued home disables home abbreviation; the native home is never interpreted using another platform's path syntax.
Relative values without a usable base, `~` aliases, URI-like locations, Windows shell drive aliases (such as `/mnt/d/…`) and Windows device paths are not expanded.
Absolute paths can still use the home abbreviation when no working directory is supplied.
Keep a trailing separator on named directory labels; the special labels `.` and `~` already denote directories.
Normalization is lexical; the formatter does not resolve symlinks, consult `process.cwd()` or read the target from disk.

The host binding passes the current renderer context's working directory to presentation only when it is a string.
Any other value is treated as absent when displaying paths.
This does not change the directory used to execute the tool.

Diagnostic log file labels can use the home abbreviation without a tool working directory.
The editor's context-directory label and the Bash execution-directory heading keep their existing path display.
Native renderers, source bodies, commands, patterns, URLs and saved arguments/results are not rewritten.

Compact formatting recognizes these exact path-field names, including object members and string elements of their arrays: `path`, `paths`, `file_path`, `filePath`, `target`, `targets`, `scope`, `files`, `destination`, `cwd`, `workdir`, `dir`, `toPath`, `handoffPath`, `sessionDir`, `outputPaths`. Object children are recognized by their own key, not by inheriting a container's name. Free-form string values never become paths merely because they contain `../`. Normalization precedes sanitation/JSON quoting and only runs when the existing bounded raw-prefix read contains the complete value; a truncated prefix retains its original abbreviation rather than resolving a partial filename as complete. Existing value/total budgets remain unchanged. Both compact and detail-summary layout identities include the render cwd, so warm rows are reused only for the same path base.

## 2. Remaining parameters

Remove only consumed primary fields. There is **no payload suppression list**, at either top-level or nested levels. `content`, `edits`, `code`, `input`, `messages`, `prompt`, replacement text and the other former payload names participate as low-priority fields. Runtime `undefined` is omitted because it is not a supplied JSON value. Explicit false, zero, empty string and null are retained. Schema defaults are not added.

The single `PRIORITY_FIELDS` inventory in [the pure argument formatter](../src/rendering/text/summary-args.ts) contains exact top-level names from the built-in, file/search, context, web, agent and management tools. Producer readers may first select a compact argument view; the formatter's declared order is the exact ordering contract for the fields it receives. Categories below explain that order without maintaining a second exhaustive inventory:

| Order | Purpose | Representative names, in relative order |
| --- | --- | --- |
| 1 | Action and intent | `op`, `action`, `command`, `query`, `queries`, `subject`, `description`, `agent`, `subagent_type`, `task`, `workflow` |
| 2 | Targets and identity | `paths`, `path`, `target`, `targets`, `url`, `urls`, `scope`, `files`, `symbol`, `symbols`, `ids`, `note_ids` |
| 3 | Selection and ranges | `pattern`, `include`, `globs`, `lang`, `filter`, `status`, `category`, `startLine`, `endLine`, `offset`, `limit`, `topK` |
| 4 | Modes and auxiliary settings | `mode`, `sections`, `provider`, `model`, timeouts, `wait`, `background`, `includeTests`, budgets and output/control settings |
| 5 | Unknown fields | Locale-independent, case-sensitive JavaScript string comparison (UTF-16 code-unit order) |
| 6 | Large content fields | `content`, `edits`, `code`, `input`, `messages`, `prompt`, `newString`, `oldString`, `appendContent`, `rewrite`, `oldText`, `newText` |

Matching is exact and case-sensitive. Unknown fields rank after known operational settings but before the content tail. There is no separate field-count limit; the total text budget limits the visible ordered prefix. A supplied key is not reprioritized by its value or tool schema.

Render as `[key=value, key=value]`. Omit the entire block when no parameters remain. Identifier-like keys (`[A-Za-z_$][A-Za-z0-9_$]*`) are bare; other keys use JSON quoting.

## 3. Values, budgets, masking and sanitization

- `VALUE_TEXT_LIMIT = 256` caps each displayed value, including a whole array/object, primary description, parameter label and tool-name preview, in **Unicode graphemes**. Quotes, JSON escapes, container delimiters and abbreviation `…` count toward the value budget. These constants live in `src/rendering/text/summary-args.ts`; they are not runtime settings.
- `SUMMARY_TEXT_LIMIT = 1024` caps the tool-name text plus its argument description, including spaces and parameter punctuation, before terminal wrapping. Prefix glyph/spinner, indentation, an outside separator and optional status indicators are not part of this budget. Retain a prefix of complete parameter previews; if the next field cannot fit, stop and append `…` inside the outer brackets. Do not read later field values or skip a large earlier field to display later small ones.
- Strings use JSON double quotes; numbers, booleans and null use JSON literals when they fit. Arrays and objects use compact JSON-shaped previews, retaining source order and nesting. Truncated containers retain delimiters and use a standalone `…` for an omitted suffix; an abbreviated preview is not necessarily valid JSON. When abbreviating, quoted strings retain their closing quote and never split an escape or a combining/emoji grapheme. Viewport wrapping is a separate step below.
- Preparation is bounded as well as output: read only a bounded grapheme prefix of each input string **before** control cleanup and JSON escaping, and recursively visit only the visible prefix of container values. Do not stringify a full large array/object or scan/sanitize a full large string and then slice its result. Raw-prefix limits may abbreviate a long input whose whitespace/control cleanup would otherwise produce a shorter value. Root key enumeration/sorting remains proportional to the supplied key count; this is not an O(1) or whole-host CPU guarantee.
- Remove terminal control sequences and invisible directional controls from displayed string prefixes; collapse whitespace to single spaces. Preserve Unicode joining marks needed by emoji and scripts. Nested strings use the same rules. Formatting never modifies the original argument object or its strings.
- Encountered cyclic graphs or scalar serialization failures use the visible quoted placeholder `"[unavailable]"` within the same budget. Exotic JavaScript objects are outside the JSON tool-input contract; omitted branches are not inspected just to validate them.
- Mask values of these exact top-level keys as `"<redacted>"` **before** value formatting: `password`, `passwd`, `api_key`, `apiKey`, `authorization`, `Authorization`, `access_token`, `refresh_token`, `secret`, `token`. Undefined values remain omitted. There is no payload hiding beyond the dedicated edit/write-path rule.
- Masking is not recursive and does not inspect URL credentials or free text. It is a presentation precaution, not a security boundary. Expanded bodies and model/session data remain complete and unredacted by this extension. Fields such as `maxTokens` are not matched by substring. Native cards, Bash output/commands, read/edit/write source bodies and user messages do not acquire these compact-text budgets.

**Known sanitization limitation:** the current implementation collapses whitespace before deleting bidi/invisible controls. Removing such a control can bring two previously separated spaces together: a string consisting of `a`, a space, U+202E, another space and `b` displays as `a  b`, not `a b`. Thus the single-space normalization requirement above is not fully met for these inputs. This is an implementation limitation, not an intentional preservation rule; tool/model/session data is unaffected.

An abbreviation ellipsis belongs to the call description and is independent of `SHOW_COMPLETION_MARKERS`: disabling pending/completion markers does not disable visible truncation indicators.

## 4. Colors and status

Use current theme roles at render time:

| Segment | Role |
| --- | --- |
| Leading spinner during execution; otherwise `→` for exact `read`, `←` for exact `edit`/`write`, `⚙` for every other compact tool; prefix spaces follow Output padding | `dim` |
| Tool-name preview | `toolTitle` |
| Primary pattern/object | `muted` |
| ` in ` connector | `dim` |
| Parameter block including punctuation | `dim` |
| Optional trailing pending/partial `…` | `muted` |
| Optional success `✓`, failure `✗` | `success`, `error` |
| Every segment of a completed failed summary, including its leading glyph, name, primary description, connector and parameters | `error` (overrides the ordinary roles above) |

A completed result with `isError` marks a summary failed, as does a [confirmed default AFT rollback](edit-card-spec.md#metadata-and-scope). An interim result does not.
Compact summaries never append result or error body text, not even a first-line preview.
Read can append a verified [output-limit warning](read-card-spec.md#read-output-limitations) or a muted [`[empty file]` suffix](read-card-spec.md#confirmed-empty-files).
The empty-file summary is unframed and does not expand.
Other supported completed summaries use their eligible detail view; failed read/write/edit calls use the [expanded error panel](read-card-spec.md#expanded-file-errors), without proposed file contents.
Ordinary tools delegate to native.
Result bodies, metadata, model context and session data are unchanged.

The source constant `SHOW_COMPLETION_MARKERS = false` in `src/presentation/tool-summary-presenter.ts` disables the generic pending/partial `…`, success `✓`, and failure `✗` markers.
Its code remains available: changing this one constant to `true` restores them, without restoring error-body previews.
The leading execution spinner and result-specific warnings and suffixes do not depend on this constant.
A hidden marker adds no separator space and occupies no layout column.
There is no runtime setting or command for this source-level policy.

After Pi marks actual execution as started, a visible compact call uses a one-column Braille spinner (`⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏`) in place of its leading tool glyph. Argument streaming before execution does not animate. Partial results, including partial errors, keep the spinner; a final result immediately restores `→`/`←`/`⚙`, with the complete-summary error color on failure. A pending or partial file owner uses this same summary spinner while its bounded details are shown; final success/error and native renderer paths do not animate. Successful expanded read and Bash/edit/write cards do not acquire the spinner. See the [animation lifetime and cached-work contract](render-cache-spec.md#execution-spinner).

## 5. Wrapping and indentation

- Build the bounded logical description and optional status, then wrap to the actual terminal viewport before applying colors. Preserve ordinary space and CJK boundaries. Within the named-parameter block, standalone comma graphemes remain additional soft break points immediately after the comma: this covers JSON array/object separators and comma-separated string values such as `drop="3,4,5,8,9,10"`. A comma plus a combining mark is not split. No spaces, hyphens or other source characters are inserted into values, and wrapping never introduces further truncation or field omission.
- Primary descriptions and parameters, with or without commas, use the [shared fragment-placement and preferred-cut rules](rendering.md#shared-fragment-wrapping). Fitting fragments move intact; oversized fragments fill the current remainder, with the common bounded separator preference. No path/URL grammar or suffix rebalancing is introduced.
- Width is measured in terminal columns; search distance is measured in whole Unicode graphemes. Never split a combining/emoji grapheme. Inside JSON-quoted text, boundaries within serialized escapes (`\\`, `\"`, `\uXXXX`, etc.) are not preferred cuts; a cut after the complete escape may qualify. If no safe preferred separator is available, the necessary hard cut can still bisect a displayed escape: this changes only row layout, never the logical preview or submitted value. The string adapter segments/measures its bounded text once and the shared algorithm traverses those units with bounded lookback; retained warm layouts do not repeat this work.
- JSON lexical recognition and grapheme boundaries are independent. A quote may share a grapheme with a following combining mark or preceding Unicode Prepend character. Inspect every code unit for quote/escape state, while permitting preferred cuts only after complete standalone separator graphemes. Inspecting only a grapheme's first code unit can miss a quote and mistakenly prefer a cut inside a later escape.
- File/read headings share fragment wrapping, but not summary formatting, JSON rules, budgets or indentation. Native renderers, the input editor, user messages and source/diff card bodies keep their own wrapping rules.
- Use Pi's Output padding P (0 or 1, default 1) for the exterior margins. Reserve P blank terminal columns at the right edge before wrapping: the effective summary viewport is `width - P` and the text budget after the prefix/continuation indent is `width - 2P - 2`. At P=0 the glyph starts at the left edge and full rows may reach the right edge. Do not add padding to argument values or reduce the width passed to native renderers. Short rows may leave more space.
- At normal widths with default P=1, the first row begins ` → ` for the exact, case-sensitive tool name `read`, ` ← ` for exact `edit`/`write`; every other compact tool begins ` ⚙ ` (literal U+2699 without an emoji variation selector). During actual execution the glyph position instead contains a one-column spinner frame. The prefix is P spaces, the glyph, and one separating space: P+2 columns using the same `dim` role, overridden by `error` for completed failures. Native tool representations and the separate Bash-card prompt are unchanged. Tool-name text starts at zero-based column P+2 (3 at default P=1, 2 at P=0). Every continuation row has exactly P+2 spaces of indentation, aligned with the tool name, **not** with the parameter block or its opening bracket.
- A visible pending indicator (or a completion badge when explicitly enabled in source) is at the end of the final content row and may itself wrap onto a continuation row. With status markers disabled, both pending and completed rows end at the call description, without trailing separator spaces. Brackets/quotes are retained across rows because content is wrapped rather than cut.
- When width is below 2P+4 (1–5 at default P=1, 1–3 at P=0), show only the spinner during actual execution; otherwise show the tool glyph (`→` for `read`, `←` for `edit`/`write`, otherwise `⚙`) when status markers are disabled. With markers enabled, use `…` before execution starts or `✓`/`✗` on completion; an executing spinner still takes precedence because there is no room for both leading and trailing indicators. The completed glyph uses `dim` normally and `error` on failure; enabled completion badges replace it with `✓`/`✗`. The glyph-only row does not select a saved-data decoder: the tool name determines its arrow, and no argument text is shown. These widths cannot reliably fit the full prefix, a wide grapheme, and the requested margins. At P=1, widths 3–5 keep both one-column exterior margins, width 2 keeps only the right margin, and width 1 keeps the visible indicator/glyph without margins. P=0 adds no exterior spaces. Width zero renders no rows. No general maximum row count is introduced.
- Input newlines do not create arbitrary blank rows; only renderer wrapping produces content rows. Layout is computed from plain logical text before colors are applied to source spans; this avoids Pi 1.0.0's colored-whitespace wrapping defect. Styling is preserved across breaks, with no card background.

## 6. Separation and visibility

A content row is a row belonging to the tool visualization, excluding an extension-added leading separator.

- Consecutive single-row compact calls have no separator.
- A compact call following a multiline compact call has exactly one blank row before it. A multiline call following a single-row call does not acquire a separator merely because it is multiline.
- Hidden/zero-row components are skipped when finding the previous visible component.
- Existing separation from ordinary text and native cards is retained. Native cards keep their original rendering; when a native tool renderer lacks a leading separator after a multiline tool, add one without duplicating an existing leading blank row.
- Add separators before the following visible tool, not after the preceding tool. No trailing spacer is added to the last call.
- Recompute wrapping and separation at current width, Output padding and expansion/visibility state. Do not count a single-row call plus its leading separator as multiline.

## 7. Input and native delegation

A fullscreen primary click on **any content row** of an expandable completed compact call expands that call. [Terminal Hashline summaries](#hashline-result-summaries) and [unavailable outcomes](edit-card-spec.md#hashline-file-outcomes) have no expanded view. Separator rows, pending/partial updates and wheel events do not trigger expansion. Read additionally rejects toggles during active text selection and opens its [owned full presentation](read-card-spec.md); ordinary expanded tools keep native delegation. Coordinates forwarded to native handlers account for any added separator. Ctrl+O, collapse, reload, enable/disable and history reconstruction continue to use Pi's existing mechanisms.

Custom rows and neighbor metadata follow the [component-owned render-cache contract](render-cache-spec.md). Unchanged UI frames reuse formatting/wrapping; width/Output-padding/state/theme changes rebuild affected content without a multi-width history. Visibility remains native-authoritative, including the verified stock-edit fast path described in [architecture](host-integration.md#native-visibility).

## Internal execution: arguments to retained rows

`src/index.ts` retains the public `describeArgs` export, routed through `src/tool-adapters/summary.ts`; that wrapper captures the call, asks the selected producer reader for `summaryArgs()`, then delegates field formatting to `src/rendering/text/summary-args.ts`. The live summary presenter follows the same selection boundary before laying out and painting rows. These are separate passes:

1. `summaryName` selects/sanitizes the name prefix. `argumentParts` subtracts it from the shared description budget, then chooses the primary pattern/location and remaining fields under the rules above. The current Pi file reader preserves the exact edit/write `path` short form before unrelated payload fields are read; producer readers may supply an already selected field view.
2. Top-level keys are ranked once. Nested `jsonPreview` enumerates candidate keys without fetching values after the remaining output budget is exhausted. Before reading a value it reserves delimiters, separators and an omission suffix; arrays and objects therefore stay recognizable when abbreviated. Top-level key enumeration/sorting still depends on the number of keys: bounded preview output is not an O(1) claim about arbitrary input objects.
3. A string's bounded raw grapheme prefix is sanitized, serialized once, then the escaped serialization is partitioned at **source-grapheme** boundaries. This retains quoted/escaped structure without serializing an unbounded string. Cycles and failures within value conversion become the bounded `[unavailable]` representation. Secret masking applies only to the declared exact top-level keys, not a recursive security scrub.
4. `summaryRows` creates plain segments with semantic color roles and UTF-16 start/end spans. The optional status is another segment, separate from the leading glyph/indentation.
5. `wrapText` in `src/rendering/text/text-wrap.ts` prepares units with space/CJK/parameter-comma boundaries while tracking JSON quote/escape syntax at code-unit granularity. Its shared `wrapUnits` kernel owns fragment placement and bounded preferred cuts. Prepared file headings invoke that same kernel over existing measurements, not the summary string formatter.
6. Preserve the summary's historical `trimEnd()` cleanup after wrapping, even for a trailing space inside a Unicode Prepend grapheme; this summary-only formatting does not broaden shared whitespace classification or discard a heading's combining marks. Each resulting row must be a substring found at or after the preceding row's source position. Span intersections restore its colors; completed failure overrides every span to `error`. No ANSI wrapper decides where plain text breaks. This ordering avoids the supported Pi 1.0 colored-whitespace wrapper defect rather than trying to repair already-wrapped colored rows.
7. The component retains those rows plus first-prefix offsets. Animation replaces only the prepared first-row prefix, and transcript separation is composed outside the body. Neither operation rebuilds the argument description. A changed native argument/result/width/theme/padding invalidates the appropriate latest layout through the [shared rendering path](rendering.md#latest-layout-identities).

The preview budget, semantic color spans, terminal-width layout and animation state are thus different representations. Compact summaries do not share the full-source parser or a file-card body cache.

## 8. Representative logical summaries

These examples omit colors, prefix and status; terminal wrapping is viewport-dependent.

```text
read src/app.ts [offset=5, limit=10]
grep "needle" in src [include="*.ts"]
aft_search [query="where is authentication handled", includeTests=true]
aft_outline [target=["src","tests"]]
aft_zoom src/app.ts [symbols=["render","update"], callgraph=true]
aft_callgraph src/app.ts [op="callers", symbol="render", depth=2]
ast_grep_search "$X($$$)" [paths=["src"], lang="typescript"]
custom [query="find this", paths=["src","tests"]]
aft_inspect src [sections="diagnostics"]
aft_inspect [scope=["src/index.ts","tests/unit.test.ts"], sections="diagnostics"]
custom "needle" [query="find this", path=[], target=""]
TaskCreate [subject="Investigate rendering", description="Check native visibility"]
TaskList
Agent [description="Review rendering", subagent_type="reviewer", prompt="Inspect current source"]
ctx_memory [action="write", category="CONSTRAINTS", content="Durable project fact"]
edit src/app.ts
edit [oldText="before", newText="after"]
write src/app.ts
write [content="export const result = 1;"]
custom [query="find this", limit=0, api_key="<redacted>", enabled=false]
```

Generic formatting is shared by all tools, except the exact `edit`/`write` path-only rule. Native card policy is a separate choice; these formatting rules also apply when a normally native tool is explicitly forced compact.

## Related contracts

[Retained layouts and animation](render-cache-spec.md) define reuse and spinner scheduling. [Card validation](testing/frames.md) covers native-data preservation, delegation and physical-terminal behavior.
