# Build and test the grammar set

This Cargo project builds the Syntect set and its third-party notices without building Occipital.
Start at the repository root with [the pinned Rust tools and grammar dependencies](../../docs/testing/inputs.md#rust-and-the-shared-host).
Use a filesystem that supports the [upstream filenames](../../docs/occipital/grammar-maintenance.md#provision-and-check-a-checkout).

```sh
node crates/grammars/cli.mjs provision &&
  node crates/grammars/cli.mjs check &&
  make grammars &&
  make test-grammars
```

Only `provision` can fetch missing repositories. Do not edit `vendor/bat/`.
Keep `build/grammars/grammars.dump` and `build/grammars/NOTICE` together and out of Git.
Local Make [checks the inputs and reuses valid outputs](../../docs/testing/make.md#build-install-or-inspect-the-development-helper).
CI supplies both to each platform from one Linux build.

Declare each [ordered source patch](../../docs/occipital/grammar-maintenance.md#local-patch-order-and-file-format) in `recipe.json`.
See [Reproduce a reviewed result](../../docs/occipital/grammar-maintenance.md#reproduce-a-reviewed-result) for an offline comparison,
[Add, edit or remove a local patch](../../docs/occipital/grammar-maintenance.md#add-edit-or-remove-a-local-patch) for a worked example,
and [Review a different bat revision](../../docs/occipital/grammar-maintenance.md#review-a-different-bat-revision) for upstream changes.
The [Markdown compatibility patch](compat/ORIGIN.md) has its own origin and removal conditions.
