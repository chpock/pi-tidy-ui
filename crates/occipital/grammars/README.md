# Occipital grammar preparation

Run from the project root, not from this directory:

```sh
node crates/occipital/grammars/cli.mjs provision &&
  node crates/occipital/grammars/cli.mjs check &&
  cargo test --locked --offline -p occipital-grammars --features compiler
```

Only `provision` can fetch missing repositories. The test needs the [prepared Rust dependencies](../../../docs/testing/inputs.md#rust-and-the-shared-host).
Do not edit `vendor/bat/` or commit generated grammar sets.
Keep local changes in [ordered source patches](../../../docs/occipital/grammar-maintenance.md#local-patch-order-and-file-format) under `patches/`.
Declare them in the recipe. An unlisted patch fails verification.
See [Reproduce a reviewed result](../../../docs/occipital/grammar-maintenance.md#reproduce-a-reviewed-result) for an offline comparison,
[Add, edit or remove a local patch](../../../docs/occipital/grammar-maintenance.md#add-edit-or-remove-a-local-patch) for a worked example,
and [Review a different bat revision](../../../docs/occipital/grammar-maintenance.md#review-a-different-bat-revision) for upstream changes.
The [Markdown compatibility patch](compat/ORIGIN.md) has its own origin and removal conditions.
