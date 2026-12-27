# Markdown compatibility patch

`Markdown.sublime-syntax.patch` is an unchanged copy of
[the two-face patch at 67b64e632ceefe70e5f20f3eb797d9e33560a11c](https://github.com/CosmicHorrorDev/two-face/blob/67b64e632ceefe70e5f20f3eb797d9e33560a11c/patches/Markdown.sublime-syntax.patch)
(Git blob `aa7441632f1e5d3ffea7c15cfe9ef2356610dd4c`).
[PR 14](https://github.com/CosmicHorrorDev/two-face/pull/14) removed comments from Markdown patterns.
We apply it **after** bat's own Markdown changes to reproduce the linked bytes of `two-face 0.5.2+bat-0.26.1`.
This is not a demonstrated parser fix. The unpatched definition can compile with the same scope names and different linked bytes.

Remove the patch only after a separate review of the changed asset identity, clean reproduction and comparison of standalone and embedded Markdown behavior.
The accompanying `LICENSE-MIT` and `LICENSE-APACHE` come from the published `two-face 0.5.2+bat-0.26.1` crate
(archive SHA-256 `915be7adc2ff6f4338acbf71f3eda0a146f46003b992a1669c674308610efdac`).
