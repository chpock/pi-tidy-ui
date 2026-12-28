# Python: dotted calls and class patterns

Local change to the Python definition shipped with bat 0.26.1.
The original `variable.function.python` appears on both `upper` in `name.upper()` and `Box` in `case ns.Box(x):`.
Add `meta.function-call.method.python` around the dotted name so the client can emphasize calls without changing bare functions.
Exclude `meta.pattern.possible.python` from that emphasis: a class pattern describes a match, not a constructor call.

Nested expression contexts own their delimiters, including colons in mapping patterns.
The dot in `case .5, ns.Box(x):` starts a number, unlike the accessor in `case.method()`.
A top-level guard or suite ends the possible pattern, so `ok` and `run` in
`case ns.Box(x) if obj.ok(): obj.run()` remain calls.
Let the normal lexer consume assignment operators in `case += obj.read()`.
Because `case` can also be an identifier, a statement starting with `case(obj.run())` can retain the old color for `run`.

Remove the corresponding local rules when upstream supplies distinct dotted-call and pattern contexts.
Check the selectors against the replacement scopes and rerun the
[native scope regressions](../../../tests/integration/native/syntax/follow-pi-scopes.native.test.ts),
including nested patterns and calls in guards and suites.
