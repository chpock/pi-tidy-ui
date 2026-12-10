# Architecture and typed ownership checks

[Testing](../testing.md) · [Choose a subsystem](coverage.md)

## Host and observer boundaries

- Static host-separation controls permit narrow public application-context/configuration imports
  and generic terminal display utilities, while rejecting native component shapes and direct
  classification bindings in entry/application composition. Aliases, mixed and type-only imports,
  re-exports, literal dynamic loads and private SDK paths must follow the same boundary, including
  relative private TUI component paths; generic display utilities retain their narrow allowed
  bindings.

  Entry must not forward moved native bindings, and lower-layer owners must not import host
  implementations even for types. Moving the installer unchanged to an application file does not
  satisfy it. Reverse-direction controls reject native-host imports of application/source/funding
  owners or presenter implementations while allowing its narrow type-only presentation shapes and
  existing pure input/status projections.

Runtime/client, CLI capture, installed-consumer, comparison and performance observers use the
actual source-work, card, pump and statistics capabilities. Controls that hold a host-turn
continuation or inspect private execution state target the same production execution instance;
they do not introduce a fixture-only controller or replace physical completion with a fake facade.

Native allocation attribution preserves raw source-module labels and all charge amounts when an
allocation owner moves, including rendering and nested storage paths; it does not normalize fees
or collapse new owner labels. Its positive controls cover both POSIX and Windows stack paths so
moving numeric geometry or the painter cannot silently reclassify their charges as an unrelated
caller.

## Governed imports and capabilities

The two suites in `tests/product/syntax/architecture/` use the installed TypeScript AST API.
`architecture-dependencies.test.mjs` checks production `src/` imports and ownership.
It classifies the governed module families, including highlighting and application.
It checks logical card models and segment rules, numeric resources, pure appearance and SOURCE/STYLE models,
the generic style types, the concrete style converter's type-only wire dependency, and native acquisition and protocol ownership.
It also checks resolved relative imports, host boundaries and the ban on production imports back into `src/index.ts`.

`architecture-application.test.mjs` checks the capabilities used by application and entry composition.
It covers syntax choices, preferences, menu data and actions, session diagnostics, and footer and terminal-color bindings.
The currentness checks limit the named capabilities the scope may import to the `PreferenceScope` type.
For literal relative module references to the scope that the entry check detects, it accepts only static import declarations.
It also rejects references to `AbortController` and mutable variables initialized with numeric literals directly in the default entry function.

The palette checks keep owned theme loading independent of syntax policy.
Shared appearance values and terminal ink conversion cannot import either palette adapter.
Follow Pi color derivation depends on prepared color values, not on the sampler, input lifetime,
owned themes or cards.

The import checks do not apply these layer rules to tests, scripts or fixtures. Import-free leaves
reject computed dynamic `import()` and direct `require()` expressions as well as literal module
references; the check does not claim to resolve the targets of computed loads. Ordinary text
containing loader syntax and non-loader member calls remain eligible.

SOURCE/STYLE decision-leaf controls exercise the actual governed import-free inventory with
synthetic literal, type-only, export, dynamic, direct require and computed-load inputs; an
ordinary pure function is the positive contrast. Separate type/value/mixed edge controls keep
those decision models out of the mechanical chronological registry.

Only execution may import its private STYLE publication module.
Publication cannot import execution back, including through a type, or import physical-owner implementations.
Registry and storage cannot import publication or execution records.
Erased-record controls reject runtime initialization and value-bearing declarations.
For other allowed type dependencies, whole-declaration type imports and exports erase completely; element-level type modifiers can preserve an executable empty import under native stripping.

The strict compiler's uninvoked `tests/fixtures/contracts/execution-authority.types.ts` consumer permits
display/STYLE outcome mutations while rejecting SOURCE, registry-turn, cancellation,
physical-credit and coalesced-peer mutation authority. It also accepts context traversal through a
borrowed capture and rejects releasing a group/member, detaching the payload or mutating its
negotiated limit, size receipt or recorded generation.
The root's display-reader interface permits reading colors but not replacing the interface, changing the style selection, preparing work or settling a job.

This is an ordinary typed-access check, not a runtime check or a ban on explicit casts. These
static controls complement real inline-settlement, pressure, group-publication and GC checks; they
do not establish runtime behavior by source shape.

`occipital-semantic-requests.test.ts` contains compile-only, uninvoked consumers checked by the
strict selected-host compiler: valid operation shapes, conditional admission, broker DATA versus
transport CONTROL, and required operation-specific decode bounds. Its invalid requests must not
execute or launch a provider.

Runtime decoder controls separately exercise custom smaller/larger/zero ceilings, safe-integer
validation, caller funding, schema/identity precedence and refusal before expanded vectors. Zero
SOURCE coverage admits a funded empty result through both leaf and reply decoders, refuses
nonempty data before vectors and does not permit an advertised zero provider limit.

Stdio and shared independently verify that held SOURCE and STYLE share the DATA capacity while
CONTROL has its own lane. The transport-only stdio peer accepts typed DATA source text while
preserving deliberately nonsemantic top-level CONTROL payloads for exact framing-boundary checks;
it is not a native-schema fixture.

## Card, rendering and presentation boundaries

Logical file contracts belong to the import-free card model rather than being forwarded from the
mixed file-card helper. Cards may import only their own logical modules, `rendering`, numeric
`resources` and the exact `highlighting/source-ports.ts` capability.
The canonical preparation request in `cards/display-input.ts` declares what preparation may read.
It does not import producer contracts, even for types.
The adapter contracts implement these reader types and add the saved-call operations for presentation.

Shared request declarations are not duplicated or forwarded by the preparation implementation. The
remaining allowlist applies equally to type-only, value and mixed imports; all other internal
families are prohibited. Card preparation does not import the Bash service and file heading formatters just because they
share `src/cards/`. Synthetic negative edges cover syntax
scheduling, presentation/payload helpers, producer implementations, theme selection, all Occipital
imports and private highlighting coordinators, registry and storage.

Card preparation and scene rendering cannot import the Pi coding-agent SDK.
Generic `pi-tui` utilities remain eligible.
The shared `src/rendering/frame/card-theme.ts` interface can borrow only the four named Pi theme
types, never editor or component shapes or runtime values.
Native, highlighting, registry and resource owners cannot back-import card or rendering implementations.
Scene rendering accepts only rendering values, numeric resources and concrete appearance models,
never card/source-work/host owners.

The render-value leaf references the renderer-owned measurement type without importing its
runtime. The scene owner can use `rendering/frame/card-frame.ts`, its scene-model leaf can reference
only that frame's type, and measured reflow can use `rendering/text/text-wrap.ts`.
Sharing `src/rendering/` does not give other scene modules access to those primitives or to the
message row builders.

The entry/presentation architecture guard additionally keeps measured file-detail projection out
of the extension entry. Its measured-row exception permits only an import named `reflow`, intended
for heading wrapping; it does not infer the caller's purpose. The current entry has no such import
and supplies only a fixed service-text renderer.

The `src/presentation/` family may depend on rendering, numeric resources, appearance and logical
card display/model leaves. Check the type-only `FilePreviewMode` and display-input edges and the
named exceptions for cache ownership, user/queued rows, summary wrapping/framing, theme types and
diagnostic sinks.

Only the tool-producer presenter may consume the adapter registry and contracts at runtime; call
state, policy and sessions may import adapter contracts only as types. Pi SDK/component shapes,
application/provider/highlighting coordination and the entry remain outside presentation. Reverse
edges from resources, Occipital/native, highlighting, rendering and cards are checked as well; any
new presentation module must be classified in the governed inventory.

AST controls cover alias, namespace, import-type, re-export and dynamic routes; generic `pi-tui`
utilities such as `visibleWidth` remain eligible. The native allocation observer also preserves
raw `presentation/` source-file labels for POSIX and nested Windows-style stack paths. Synthetic
checks reject value/mixed use of the scene-model/frame type seam, broader primitive exceptions,
every syntax implementation edge, host SDK imports and unclassified rendering files.

Prepared display/paint/service declarations belong to rendering and are not forwarded by
preparation or logical normalization. Numeric measurement/reflow, scenes and the flat painter must
likewise have one declaration owner in rendering, without a syntax-implementation exception even
for opaque type-only edges.

Logical saved-file decoding, bounded preparation and shebang interpretation belong to cards rather
than heading/spacing helpers; these ownership checks inspect the governed family and its
superseded seams, identifying real exported declarations without requiring globally unique names
in unrelated domains or prescribing private helper names or decomposition.

Removed renderer/shebang seams cannot remain as compatibility modules, and the heading/spacing
helper may not forward logical preparation, including star exports. The AST controls cover static,
re-export, type-query and literal dynamic-import edges, type/value distinctions, package-import
exclusion from internal layer edges, native rejection of application/highlighting/presentation
owners and the Pi coding-agent SDK (generic `pi-tui` utilities are not prohibited by package
name), highlighting/resource rejection of higher-level owners, zero-import checks for pure model
modules, and unclassified new files under governed families.

The entry ownership control separately rejects runtime imports of latest-layout accounting,
card-scene construction and user/queued row constructors from the extension entry. It resolves
aliases, mixed imports, re-exports, dynamic imports and literal `require()` routes; a type-only
statistics borrow remains valid.

The policy's type-only `ToolCardKind` and sessions' type-only saved-reader identity references to
adapter contracts, plus the summary/prepared-layout presenters' type-only cache references, are
explicitly scoped; they permit no producer decoding or runtime cache/adapter imports from those
seams.

This static boundary complements behavioral render/spacing/mouse, warm reuse and lifetime checks
rather than proving those behaviors by source shape.

## Source registry and storage boundaries

No native-to-appearance exceptions are permitted. Card preparation and source/Pi work depend on
highlighting-owned consumer capabilities, not application-client types; no `src/syntax/` →
application exception remains. The guard classifies the execution, registry, capability,
calculation-only style and retained storage modules.

The chronological registry must not import source execution, consumer capabilities, styles,
retained storage (including flat Pi projections), source-admission/workload limits, native,
resource or presentation ownership through type, value or mixed edges; domain metadata belongs to
its execution/publication caller, not its scheduling policy.

Generic scheduling utilities are not banned merely because they are imports. Storage may import
sibling storage, shared resources, appearance models/concrete styles and the required semantic
wire leaves; both type and value edges to execution, registry, consumer ports,
preparation/application/presentation or native operation/provider owners are rejected.

The resource contract also rejects a restored legacy budget module or an execution-owner
forwarding export of the resource module.

Select one suite by basename for a focused check.
To run both suites, use `--files architecture-dependencies.test.mjs,architecture-application.test.mjs`.
After changing these ownership boundaries, run the broader `--groups syntax,settings` selection
instead of combining `--files` and `--groups`.
