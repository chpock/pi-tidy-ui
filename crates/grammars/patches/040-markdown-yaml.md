# Markdown: YAML in fenced blocks

Local change to the Markdown definition shipped with bat 0.26.1, after its compatibility patch.
The generic fence recognized `yaml` and `yml` as labels but gave all of `count: 2` the same `markup.raw.code-fence.markdown-gfm` scope.
Use the existing language dispatch convention before the fallback.
Under `source.yaml`, `count` gets `entity.name.tag.yaml` and `2` gets `constant.numeric.integer.decimal.yaml`.
The name and value can now be colored separately, as in a standalone YAML file.

Match a complete first label, ignoring case. Leave `yaml-extra`, unlabelled blocks and inline code alone.
Use the existing Markdown escape so the next heading and TypeScript block do not inherit YAML scopes.

Remove this patch when upstream embeds both labels with equivalent boundaries.
Rerun the [Markdown scope tests](../../occipital/tests/source/semantic_engine.rs) against the regenerated dump,
including unknown labels, lists and the next language after the closing fence.
