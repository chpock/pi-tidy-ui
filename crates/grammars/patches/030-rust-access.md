# Rust: receiver, field and tuple access

Local change to the Rust definition shipped with bat 0.26.1.
In `self.label.len()`, `self` originally shared `variable.language.rust` with import paths,
and `label` had no field scope.
Use `variable.language.self.rust` before a single accessor and `meta.property.object.rust` for a selected name
when the visible continuation distinguishes it from a method.
Keep `self::`, `use crate::{self, Item}`, `.await` and method names out of the new roles.
At line end, the following line could still start with `()`, so leave the name unclassified.
Macro inputs follow the same lexical rules even if the macro consumes literal tokens.

In `self.0.lock()` the float rule used to consume `0.`.
After an accessor, keep the tuple index numeric and leave the next dot for the accessor rule.
An ordinary float such as `1.2` does not start in this context.

Remove the patch when upstream distinguishes receivers, fields and tuple access.
Review the replacement scopes and rerun the [native scope regressions](../../../tests/integration/native/syntax/follow-pi-scopes.native.test.ts)
and the Rust and fenced Markdown cases in the [grammar tests](../src/regression.rs).
