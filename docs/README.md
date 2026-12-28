# Internal architecture and implementation

This manual explains **how pi-tidy-ui is built and why its boundaries work this way**. It covers the Pi extension and the independent Occipital daemon: normal execution, data representations, ownership/lifetimes, algorithms, failure paths, limits and recorded design reasons. The repository [README](../README.md) is the user-facing guide: [installation](../README.md#install), [tool and conversation features](../README.md#see-the-work-without-the-noise), [the ten-request cache chart](../README.md#read-the-cache-chart), [settings](../README.md#make-it-yours) and [compatibility](../README.md#compatibility-and-boundaries). Start there for everyday use; this manual supplies the exact contracts and implementation detail.

## Start here

1. [System architecture](architecture.md) — components, dependencies, principles, state lifetimes, fact/decision/release authority and one complete `write`-card walkthrough.
2. [Pi host integration](host-integration.md) — startup, borrowed hooks, presentation selection, semantic events, shared services and teardown.
3. [Rendering](rendering.md) — logical text, byte/scalar/grapheme/cell coordinates, measurement, layout, paint and retained rows.
4. [Highlighting pipeline](syntax-highlighting-spec.md) — how the extension prepares work, obtains semantic/style data and publishes coherent cards.

If you are interested in **Occipital as a daemon**, start directly with its [standalone overview](occipital/README.md), then [runtime](occipital/runtime.md) and [one request's lifecycle](occipital/requests-and-resources.md). Pi cards and menus are not prerequisites.

## Extension host and presentation

| Chapter | What it explains |
|---|---|
| [Host integration](host-integration.md) | Application composition versus concrete native binding owners, actual host capture, public API versus inspected shapes, routing/visibility, ordered restoration, renderer transfer, events, Git metadata and shutdown |
| [Rendering](rendering.md) | Component presentation/current routing, latest-layout owners, representation pipeline, renderer-owned measurement/reflow/scenes, shared painting and reuse/lifetime paths |
| [Tool producers and adapters](tool-adapters.md) | Producer-specific formats and summaries, per-call selection, deferred/funded decoding, source identity and isolated code/test scopes |
| [Shared frame](card-frame-spec.md) | Exact geometry, Output padding, narrow widths, generic versus measured framing, ANSI boundaries and hit regions |
| [Compact summaries](tool-summary-spec.md) | Field selection, bounded serialization, secret masking, wrapping/span recoloring and execution-prefix composition |
| [Bash cards](bash-card-spec.md) | Command/service/output/reminder decomposition, complete supplied text, previews and exact terminal-tail conventions |
| [Bash streaming](bash-streaming-contract.md) | Current text versus historical prefix colors, incomplete calls, frozen/restored sources and work authority |
| [Edit cards](edit-card-spec.md) | Hashline requests and file outcomes, grouped and partial cards, bounded diagnostics and diffs, unified/split layout, continuous syntax source and the recent-card window |
| [Write cards](write-card-spec.md) | Saved-metadata precedence, bounded previews versus selected full views, Created/Edited/Replaced/Wrote classification and reuse of the file pipeline |
| [Read cards](read-card-spec.md) | Compact-by-default saved results, explicit numbered source expansion, lazy stock callbacks, collapse release and host-owned opaque image blocks |
| [User and queued cards](user-queued-cards.md) | Native Markdown reframing versus full plain queue preparation, native traversal, geometric stripping and height-only selection |
| [Editor](editor.md) | Stock-instance projection, paired widths, sentinels, cursor/mouse coordinates, native activity and below-editor metadata |
| [Footer](footer-spec.md) | Semantic snapshots, usage/cache/context/title calculation, opaque producer-status packing and layout reuse |
| [Retained layouts and animation](render-cache-spec.md) | One latest component-owned body, presentation-owned pending/error details, weak accounting versus real storage, invalidation/removal and host-driven spinner fallback |

## Extension-side highlighting

| Chapter | What it explains |
|---|---|
| [Pipeline entry](syntax-highlighting-spec.md) | Surfaces, source/style/geometry/paint identities and lifecycle/reuse map |
| [Providers](syntax/providers.md) | Construction/activation, discovery, exact runtime acquisition, selected/effective/ready palette state, bounded recovery and intentional suspension |
| [Request adapters](syntax/requests.md) | Stdio/shared correlation, admission and decoding, caller wait versus physical settlement, failure origin and cleanup proof |
| [Work and execution](syntax/work.md) | Joint SOURCE/physical-job authority, private STYLE/publication ownership, Pi fallback coordinator, same-node weak chronological registry, weak publication borrows and consumer capabilities |
| [Storage](syntax/storage.md) | Numeric grants and shared charges, storage holders, Pi payload/ticket lifetime, ready-display stage/abort/commit, context arena, pressure and release receipts |
| [Prepared cards](syntax/prepared-cards.md) | Logical card models and canonical source segments, caller-owned deferred construction/append rollback, cold coordinates versus useful joining, render-facing values, coherent paint and accepted borrowed visits |
| [Shebang hints](syntax/shebang-hints.md) | Curated interpreter map, exact line-1 provenance, `env` subset, generic language selector, optional-path fallback, source identity and per-side diff painting |
| [Follow Pi](syntax/follow-pi.md) | Public Pi binding and semantic-rule tables, role-specific derived colors, provenance, contrast/quantization, font composition and rationale |
| [Palette ownership](syntax/palettes.md) | Common 48-slot classifier, family/variant resolution to bundled concrete palette data, funded input leases, 28 complete card roles and authored TUI diff surfaces |
| [TUI theme correspondence](syntax/opencode-tui-mapping.md) | Pinned OpenCode TUI catalogue/source, offline generation, all donor/font mappings, alpha backdrops and intentional classification limits |
| [Choosing 256-color backgrounds](syntax/indexed-backgrounds.md) | When a new theme needs `indexedBackgrounds`, how to compare candidates and how to verify the result |
| [Color model](color-model.md) | Terminal output conversion, Follow Pi diff derivation and authored card surfaces |

`src/application/` owns application generation/save-currentness, footer slot/semantic lifetimes, terminal-color widget/lifecycle attachment, session diagnostic selection/context lifetimes, the extension's preference confirmation/read/watch policy, canonical fixed-menu data contracts and pure row/status projections, stateless action policy over scoped operations, and syntax client/menu/runtime/options wiring. Its preference owner supplies decided choice data rather than settings capabilities to native composition. `src/presentation/` owns typed presentation routing, weak component sessions, the latest tool/user/queued projections and the compact-spinner deadline. `src/index.ts` composes those owners and retains public lifecycle sequencing; `src/host/pi/` supplies current native facts and owns concrete hooks, capture and ordered restoration. `src/highlighting/` keeps SOURCE facts, all physical jobs and chronological visit/lifecycle policy together in `SourceExecution`; its private `StylePublication` owns STYLE and semantic publication/reader validity. Erased views share the original records, while Pi fallback coordination and weak publication borrow lifetimes retain the same root identity. `src/highlighting/storage/` owns retained semantic payloads and synchronous ready-display storage transactions under the shared root budget.

`src/occipital/` owns helper acquisition, provider selection and request delivery.
`src/occipital/wire/` contains the TypeScript request and reply shapes, JSON sizing and SOURCE and STYLE decoders.
These modules are the extension's client, not a separate SDK package.
The Rust daemon performs the native computation described in the next section.

## Occipital daemon

| Chapter | What it explains |
|---|---|
| [Overview](occipital/README.md) | Program purpose, dependency boundary, modes, components, lifetimes and standalone consumer routes |
| [Runtime](occipital/runtime.md) | CLI/startup, Tokio/I/O/parser threads, route assignment, stdio/shared frontends, control authority, backpressure and shutdown |
| [Requests and resources](occipital/requests-and-resources.md) | Borrowed probing versus authoritative validation, CONTROL/DATA queues, credited admission, turns, encoding, delivery acknowledgment and failure release |
| [Source engine](occipital/source-engine.md) | Language selection, route/lease/state identities, finite batching, committed/checkpoint/provisional/frozen text, scope-stack emission and annotated append |
| [Assets and identities](occipital/assets.md) | Build inputs, vocabulary extraction, linked contexts, native handles versus portable IDs, hashes/revisions and compatibility consequences |
| [Grammar maintenance](occipital/grammar-maintenance.md) | Provisioning the bat submodule, selecting native inputs, patch order and checkout recovery |
| [Protocol reference](occipital/protocol.md) | Exact carrier framing, operations/fields, correlations, source acknowledgments, contexts/styles, errors, numeric limits and counters |

The protocol reference ships with this manual. Its six current conformance JSON files and executable harness remain checkout-only engineering inputs under `protocol/syntax-v4/`; historical v3 inputs are kept separately for comparison. The reference identifies their locations without depending on a different version of GitHub main.

## Common services and engineering reference

| Chapter | What it explains |
|---|---|
| [Settings and menu](settings-menu-spec.md) | Canonical fixed-menu data, pure projections and scoped action policy versus popup/service lifetimes, fresh typed actions, separate theme families/variants, disabled navigation, preview/confirmation, file/token validation, serialized rename, cross-process watches and local versus persisted switches |
| [Terminal defaults](terminal-colors-spec.md) | Fixed/automatic source eligibility, desired/applied OSC channels, concrete RGB projection, source failure, stop/start and process-exit ownership |
| [Diagnostics and health](debug-logging-spec.md) | Session observer selection and context lifetimes, independent health/journal owners, safe metadata, bounded writer, retention, incidents, recovery and explicit controls |
| [Delivery and releases](releases.md) | CI graph, supported targets, version/native-byte admission, staging, notices, independent product changelogs and exact-tag publication |
| [Changelog format](changelog-format.md) | Canonical Markdown validation, SemVer ordering, exact entry extraction and packaged-history projection |
| [Performance framework](performance-testing.md) | Workload/input identities, subprocess containment, metrics, diagnostics, comparison and artifact semantics |
| [Highlighting comparison](highlighting-comparison.md) | Repository-maintained neutral fixtures and reference adapters, real TUI styles, source alignment, readiness and disposable generated results |
| [README screenshots](screenshots.md) | Tracked offline demo, immutable Working frame, real Git workspace and terminal colors, actual foot/grim PNG capture on Hyprland, signal cleanup, prerequisites and explicit preview replacement |
| [Testing](testing.md) | Common rules and routes to [preparation](testing/prepare.md), [test selection](testing/selection.md), [harness diagnostics](testing/harness.md) and [subsystem checks](testing/coverage.md) |

## Find an explanation by question

| Question | Reading route |
|---|---|
| How does a new Pi release affect pi-tidy-ui? | [Pi compatibility review](testing/pi-compatibility.md) → [host hooks](host-integration.md#what-is-hooked-and-what-remains-native) → [CI coverage](testing/ci.md) |
| Why is this component native, hidden or custom? | [Host dispatch](host-integration.md#presentation-dispatch) → [native visibility](host-integration.md#native-visibility) → the relevant presenter |
| Where does support for another extension's tool belong? | [Producer adapters](tool-adapters.md) → [shared preparation](syntax/prepared-cards.md) → [test selection](testing/selection.md#test-selection-and-cadence) |
| How does CI detect changes in AFT's Read and Edit results? | [AFT producer contracts](testing/ci.md#aft-read-and-edit-contracts) |
| What is shown from saved write/edit data, and when is it only a preview? | [Host dispatch](host-integration.md#presentation-dispatch) → [edit view selection](edit-card-spec.md#metadata-and-scope) or [write view selection](write-card-spec.md#saved-source-and-classification) → [prepared-file identity](syntax/prepared-cards.md) |
| Why can the same AFT diff mean an edit, a deletion or an unknown outcome? | [File evidence](tool-adapters.md#evidence-for-a-hashline-result) → [outcome selection](edit-card-spec.md#hashline-file-outcomes) → [decision labels in tests](testing/file-cards.md#edit-decision-labels) |
| How does a compact read open without Pi's stock text card, and who owns its images? | [Read presentation](read-card-spec.md) → [lazy ownership](host-integration.md#lazy-stock-file-renderers) → [prepared text](syntax/prepared-cards.md) |
| Does Pi's `/export` invoke the TUI file renderer, and what does the direct SDK HTML renderer cover? | [Host compatibility boundary](host-integration.md#compatibility-boundary) → [CLI versus SDK controls](testing/file-cards.md#cards-and-native-data) |
| What happens between a tool result and terminal pixels? | [Worked card](architecture.md#one-card-from-result-to-terminal) → [rendering](rendering.md) → [prepared cards](syntax/prepared-cards.md) |
| How do I run or use Occipital without Pi? | [Daemon overview](occipital/README.md) → [runtime modes](occipital/runtime.md#executable-entry) → [protocol negotiation and requests](occipital/protocol.md) |
| Why does a request stay pending after a caller stops waiting? | [Client request lifetime](syntax/requests.md) → [native request/delivery ownership](occipital/requests-and-resources.md) |
| Why do appended command colors differ from final colors? | [Bash display proof](bash-streaming-contract.md) → [source checkpoints and tails](occipital/source-engine.md) → [exact source acknowledgments](occipital/protocol.md) |
| What is recomputed on resize, recolor or preview rollback? | [Identity/change map](syntax-highlighting-spec.md#independent-identities) → [prepared-card reuse](syntax/prepared-cards.md) → [latest row signatures](rendering.md#latest-layout-identities) |
| How are theme roles, Markdown and structural delimiters colored? | [Follow Pi adapter](syntax/follow-pi.md) or [owned palette](syntax/palettes.md) → [shared color mathematics](color-model.md) |
| Why did a saved palette preference not appear? | [Preference publication/preview](settings-menu-spec.md) → [selected/effective/ready](syntax/providers.md#selected-effective-and-ready-palettes) → [local palette identity and assets](syntax/palettes.md) |
| Why was memory not freed by removing a card or clearing layouts? | [Release authority](architecture.md#facts-decisions-and-release-authority) → [component rows](render-cache-spec.md) → [local grants/captures](syntax/storage.md) → [native delivery credit](occipital/requests-and-resources.md) |
| How do reload, appearance Off, native Off and terminal stop differ? | [Host lifetimes](host-integration.md) → [provider transitions](syntax/providers.md) → [terminal channels](terminal-colors-spec.md) |
| Where can I observe a failure, and what does that evidence prove? | [Extension health/journals](debug-logging-spec.md) or [daemon runtime/descriptor/counters](occipital/README.md) → the owning request/recovery contract |
| How does an extension identify a script without a useful filename? | [Shebang provenance and aliases](syntax/shebang-hints.md) → [SOURCE grammar precedence](occipital/source-engine.md#language-selection) → [source-hint protocol revision](occipital/protocol.md#descriptor-and-metadata-operation) |
| How do I record changes or prepare release notes for either product? | [Changelog workflow](releases.md#changelogs-and-release-notes) → [format](changelog-format.md) → [extension history](../CHANGELOG.md) / [Occipital history](occipital/CHANGELOG.md) |
| What must change when grammar, vocabulary or rule interpretation changes? | [Native assets/identities](occipital/assets.md) → [wire compatibility](occipital/protocol.md) → [delivery](releases.md) → [protocol and palette checks](testing/coverage.md#highlighting-and-occipital) |

## Boundaries of this manual

The code is the authority for current behavior.
Keep each technical policy, the reasons for it and the trade-offs it entails together in its owning chapter.
Link to that chapter from broader explanations.
Historical plans, reviews and test results are neither prerequisites for understanding the manual nor evidence that an old implementation is still current.

The [syntax highlighting research](https://github.com/chpock/pi-tidy-ui/blob/main/docs/research/syntax-highlighting/README.md)
is maintained separately by the operator. It does not specify current behavior.
Preserve it unchanged and outside the npm documentation payload.

The [testing guide](testing.md) and its scenario chapters ship with this manual.
When adding or renaming a chapter, update the guide or relevant scenario links and the explicit `files` list in `package.json`.
Check the checkout and the staged npm archive: release staging copies only listed paths.
