# JavaScript (Babel): property access and optional calls

Local change to the Babel definition shipped with bat 0.26.1.
In `push(obj.values, ...values)` the original lookbehind sees a dot before both names.
Both receive `meta.property.object.js variable.other.property.js`.
Enter the property context from the accessor operator instead, after the spread rule has had a chance to consume all three dots.
The first `values` now receives `meta.property.object.js variable.other.member.js`;
the spread operand remains an ordinary `variable.other.readwrite.js`.

A visible optional call such as `obj.method?.()` gives the name `meta.function-call.method.js variable.function.js` instead of a property scope.
Leave ordinary calls and prototype contexts to the existing rules.
When the name includes a private prefix, preserve the tagged-template call in ``this.#tag`x` `` instead of treating `#tag` as a field read.
Keep `import.meta` and `new.target` out of the new member rule without excluding the names in `obj.import.meta`.
A call on the next line cannot revise a name on a completed line.

Remove this patch when upstream distinguishes these accesses, spread operands and calls.
Check the consumer selectors if the upstream scopes differ.
Rerun the [native scope regressions](../../../tests/integration/native/syntax/follow-pi-scopes.native.test.ts),
including embedded JavaScript, and compare standalone and embedded colors before accepting the new set.
