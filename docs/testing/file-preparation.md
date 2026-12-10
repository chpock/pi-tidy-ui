# File preparation, views and funding

[Testing](../testing.md) · [Choose a subsystem](coverage.md)

## Extension entry SDK suites

- `syntax-entry-lifetime.test.ts` covers application startup, settings, diagnostics and shutdown.
  It includes terminal stop and resume, even when the test observes card preparation or rows.
- `syntax-entry-file-presentation.test.ts` checks what a file card displays and whether it uses
  pi-tidy-ui or Pi's renderer.
- `syntax-entry-preparation.test.ts` checks when work starts, how often it runs, and which data
  remains available after an input change or a funding refusal.

The old `syntax-entry.test.ts` selector is no longer valid.
Run all three suites to cover the original scenarios:

```sh
node scripts/test/run.mjs --inputs /absolute/path/to/prepared/inputs.json \
  --suite groups --files syntax-entry-lifetime.test.ts,syntax-entry-file-presentation.test.ts,syntax-entry-preparation.test.ts
```

## Coordinates, construction and lifetime

The nested group/card scaling controls in `card-layout.test.ts` instrument the actual private
publication instance reached through the execution root, not an unused method installed on its
facade. They verify that the observed method exists and require positive outer-entry/exit member
validation before enforcing the original linear bounds; a detached counter cannot turn the
upper-bound check into a vacuous pass.

The ready-style enumeration control in `tests/product/syntax/publication/occipital-group-presentation.test.ts`
counts actual ordered key-set traversal around a successful published-group visit: one membership
check precedes styles and one validates the final outer borrow. It complements the existing
reentrant invalidation and last-holder release checks; unchanged RPC/measurement counters alone
cannot detect an extra full membership scan.

A separate STYLE preparation control counts current source lookups before the palette callback:
one per sealed member, with no new request or publication. It also rejects a same-size reorder
without resealing before invoking that callback.

The strict compiler also checks an uninvoked scene-policy consumer: it may inspect numeric rows
and counts, but cannot access cleanup receipts, measurement owners, layout disposal or unfunded
row mutation. Four `@ts-expect-error` uses make accidentally widened authority fail compilation
without executing those operations.

Card-construction lifetime controls fail a later service read with a distinct live append target
and verify actual append commit/abandon, not just increased budget usage. Pre-adoption replacement
preserves the nested FILE winner; the post-adoption SDK control reads the intermediate Bash text
during palette funding and checks that the outer descriptor stays paid after the nested winner
until the callback unwinds.

A second control checks the predecessor's paid paint at a real compile grant. A diagnostic-only
update on a supported FILE preserves the source measurement, source ranges and colors, invalidates
the old diagnostic measurement, and requests no descriptor grant. A service change on an
unsupported Edit still requests its descriptor before decoding.

A successful reminder-only Bash transition reuses command and output measurements but changes the
scene identity and reminder cell ink.

Full→preview refusal is checked with no funding capability, a declined descriptor grant before
decoding, and a refused measurement after one real decode. All three end the old presentation but
preserve the pending request's actual job count and transient bytes; the geometry ledger's
outstanding bytes are a different quantity.

A companion removal test keeps a peer live, checks the same credit through withdrawal, and
requires release on actual settlement. Duplicate discard/removal during a scoped visit leaves
descriptor and paint pins valid inside the callback, then returns false or propagates that same
callback error and leaves only the peer's resources.

Palette and compile funding refusals separately preserve the actual prior terminal mode and role
bytes until a later successful replacement. Two live cards may retain different effective palettes
under the same selection failure; subsequent warmed reads do not repeat asset reads, bindings,
classification or native requests.

A cold fully paid FILE also proves the no-consumer finalization route: collect its consumer and
specific logical/measurement objects while its host component, actual work registration and credit
remain, then collect the host component and require exact peer-only accounting after real
unregistration.

A separate FILE with six fragments exercises reentry at the second post-request diagnostic:
uninterrupted preparation reaches all slots; pause preserves the first two admitted requests,
replacement keeps the winning incarnation, and removal unregisters it. No abandoned traversal
submits a third request or reports successful preparation.

Expanded-error controls in `tests/product/syntax/entry/syntax-entry-preparation.test.ts` separately count
saved-source reads and segmentation of a known body: cold preparation must perform both, while
unchanged and resized visits perform neither. They verify unchanged retained detail credit across
widths, zero outstanding grants and immediate release on removal while the component remains
strongly held.

The host-update controls reuse real SDK argument/result objects: a visible pending-input edit must
update details, a hidden-only pending suffix must reuse its measurement without another grant, and
a changed saved error must replace the old text. A partial-to-final-error transition must discard
the bounded pending proposal and show only the saved error. These controls call the actual update
methods; object identity is not immutable-content proof.

File preparation controls compare independent exact segment ordinals and UTF-16/UTF-8 row
coordinates with useful SOURCE demand order. They cover old-side-before-next ordering, gaps,
nonconsecutive positions, empty positioned rows, supplementary Unicode, tabs, side-specific
shebangs and hidden display context.

Cold coordinates must not start classification; repeated useful visits must not repeat work.
`syntax-sources.test.ts` separately counts UTF-8 encoding at the useful join boundary: grouping
and joining need no display byte-coordinate computation. The Edit/Write configured-context
controls apply a configured `cards/file-display.ts` projection to a normally prepared full logical
view.

They retain counts 0/1/6, available-source bounds, changed rows and write classification before
context omission; they do not claim a complete alternate-build heading or physical-terminal check.

`tests/fixtures/presentation/source-policy-variant.ts` supports those contexts and the documented
completion-marker reversal as bounded source-policy variants, not runtime settings or
private-export injection. Its TypeScript AST transform requires exactly one module-level constant
with the shipped primitive value, replaces only that initializer, and relocates literal static
imports against the original module URL.

Formatting, quote style and type annotations are not policy identities. Dynamic loads and
`import.meta` resources fail closed rather than resolving against the temporary directory. The
completion-marker case in `tests/product/summaries/summary-presentation.test.ts` supplies the
configured summary class to the existing view consumer with real producer, policy, routing,
preparation, session, cache and spinner collaborators; unavailable card/source/native-body paths
throw.

It retains success/error, hidden error bodies, pending, narrow output and spinner precedence
without copying the extension entry or manifest. Its shipped-policy positive control and final
cache/spinner cleanup are separate assertions. This is a presentation-consumer check, not an
alternate default-factory/full-package/physical-CLI build; ordinary SDK/factory and CLI coverage
remains separate.

The metadata-only file-height reference used by Edit/Write/layout checks lives in
`tests/fixtures/presentation/file-card-reference.ts`, not a production export. It retains a comparison against
the live prepared-layout path without introducing another runtime measurement owner.

## Cold preparation and shared deferred work

The presentation-construction control in `tests/product/syntax/cards/syntax-local-observation.test.ts`
uses a locally typed optional observer with the real `installTidyUi` boundary and actual SDK tool
components. Its primitive `session`, `observation` and `plan` events report only construction of
new presentation-seam objects, not render calls, existing producer snapshots, RenderCache entries
or process RSS.

Require a cold per-owner session event, then no further construction events across identical
direct/document renders, mouse hit-testing and predecessor spacing. Removal must immediately
release accounted rows while the component remains held; after removal and an argument-currentness
change, superseded rows must not return.

This seam-specific check does not claim zero total allocations.
`tests/product/syntax/cards/tool-presentation-routing.test.ts` separately checks intent
priority/zero-width routing, purpose-specific stock-read visibility bypass, foreign self-shell
visibility, and inactive/native-renderer ownership paths against the real policy and routing
classes.

Ordinary non-self shells must bypass the original-renderer body probe for Bash, compact and file
visibility, while unknown self shells remain current-width observations. The compact-summary
render call still checks actual native visibility even for a deferred stock-read pair: stock
callback identity alone does not establish the default shell.

File visibility and read preparation keep their separate existing bypasses. A compatible-component
off/on control also checks current result/image selection after an in-place native update; it is
not evidence that the stock SDK normally reuses result objects.

`tests/product/layout/file-details.test.ts` exercises the presentation-owned detail store with the
actual numeric budget: prepare-only producer reads, identity-qualified synchronous borrows, equal
bounded-text adoption, explicit refresh, denied-result visibility and retry, raw-unit construction
peaks, two-pass saved-source materialization, exact narrow wide-glyph replacement and
combining-mark/tab projection, temporary reflow release, fault refunds and delayed finalization
without strong component/input/producer retention.

Its uninvoked compiler consumer rejects payload, measurement, receipt, grant and mutation
authority on the render view. The dependency guard admits explicit terminal text/color utilities
and canonical mouse-event/result value types rather than maintaining an incomplete list of
forbidden UI classes; it also follows literal `require()` edges.

Additional generic display utilities need an explicit allowed binding, not a whole-package
exception. Reverse-edge controls include the concrete appearance converter for type-only, value
and mixed imports.

- `syntax-entry-preparation.test.ts` includes render-stack witnesses for cold/refused read, write and edit
  admission, predecessor `fileMeasure`, and already-applied owned-palette mode drift.
  `CardSources.updateDisplay` must remain outside render/fileMeasure; a deferred drain rereads
  current owner, attachment, hide, expansion, width, native visibility and mode.

  Pending is not reported as refused. A first settled refusal may request its ordinary owner-local
  status frame, but unchanged refusal must not create a frame loop or invalidate/re-admit a warm
  unrelated sibling. Restoring funding must recover the same expanded body without toggling or
  replacing saved data. Warm and width-only visits must not repeat display preparation.

  Valid data with refused preparation stays in pi-tidy-ui's view and can recover at the same
  expansion. In contrast, `syntax-entry-file-presentation.test.ts` checks that an accepted full
  view with unsupported saved metadata delegates to Pi's existing renderer.

- The real SDK host controls deny initial palette acquisition and compiled-paint grants separately
  after logical file admission, under Native Off and an external palette owner. Keep the accepted
  measurements and actual logical-display/charge identities at the same input revision, reject
  duplicate descriptor-construction grants during paint-only recovery, and check expanded read
  plus supported write/edit previews.

  Also grant the missing palette while continuing to deny compiled paint before final recovery.
  Repeat ordinary render/drain cycles to prove no refusal-driven frame loop; recovery followed by
  geometry refusal must not rearm that notification. Check same-source palette replacement under
  descriptor-construction pressure separately.

  Public `Container.removeChild()` followed by a retained Bash component's render must return
  complete native rows without disabling the live adapter, requesting a failure frame, or
  disturbing a mounted owned sibling. A read-result replacement while initial paint remains
  refused must be admitted as current input, not mistaken for a retry of the previous accepted
  result; recovery must show the new saved text without stock callbacks or another
  descriptor-construction grant.

  A callback observer must follow the tool's current lazy call/result leaves across
  `updateResult`, rather than keep retired leaf instances; calibrate it with a real native render
  of that same replacement generation after the owned zero-work assertions. A Bash
  replacement-refusal control must retain a genuinely accepted old display while requiring the
  latest compact arguments, not stale prepared rows; saved result text stays intact and ordinary
  recovery must restore the complete latest command/result.

## Preview, error detail and mouse ownership

File-preview controls compare the selected body with the corresponding first ten visual rows of
the full card, including context, gutter width, split at 121 columns, and long wrapped rows.
Cleanup controls use explicit expected text for SGR, CSI, OSC, DCS, SOS and string terminators,
including a literal backslash alongside the original CSI-plus-terminator regression.

They compare full and resumed preview output and exercise the exact CI Node versions when changing
terminal-control rules. Physical replay also checks sanitized rows and exact native source
payloads without editing the saved session. Numbered/unified validation uses the saved envelope,
so a malformed suffix cannot certify a matching prefix.

Separate counters distinguish structural reads, source preparation and glyph measurement. A longer
hidden suffix must not increase those measurements or the rendered rows; a resize with more
visible text extends only the needed measurement. The existing pending excerpt limits are
unchanged.

`file-preview-shebang.test.ts` checks original-row hints, independent old/next provenance,
control-decorated envelope rejection and physical rows inside multiline terminal sequences. The
native and shared shebang replay tests verify original hint selection, admission outcomes,
physical color and unchanged session bytes.

The minified Edit replay checks the 120/121 boundary on actual terminal rows in both terminal
modes. The standalone Follow Pi replay starts with a restored split edit containing one long,
control-decorated Unicode line. Before expansion, it requires a native STYLE request and checks an
actual syntax foreground cell on each side against the returned style expression and Pi palette.

The old source remains bounded and is submitted as a finite request. A real resume and `/reload`
in both terminal modes leave zero parser continuations for saved file previews. Widening sends
exactly one finite SOURCE request for the wider old-side excerpt; the short new side adds none,
and settled frames add no work.

Expanding and collapsing a saved diff must never open or append a parser stream. Retention tests
cover atomic publication of groups with one or two nonfinal members, unchanged parser progress,
and refusal of a stale group or a subset. The same-object update control checks that a hidden late
deletion still changes the view mode and gutter without measuring that hidden row. Use the
live/replay checks for actual traffic and session preservation, not timing claims.

A final error body enumerates all saved source fragments to estimate construction scratch before
cleaning/joining: 4 KiB fixed, six bytes per logical UTF-16 unit for three construction copies,
and 64 bytes per source part. Unlike pending excerpts, final-error sources have no shared
8,192-unit/ten-row truncation; the separately retained joined text is charged at two bytes per
UTF-16 unit plus its storage header.

If funding is refused, do not join or retain a partial body. No row descriptors are built from
physical newlines, so admission neither scans nor charges per line. Temporary parts are cleared
and unused construction credit refunded before ordinary `measure()` grants fund numeric geometry.
Focused controls reject the old 512-byte-per-unit estimate and prove a newline-heavy but short
body remains admissible.

Full preparation/measurement refusal retains the owned limitation path without stock
materialization, same-mode recovery retries ordinarily, and unsupported full metadata still
delegates to native. Spacing measures the same bounded/native fallback layout as rendering,
including its actual height.

The two-adapter mouse control verifies that a non-owning outer wrapper delegates the original
event without rendering through another adapter or creating useful file demand. The saved-write
CLI shape control also renders an unsupported-metadata service row in Pi's regular TUI at 24
columns with Output padding 1, checks every returned row against the physical width and completes
a capture without a host overflow failure.

This physical boundary complements the layout matrix's widths 1/2/24/60/100 and padding 0/1/2
controls.

## Production preparation receipts

The opt-in edit fixture records producer `card_preparation` receipts from the optional runtime
hook. `updated` identifies the actual accepted source input; `prepared` follows the real
preparation and paint application attempts. The fixture matches these opaque update IDs, not
private card state, text colors or elapsed quiet time; a fresh fixture epoch prevents pre-reload
completions from acknowledging a newly loaded module graph.

Pi reference preparation requires zero refused source admissions, successful Pi outcomes,
successful paint application and a nonzero paint publication; native `waiting`, retained older
neutral paint and a partially admitted source collection are not such completion. Replacing the
selected input fails rather than silently following the replacement.

Source-ineligible error summaries are not classification targets. The edit CLI's completed
custom-card captures select all five source-bearing successes explicitly, while pending, native,
expanded and failed-summary controls retain their distinct meanings. `capturePrepared` has one
12-second watchdog spanning the input fence, producer completion, dump, selected physical snapshot
and persistence, with a warning on successful completion after one second.

Its bounded numeric stage chronology is saved beside each capture and printed on failure; the
opt-in fixture keeps ordinary extension journals directly in that terminal's `logs/` evidence
directory. These files remain local, not CI uploads. Unit controls cover prior completions,
multiple selected cards, replacement, refused paint application and one watchdog budget across
stages.

The real `preparation-signal.cli.test.mjs` control holds actual `continueWork`/`resumePreparation`
continuations without resetting scheduler flags or inventing completion, then releases their
originals once. It requires that release event before either dump or physical selection, and
checks complete panel placement, syntax color, one selected capture and unchanged traffic/session
bytes in both terminal modes.

File reveal controls hold real SDK source and style work separately, verify that both diff sides
are required, and advance a controlled deadline through 149 and 150 ms. Observe the previous view,
requested view, native request and body-build counts separately. The physical timeout control
watches synchronized Pi output without forcing a frame, then releases a held Occipital reply to
check actual token ink on live Write and a saved-session click. Replay must not call the model or
tools or alter session bytes.
