# Settings, preferences and preview

[Testing](../testing.md) · [Choose a subsystem](coverage.md)

## Preference ownership

The SDK menu driver listens to the popup's render requests and checks its current state.
Wait for the popup to mount and for the action to leave its busy state; a missing status line is not completion.
Closing the popup ends this observation. Tests that hold an outgoing session's action must still release
and check the action separately.

Syntax composition has a static choice/provider dependency boundary and a compile-only consumer
that rejects settings publication capabilities in client and runtime options. The GC cache-probe's
native-option callback has an explicit return type, exposing extra literal properties that
callback-return assignability would otherwise accept.

The dependency controls exercise aliases, mixed/type-only imports, re-exports and literal
dynamic/require routes; application preference coordination remains outside this syntax boundary.
Reverse controls require the actual preference policy to consume pure choice/outcome models and
the existing persistence boundary, never native, source or application implementation owners.

Store policy tests call the real application preference owner, while native tests receive decided
choice data or its actual application-started Promise. Palette-input and menu asset tests observe
real provider/source/asset work, not disconnected store counters; actual initial settings reads
and confirmations are measured through application-owner/default-factory controls.

Passive client completion includes such an already-running input even before explicit preparation,
without starting its provider, reading settings or replacing producer identity with a synthetic
immediate result.

Preference-lifetime controls distinguish the requested native preference from actual client
activation: a detached enablement or a no-op transition keeps a pending theme save, while later
active-presentation attachment retires it at actual activation. Separate controls verify that
saved-choice application, preview and temporary terminal suspension do not cancel a confirmed save
or let its late result overwrite the current preview.

These cases observe request signals, submitted pairs and provider counts, not elapsed time. A
real-GC control keeps both the factory preference owner and native client live without a pending
save: the active native-incarnation scope must survive collection, but actual native disposal must
make that retired scope collectible.

Entry controls additionally observe switch admission before the actual native cleanup call, keep
theme and session-switch cancellation scopes separate across popup replacement, require one
bounded live-startup settings-health notice, and retain a failed live theme only until a later
validated shared publication replaces it.

## Menu actions and currentness

Menu action-currentness controls publish changed shared-switch and root family/variant values
after a native list frame but before confirmation. They require activation to use the current
preference rather than an action value captured during row projection; switching to Follow Pi must
make a previously enabled variant row inert without another frame.

Opposite external/preview variants are checked in both directions: confirmation keeps the picker
visit's complete pair, while cancellation restores the latest confirmed pair, without another list
frame between publication and input. Separate native-gesture controls retain the accepted original
press identity and reject disabled-origin release even after an external confirmation enables that
row.

A search-reset control removes the active family filter and requires preview of the newly revealed
first row before another native list frame; a preview must not resolve only against the previous
filtered rows or submit a save.

Fixed-menu contracts have one application data owner, not an overlay declaration or forwarding
export. Their dependency controls admit canonical data and named pure display helpers without
granting the helpers' journal, persistence or UI implementations. Positive and negative cases
cover aliases, mixed/type-only imports, import types, re-exports and dynamic/require loads;
importing a safe helper must not authorize another value from its implementation module.

Compile-only consumers also reject rows without intents, captured switch values, callbacks,
unknown pages and unrecognized maintenance commands. Direct pure-model checks cover stable
per-page identities, current switch/root-variant resolution versus picker-visit variants,
appearance/color status branches and cached-preview precedence.

Cache projection checks preserve separate layout/footer/process counts, exact visible bytes and
cache-activity totals at wide and narrow widths without mutating the supplied snapshot.

Direct action-policy checks cover admission, scoped theme receipts, eligibility messages,
unchanged switch delegation, eager clear receipts, operational exceptions and
successful-versus-failed retry precedence across an awaited epoch change. Their uninvoked compiler
consumer rejects settings/native-scope authority, mutable writers, abort control and asynchronous
clear receipts.

The action-policy dependency rule is separate from pure menu data: named diagnostic emission and
canonical retired data are allowed, but concrete settings, native, host, presentation and journal
implementations are not, through static, type-only, re-export, dynamic or require imports.

Actual-factory currentness controls also invoke the real menu before any session-start event and
after shutdown. The initial persistent native switch must save once with a live signal without
constructing syntax; shutdown aborts that same signal. A post-shutdown popup still mounts under
the existing generation-only command admission, but persistent/local/reapply actions return the
closed-runtime message with zero new saves, widget installation, notices or native acquisition.

A later genuine start must still install normally. This preserves the distinction between
generation equality and a live action/save scope, not a promise that ordinary Pi dispatches a
command after shutdown. The currentness owner's dependency rule admits only the existing
`PreferenceScope` type, with no runtime imports or access to UI/preferences/diagnostic/native
implementations.

Entry guards reject abort ownership and new-scope forwarding. A bounded local-default-callable
check rejects directly declared mutable numeric-literal locals, guarding against a second
generation; it is not whole-program proof against differently represented or nested state.
Default-entry controls include renamed and anonymous declarations, arrows, local references and
export lists (including a string-named default), assertion wrappers and local alias chains.

An unrelated helper with the old entry name must not become the target. Immutable captured tokens
and the installer's existing independent diagnostic counters remain allowed. The compile-only
consumer rejects generation/signal mutation, controller access and service/context injection.
Direct owner tests cover initial/retired admission, generation-before-abort and
successor-after-abort, and returning a stale captured generation under a deliberately synchronous
abort-listener counterfactual. That last case checks the internal ordering contract, not observed
normal Pi dispatch.

Default-extension-factory action controls require the exact applied-but-unsaved theme message both
for a persistence failure and for native deactivation during a pending confirmation; deactivation
aborts the theme request without retiring the still-open application epoch. A separate
held-cleanup control observes settlement of the actual preference operation, not only the order of
write and cleanup calls.

Logging controls hold completion of real `SessionLogging` operations across a factory-driven
different-session start: snapshot must make no late status read of its captured writer, while
retry reads the current replacement exactly once. The fixture awaits each writer's actual
readiness before taking its baseline; a session-start return or a fixed count of event-loop turns
does not imply that asynchronous journal opening has finished.

Production startup remains nonblocking. These are primitive method-interaction observations, not
user-visible outcomes from the already-closed popup; no live writer or terminal graph enters a
failing assertion.

## Popup, selection and keybindings

Cover real popup keyboard/mouse/search, clipping, scroll visibility, confirmation, per-visit
rollback, late completion, persisted versus process-local switches and external-file changes
during an unconfirmed preview. On every page, Up at the first item and Down at the last item must
keep selection unchanged, including filtered and Back-only theme results.

Assert each repeated boundary key, not only the final state after a full cycle; preserve inward
movement, disabled-row skipping and preview/save counts. The real `menu-navigation.cli.test.mjs`
controls exercise both terminal modes, short-popup scrolling, full/filtered theme lists and
support navigation through native frame fences.

Selection helpers navigate both directions using visible row order and native-frame-fenced
progress instead of relying on wraparound or a scroll indicator that tiny popups can clip. Include
compact support at 100×4, selecting an offscreen earlier item after reaching the bottom even when
the scroll indicator is not visible.

Preserve invalid files/unrelated settings, serialized writes and same-setting last-writer
semantics; do not infer cross-process locking. Assert actual saved two-space pretty JSON and its
final newline, including nested unknown data and exact numeric tokens. Loading compact input must
not reformat it; the 64 KiB serialized-output boundary includes formatting whitespace, and an
oversized formatted replacement leaves the old file unchanged.

Owned-palette preview/rollback must exercise real manifest data, funded input and card rendering;
menu stubs alone are insufficient, and missing semantic styles still require the matching helper.
Opening status cannot enable a disabled provider, rewrite a session or produce model messages.

In both terminal modes, verify that the theme picker leaves one blank row between `Selected: …`
and search when no palette warning is present. The list has no description block, before or after
filtering. The footer divider follows a choice, the blank below Back, or the scroll indicator. In
the main menu, verify the physical 61-column Follow Pi frame in both modes, centering and
clamping, and one blank row before the list.

Verify that clicking the blank in fullscreen neither selects nor activates a choice. The selected
item has one short hint below the list, ellipsized on narrow terminals. On each diagnostic page,
verify a blank after the visible information block and the same single bottom hint row. Verify
success and failure replace that row without changing physical bounds, selection movement restores
the hint, and component checks distinguish success and error colors and reject a delayed result
after navigating away and back.

Check that a wrapped selected theme retains its blank row at 24×12 and a ten-row picker still
shows its palette warning and scroll indicator. The theme grouping PTY checks cover the blank
after search, both lines at the corresponding ends of the scrolled list and together when the
whole list fits, a filtered family and a Back-only result.

The PTY checks inspect both frame edges for two blank cells on each side of the lines. They also
verify the blank below Back, including when the list scrolls or only Back matches, without
displacing choices at exact fit. Fullscreen clicks on the decorative rows and scroll indicator do
not select or confirm.

Moving onto Back or filtering out all themes restores the confirmed choice without saving or
leaving the picker. Component tests cover the wheel and external confirmations before and while
Back is highlighted. The two-process CLI test also verifies that a confirmation in the other Pi
updates `Selected:` without moving the cursor off Back.

The component test covers a valid item press whose coordinates move onto a divider after native
list recentering, both for the same list and after replacement.

With an isolated Pi `keybindings.json`, verify that the navigation line shows remapped select and
cancel keys in regular and fullscreen Pi, including both the remapped cancel combination and the
complete paging cue at 24 columns on a paged diagnostics screen. Use those keys to open pages,
cancel a theme preview without saving, return to the parent page, and close the root.

Verify that the default Enter/Esc no longer perform those actions and that an alternate select
binding still works. Component tests cover unbound actions and bindings with control characters,
and verify that the narrow line keeps the select key alongside paging when cancel is unbound. They
also verify that Ctrl+C closes instead of going back, regardless of how its name is capitalized.
Changing bindings must not resize the popup.

On **Status & troubleshooting**, verify the physical blank after each of Appearance, Code
highlighting and Diagnostics in both terminal modes, including the blank directly above `Back`. At
the height that fits only the unspaced list, all choices stay visible; enlarging the popup
restores all three blanks.

Down skips the blanks, and clicking them in fullscreen does not change selection or run an action.
In **Diagnostic logs**, verify the same behavior for the blank between `Write state snapshot` and
`Back`. At the height that fits all choices without the blank, these two choices stay adjacent;
enlarging the popup restores the blank.

## Live status and cache pages

On **Status & troubleshooting**, a controlled clock proves one status check per second only while
that page is open. An unchanged state or a change confined to another page requests no frame.
Changes to the summary and to the Occipital switch value request a frame without applying
settings.

The support timer stops on navigation and close. In real regular and fullscreen Pi, apply a
controlled runtime recovery without terminal input or a frame fence and check the active and
historical counts, the recovered label, unchanged selection and no new model/tool activity. In the
SDK, hold back delivery of a real GC finalizer: repeated health reads must preserve the active
issue and total count until the callback marks it as owner removed.

**Diagnostic logs** uses the same once-per-second check, without a manual refresh choice or a
redraw for changes visible only on other pages. In real regular and fullscreen Pi, add exactly one
controlled journal record without terminal input or a frame fence. Verify the displayed
record/write counts and the journal entry, with unchanged selection and popup bounds.

Verify that `/name <name>` appears in the menu and survives `/reload` with recording Off. The SDK
counts Pi name lookups: none at startup, during polling or on redraw; one on each entry and each
name notification while the page is open. A delayed notification cannot override the current saved
name. Clearing the name clears the old label; inspecting the page does not enable capture.

In both terminal modes, use the physical rows to verify two blank cells between every submenu
arrow and the right border on the main and status pages, at their preferred and clamped widths. At
extreme widths check that a label character survives truncation and the submenu still opens even
when the arrow is hidden.

Measure the centered diagnostic frame and verify that widening and returning to the root restore
the respective preferred widths. Run/session IDs fit on one row at the preferred diagnostic width.
The short cache scope note also fits at 72 columns.
In **Diagnostic logs**, verify that an oversized home-relative path starts on the `Journal:` row and remains complete across rows at the preferred width and at 72 columns.
Expanding `~` against the test home must locate the actual journal.

Open **Display cache** and **Layout cache activity** directly from **Status & troubleshooting** in
both terminal modes. Verify both links stay visible at the height that fits the list without group
gaps, and that Back or the cancel key returns directly to troubleshooting. Check aligned tables,
counts and the layout total, narrow labeled values, paging in a short window and no raw JSON.

In fullscreen, use physical mouse targets for both links, Back and Clear. With a controlled clock,
count one read on each entry, one per elapsed second only while a cache page is open, and zero
extra reads on redraw, paging, leaving or general status refresh. Verify that equal samples do not
request another frame, and unavailable data can recover.

The tables start below the titles, with explanatory notes after the table rows. Clear reports how
many live layouts it released and preserves that count while the table updates, during paging and
across both pages of the same visit. Its message uses the existing hint row. Counters still prove
exact cold/warm deltas across clear, and a resize while the real replay popup is open changes the
displayed estimate without manual refresh.

Real traffic and replay tests read those counts and compare warm/cold deltas, including at 24
columns where a counter label may span multiple rows. Visible size sums allow only the combined
rounding error of the displayed values; formatting vectors cover unit boundaries and sub-KiB
values.

SDK accounting tests independently check exact byte sums and the internal group-by-kind fields
that the popup does not expose. Hold back a real GC finalizer to prove that reading statistics
leaves credit and counters unchanged; explicit reconciliation returns credit and a later finalizer
cannot double-count it.

Clear excludes the already-collected entry from its live-layout count. Cover an unowned footer, an
owned empty footer and an inactive or missing cache separately.

## Theme families and variants

Theme selection distinguishes the 32 TUI families from their 64 concrete palette assets. Check all
family/variant resolutions, including `one-dark`, and keep exact concrete palette/color
expectations at the card/asset boundary. The picker has Follow Pi, 32 families and Back. The
separate Dark/Light root control uses the public dim role under Follow Pi, stays visible, skips
keyboard/wheel navigation, rejects pointer/confirm activation and cannot retain focus when an
external change disables it.

Separate the 49 new menu choices from the 64 loadable pairs.
For each Dark-only family, verify that a Light visit previews and confirms Dark for a new choice,
but that the next unrestricted preview still uses Light if the first was not confirmed.
Check a saved legacy Light pair through load, rollback, external change and explicit switch to Dark.
Reject a stale attempt to toggle back to Light, including a pointer press spanning a state change.

Cover retained variants under Follow Pi, missing/unsupported values defaulting to Dark, known
concrete-ID aliases without suffix-based variant inference, untouched bytes on read/watch, strict
update patches, and one canonical split-key patch per confirmation. Variant-only external changes
must update remembered state even under Follow Pi.

Public client snapshots must also reflect variant-only previews for Pi and an owned family without
saving them. A local preview's family/variant pair must survive external updates until
confirmation or restore the latest confirmed pair on cancellation.

`tests/cli/settings/theme-variant.cli.test.mjs` exercises actual disabled colors and input,
canonical saving, legacy/default-Dark updates, reload and saved-session replay in both terminal
modes without new tool/model traffic or saved-data changes. Its physical Bash output cells must
match the selected concrete palette's `roles.output` foreground and background.

Its short fullscreen popup separately preserves an accepted enabled press when native recentering
moves the disabled row under the release coordinates. A separate real-PTY case holds a disabled
press across an external family confirmation, requires the release to leave both the variant and
exact external file bytes unchanged, and then confirms that a subsequent enabled keyboard action
works.

The component regression separately verifies a fresh enabled pointer press/click. Native frame
fences order the press and release without sleeps or synthetic rendering. Root-column controls
visit each physical visible row once, including ellipsized family/variant labels that share a
prefix.

The native syntax-menu variant control independently checks actual token colors against the
concrete bundled palettes, positive cold source measurements, zero additional SOURCE/STYLE and
segmentation on variant changes, warm-frame work counters and Light replay. Keep the
family-preview/cancel/confirm controls across distinct families in both modes; they are separate
from the confirmed root variant action.

Shared-service palette tests retain the same physical style/output assertions with family/variant
selected preferences and concrete effective palette IDs.
