# Grammar assets, vocabulary and compatibility

Occipital’s portable scope identifiers are generated from its shipped grammar assets at build time. They are not Syntect’s process-local atom numbers, and they are not a dictionary accumulated from client traffic.

This chapter explains generation and change impact. The [protocol reference](protocol.md) owns exact wire identities, revisions and expression interpretation. Build and release procedures remain in [testing](../testing.md) and [releases](../releases.md).

## Build inputs and dependency roles

Occipital embeds one newline-aware Syntect grammar set and its vocabulary.
The build starts from pinned bat source definitions, not a precompiled file in the repository.
This lets us apply a correction **before** Syntect resolves references between languages.
See [Grammar maintenance](grammar-maintenance.md) for the checkout layout, patch order and recovery procedure.

Only explicit provisioning can acquire the missing grammar sources.
After provisioning, the Cargo build checks the selected files and stages patched definitions outside the source directories.
It uses Git to apply the patches, not to look up the checkout history.
No bat executable, Node process or network access is needed to compile those inputs with Cargo.

The unpublished `occipital-grammars` package shares the workspace lockfile with Occipital.
The build script and the maintenance command use its `compiler` feature.
The daemon does not need the YAML reader to parse a line.

The compiler uses Syntect's YAML loader and Oniguruma backend, adds Plain Text first, then loads every definition in recipe order.
Syntect links the complete set. The compiler serializes it, reloads those bytes and extracts the vocabulary from the reloaded set.
If there are local patches, it first verifies the upstream set and then links the modified definitions together.
Without local patches it reuses the verified upstream result.
It never compiles a separate set for the vocabulary.

The two build products live under Cargo's `OUT_DIR`:

- `grammars/grammars.dump` contains the linked set. The private loader in `crates/occipital/src/grammars.rs` embeds those bytes.
  The first `Engine` loads them. Later engines in the process share the same set through `OnceLock`.
- `build.rs` writes the names and fingerprints to `vocabulary.rs`. `crates/occipital/src/vocabulary.rs` includes that table.

The helper never looks for YAML files or user grammar directories at runtime.
The vocabulary tests and the source engine's reference parser use the same embedded bytes but traverse them independently.
To verify the bytes themselves, [compare the build output with a fresh compilation](grammar-maintenance.md#check-the-application-build).

The original two-face package supplied the compiled set to both the build and the runtime.
It is now a reference for the initial migration, not a dependency.
The attributed Markdown patch preserves the original bytes at bat 0.26.1.
Changing those bytes and changing how source is interpreted are separate review questions.

Other dependencies serve different boundaries: SHA-256 provides identities; Tokio and the public Subconscious crates support runtime/carrier ownership. No theme-file parser, custom-theme loader or daemon palette configuration is part of this process.

The newline-aware grammar choice matters to the source engine’s line processing. Replacing assets or parser features is therefore a semantic compatibility change to investigate, not merely a build-size adjustment.

## Extracting all static grammar scopes

The extractor uses public Syntect structures rather than inspecting the binary dump format.

It begins with a cloned syntax set converted to a builder. For every syntax, it collects the root scope and visits all builder contexts, including the generated contexts retained by the pinned parser version.

Within a context it collects:

- Meta scopes and meta-content scopes.
- Scopes attached to match patterns.
- Capture scopes.
- Referenced contexts reached through includes, prototypes and push/set operations.

Resolvable references are queued for traversal. An unresolved by-scope reference still contributes its named scope. A broken direct context reference fails the build rather than being silently skipped.

### Checking linked-context coverage

The extractor also walks the resolved linked contexts. Pointer addresses are used only to avoid visiting the same in-memory context repeatedly; they never enter generated IDs or hashes.

This second traversal verifies two assumptions about the pinned public API:

- Linked prototypes are among the prototypes accounted for in the builder view.
- Every static scope found through linked contexts was already found in that builder view.

The generated vocabulary uses the complete collected set, and the linked set must be a subset. If an upstream change stops retaining generated or linked contexts in the builder representation, the assertion fails. It does not silently produce a smaller vocabulary and hope runtime parsing never reaches the missing branch.

This is a structural argument for the pinned assets and APIs. It is not a claim that every lazy regex branch was executed during generation, nor a proof for arbitrary replacement grammar packages.

## Prefixes, ordering and build fingerprints

For each collected dotted scope name, the extractor also adds its nonempty dotted prefixes. A caller can then refer to a trusted broader selector such as `comment` without introducing an arbitrary new atom merely because the grammar emits a longer name.

A sorted set removes duplicate strings and determines stable UTF-8 name order. A portable ID is the one-based position in that table; zero is reserved. IDs depend on the complete ordered vocabulary, not on which source happened to be parsed first.

`vocabulary_build.rs` maintains an explicit full asset revision string. The asset fingerprint hashes that declared revision under the `occipital-grammar-assets/1` domain using length-framed fields. It is not a runtime digest of the grammar dump’s raw bytes. The revision string must therefore change when parser/assets interpretation changes, even if extracted scope names happen to remain identical.

The vocabulary fingerprint uses the `occipital-vocabulary/1` schema domain, the asset fingerprint, the name count and every sorted framed name. Including asset identity prevents equal name sets from implying equal grammar semantics.

Generation at build time avoids cloning and traversing the complete grammar graph in each running helper. Runtime initialization still has finite work to convert generated names into native handles; it does not repeat extraction.

## Portable IDs and native handles

Syntect’s `Scope` values contain process-local interned atom identifiers. Their numeric values can depend on earlier interning and cannot safely become cross-process wire IDs.

`crates/occipital/src/vocabulary.rs` keeps the two representations separate:

- `ScopeId::from_raw` validates a positive ID against the generated count.
- `ScopeId::from_name` performs binary search in generated strings. It does not initialize or modify the native interner.
- `ScopeId::scope` lazily initializes the finite native-handle table from generated names once, then indexes it by portable ID.
- `ScopeId::from_scope` lazily builds a sorted reverse mapping for parser output.

Some different generated spellings can produce an equal native handle, such as a trailing-dot alias. Reverse initialization sorts by handle and portable ID, then keeps the smallest portable ID for each equal handle. Reverse lookup is consequently deterministic rather than dependent on insertion order.

Caller rule inspection uses name lookup before native-handle construction. An unknown name rejects without interning it. The wire vocabulary is fixed by the pinned grammar assets; caller definitions cannot add scope names.

The source engine checks that pushed parser scopes have a portable representation. A mismatch is an error, not an opportunity to send process-local values or invent IDs dynamically.

## Identities answer different questions

Several fingerprints coexist because they invalidate different reusable results:

- **Native source fingerprint (`nativeTree`):** which native input files and bytes were included in this prepared snapshot?
  A Rust build includes the selected bat files.
  A job using a staged binary without Rust checks the commit and the binary declaration instead of reproducing the producer's source tree.
  This fingerprint is not a protocol field.
- **Asset identity:** which parser/grammar revision produced SOURCE semantics?
- **Vocabulary identity:** how are portable scope IDs interpreted under those assets?
- **Rule identity:** which ordered generic caller definition and binding-slot layout does the resolver interpret? It is independent of palette colors.
- **Palette identity:** which local palette ID/data revision and terminal interpretation supplies bindings and complete card roles? This identity belongs to the extension, never to the Occipital wire.

The common rule fingerprint and its exact v4 framing are described in the [protocol](protocol.md). Local owned-palette manifests and file validation are documented in [palette ownership](../syntax/palettes.md).

`style/rules.rs` computes caller-rule identity from validated canonical semantics, not JSON whitespace or object-member order. Rule order, path/exclusion order, binding slots and explicit property presence remain meaningful. A missing override is not interchangeable with an explicit inherit or font clear. The exact canonical hash fields and interpretation domains are defined in the [protocol](protocol.md).

Rule identity includes generic rule semantics, context qualifications, order and binding slots. It does not include source text, process/lease identity, current Pi colors, owned palette colors or geometry.

## Maintaining compatibility

When changing the implementation, identify which layer’s meaning changed before deciding what can be reused.

### Parser, grammar or feature changes

Use compatible Syntect versions and the same regular expression backend when building and loading the set.
Keep the YAML reader in the build and maintenance tools, not the daemon.
Update the declared full asset revision when semantics change, regenerate the vocabulary through the normal build,
and check the linked-context assumptions against the new public API.

The initial revision string still names `two-face/0.5.2+bat-0.26.1` because it identifies the original parser behavior.
It is not a list of current dependencies.
Replacing that name just to match the build machinery would invalidate both identities even when the set and scope table are identical.

A stable set of scope names does not establish stable parsing. Conversely, adding a name can shift later sorted IDs even when many grammar rules are unchanged. Consumers must negotiate the generated identity rather than infer compatibility from an executable version or a familiar source language.

### Resolver and expression changes

A change to selector precedence, inheritance, font masks or expression interpretation can invalidate STYLE results without requiring new source parsing. Review the advertised resolver revision and effective-rule interpretation domains together with the cross-language validators and vectors.

Do not silently accept an older interpretation because its outer JSON version is unchanged. The descriptor’s sub-revisions exist to make those semantic boundaries explicit.

### Local palette changes

Owned palette data and the Pi role adapter are extension-owned; they do not change parser vocabulary or Occipital rule identity. Changes to loading, bindings, complete card-role construction or diff-surface derivation are covered by [palette ownership](../syntax/palettes.md), [Follow Pi](../syntax/follow-pi.md) and the [canonical color model](../color-model.md).

### Limits and accounting changes

`crates/occipital/src/limits.rs` centralizes daemon policy constants. The corresponding consumer table and `protocol/syntax-v4/highlighting-limits.json` provide the cross-language policy boundary. The fixture is a conformance input, not another runtime configuration store.

Increasing a source bound alone does not ensure that the corresponding context expansion, decoded result, encoded reply or physical ownership can be admitted. Review the affected stages together. Consumer full-display retention is a separate authority from the native classification prefix.

### Verification locations

Use [the testing guide](../testing.md) for prepared inputs, focused contract groups and required real integrations. The checkout’s `protocol/syntax-v4/` directory contains the active shared JSON vectors; they are checkout-only engineering inputs, not an additional packaged runtime dependency. The v3 vectors are historical inputs, not an accepted compatibility route.

Changes to source parsing should cover finite/incremental equivalence, checkpoint and frozen-tail behavior, counters, cancellation and retained-state accounting. Resolver changes need pinned grammar/vocabulary evidence, empty-context behavior, global tie/exclusion/font semantics and cross-language expression identity; the v4 resolver has no native-theme differential oracle. Vocabulary changes need generation coverage and process-independent identity checks. Resolver-cache/accounting changes also affect failure and delivery ownership, not only the successful compiled result.

These boundaries guide change selection; detailed commands and acceptance procedures remain in the testing guide.
