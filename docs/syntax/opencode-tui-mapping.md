# OpenCode TUI palette authoring

The bundled owned palettes are derived from the built-in themes in `anomalyco/opencode` tag `v1.19.5`, commit `810c0eba1a7348036f8bdf61e6632d0c36c6876c`, under `packages/tui/src/theme`. The corresponding theme index, all 33 raw built-in JSON assets, source metadata and MIT notice are retained in `tests/fixtures/opencode-tui/`. The index is byte-for-byte source data named `theme-index.ts.txt`; tests read it as text rather than compiling or executing upstream code and its OpenTUI imports. Git's path-specific `-text` attribute preserves these source bytes in CRLF checkouts too. `scripts/themes/opencode-tui.mjs` is an offline deterministic authoring tool; it has no runtime, network or dependency role. Its `--write` mode replaces only the uniquely delimited concrete catalogue entries and generates 64 palette assets; existing runtime lookup/family helpers remain hand-maintained. `--check` checks those expected entries/assets and rejects extra JSON palette files. Run `node scripts/themes/opencode-tui.mjs --write` after a reviewed source/mapping update, then `node scripts/themes/opencode-tui.mjs --check` and the prepared tests described in [testing](../testing.md). The tool never fetches source inputs.

The product catalogue includes 32 built-in families as distinct dark/light variants. It removes the former `amoled`, `oc-2`, `onedarkpro`, `shadesofpurple` and `lucent-orng` families, and adds native `opencode`; it does not alias old IDs or rewrite settings. `lucent-orng` remains only as an upstream reference fixture. Both its variants use transparent values for selected required card surfaces, so they cannot be represented by the opaque local card contract without inventing a backdrop. No substitute is selected.

## Light palette adaptations

The `source` field identifies the base OpenCode asset, not every final color.
The offline generator substitutes selected named inputs for eleven Light variants before compositing.
Two inputs with the same original RGB can serve different purposes; a change to one does not change the other.
No runtime color search or additional theme file is required.

- Dracula uses the eight comment and accent colors from [Alucard](https://github.com/dracula/dracula-theme/blob/f7dd2bb6a8a35637a398e8a8a3a0bab5174aa18d/README.md#alucard) on the existing light surfaces.
- Kanagawa draws on the [Lotus palette](https://github.com/rebelot/kanagawa.nvim/blob/bb85e4bfc8d89b0e62c8fa53ccdd13d12e2f77b3/lua/kanagawa/colors.lua) and [role assignments](https://github.com/rebelot/kanagawa.nvim/blob/bb85e4bfc8d89b0e62c8fa53ccdd13d12e2f77b3/lua/kanagawa/themes.lua).
  It uses Lotus paper and ink colors with adjusted accents to distinguish calls, variables and operators.
- Night Owl draws on [Night Owl Light](https://github.com/sdras/night-owl-vscode-theme/blob/cc291eba7976b20d7c66bde6883c27b902196b07/themes/Night%20Owl-Light-color-theme.json).
  It uses the light editor background and foreground with adapted syntax colors, muted text, gutters and diff surfaces.
- Catppuccin, Cursor, Gruvbox, One Dark, OpenCode, Rosé Pine, Tokyo Night and Vercel use local adjustments to the OpenCode inputs.
  Where the card uses the theme's main background, the frame gets a separate color so it remains visible.

The mappings below name the inputs after these substitutions.
The picker limits new choices independently of palette generation; all 64 concrete IDs remain loadable.

## TUI color resolution and alpha

Each source color is selected from the requested `dark` or `light` variant, then references resolve through `defs` first and `theme` second, matching the pinned TUI resolver. Hex input accepts `#RGB`, `#RGBA`, `#RRGGBB` and `#RRGGBBAA`; the short forms duplicate each nibble and alpha is the final nibble/byte. Named `transparent`/`none` resolve to zero alpha. Missing references, cycles, absent selected modes, and transparent selected inputs fail generation. The source's numeric ANSI color form is also resolved using the pinned standard ANSI palette.

Colors stored in the local palette are opaque lowercase `#rrggbb`. A nonzero-alpha foreground is composited once over its final card-role background; a syntax-region foreground is composited over `backgroundPanel`, since a semantic binding contains no card-surface identity. This is a deliberate single-binding approximation: it does not reproduce a native foreground painted repeatedly over multiple backgrounds. Opaque authored diff backgrounds are copied unchanged. Nonopaque added/removed code backgrounds are composited once over `backgroundPanel`; nonopaque added/removed line-number backgrounds are composited once over opaque `diffContextBg`. These are the OpenTUI integer channel equations (`floor((source * alpha + base * (255 - alpha) + 127) / 255)`). The accepted formula is independently verified against [OpenTUI 0.4.5 `RGBA.fromHex`/`hexToRgb`](https://github.com/anomalyco/opentui/blob/v0.4.5/packages/core/src/lib/RGBA.ts#L114-L116) and [hex decoding](https://github.com/anomalyco/opentui/blob/v0.4.5/packages/core/src/lib/RGBA.ts#L222-L242), plus [buffer channel blending](https://github.com/anomalyco/opentui/blob/v0.4.5/packages/core/src/zig/buffer.zig#L113-L142). Its cell renderer also composites foreground over blended background; this local conversion deliberately stores one composite and does not claim repeated-gutter pixel parity. No contrast correction, luminance test or derived replacement shade is applied.

## Card role donors

The 28 local roles preserve OpenCode's ordinary panel and separate diff surfaces. Every role records an explicit foreground, opaque background and attribute list. `errorFrame` alone has the local role-level `bold` attribute.

| Local role(s) | TUI foreground | TUI background |
|---|---|---|
| `panel`, `plain`, `code`, `output`, `padding` | `text` | `backgroundPanel` |
| `empty`, `prompt`, `gutter`, `service`, `muted`, `footer`, `reminder`, `overflow`, `numbers` | `textMuted` | `backgroundPanel` |
| `title` | `text` | `backgroundPanel` |
| `diagnostic`, `error`, `errorFrame` | `error` | `backgroundPanel` |
| `warning` | `warning` | `backgroundPanel` |
| `frame` | `background` | `backgroundPanel` |
| `contextCode` | `text` | `diffContextBg` |
| `contextGutter` | `diffLineNumber` | `diffContextBg` |
| `addedCode`, `removedCode` | `text` | `diffAddedBg`, `diffRemovedBg` |
| `addedGutter`, `removedGutter` | `diffLineNumber` | `diffAddedLineNumberBg`, `diffRemovedLineNumberBg` |
| `addedSign`, `removedSign` | `diffHighlightAdded`, `diffHighlightRemoved` | `diffAddedLineNumberBg`, `diffRemovedLineNumberBg` |

The role map intentionally keeps ordinary numbers (`textMuted`) distinct from diff line numbers (`diffLineNumber`), and context code/gutter distinct from the panel. No `card` object or GUI palette donor is retained in generated assets.

The generator resolves the donors above even when a palette substitutes a fixed foreground.
The following examples from `DIFF_ROLE_FOREGROUND_OVERRIDES` in `scripts/themes/opencode-tui.mjs` supply RGB values for both modes.
Different RGB values can map to the same terminal index.
They leave the syntax colors inside the line unchanged.
For example, Rose Pine Dark and Zenburn Dark lighten `+` to `#3b8299` and `#95bc95`, respectively, and Solarized Dark lightens `-` to `#ea3c2f`.
The signs retain indices 66, 108 and 166, respectively, in 256-color mode.

| Variant | Role and RGB foreground | Purpose |
|---|---|---|
| Cursor Dark | `addedGutter` `#b4bab7`, `addedSign` `#85ce9a` | Keep the number and plus legible on the green column. |
| GitHub Dark | `addedGutter` `#b4b9bc`, `addedSign` `#60d881` | Keep the number and plus legible on the green column. |
| Tokyo Night Light | `removedSign` `#cc2549` | Darken the minus against the light number column. |
| Vercel Light | `removedSign` `#dc2847` | Make the minus stand out without darkening the code background. |
| Nord Dark | `removedSign` `#d27b87` | Lighten the minus where changed lines share the panel background. |
| Aura Dark, saved Aura Light and Catppuccin Dark | `addedGutter` `#93bda5` | Mark additions beside the dark code area without turning the number column green. |
| OpenCode Dark and Tokyo Night Dark | `addedGutter` `#93bec2` | Keep a teal accent beside the plus even when added code uses a gray background. |
| Carbonfox Dark, Flexoki Dark, Night Owl Dark, Osaka Jade Dark and Vesper Dark | `addedGutter` `#93bda5`, `removedGutter` `#c99b9e` | Tint the numbers where added and removed code share a black background in 256 colors. |
| Catppuccin Macchiato Dark and saved Light, Dracula Dark, Monokai Dark, One Dark and Synthwave84 Dark | `addedGutter` `#b4bab7` | Use a lighter number on the existing green column (index 22). |
| Saved Vesper Light | `addedSign` `#287c65`, `removedSign` `#c26161` | Darken both signs on pale backgrounds. |

Keep the literal `+` and `-` as the primary direction cues. The terminal can shift a tint or turn it gray.
Check the number, sign and code separately before changing a background.
For example, in Osaka Jade Dark a green column (22) would lower the plus sign's contrast from 7.97:1 to 3.02:1.
Tinting the numbers instead keeps the plus legible and distinguishes the two sides without changing the code background.

When adding a theme, start with normal Pi conversion for every background.
See [Choosing card backgrounds for 256-color terminals](indexed-backgrounds.md) before adding any `indexedBackgrounds` entries.
These entries select a terminal index after the RGB roles have been authored. They never change the RGB inputs used for compositing.

## Original 44-region TUI approximation

The 44 common regions start from the established TUI-derived mapping.
Palette-specific foregrounds distinguish neighboring roles and improve comment contrast without replacing the donor's attributes.
The receiver, member, call and macro-name regions use the static accents below, not TUI donor roles.
This table approximates the colors and typography of TUI `getSyntaxRules`, not its parser or renderer.
Color names below are fields in the resolved TUI theme. Any region not listed in a special row uses an empty attribute list.

| Common region(s) | TUI color | Attributes |
|---|---|---|
| `syntax-comment` | `syntaxComment` | italic |
| `syntax-regexp`, `syntax-keyword`, `syntax-escape`, `syntax-preprocessor` | `syntaxKeyword` | keyword/preprocessor italic; regexp/escape plain |
| `syntax-string`, `syntax-string-delimiter` | `syntaxString` | none |
| `syntax-primitive`, `syntax-command` | `syntaxFunction` | none |
| `syntax-operator` | `syntaxOperator` | none |
| `syntax-variable`, `syntax-property`, `syntax-parameter` | `syntaxVariable` | none |
| `syntax-type` | `syntaxType` | none |
| `syntax-constant`, `syntax-number`, `syntax-language-constant` | `syntaxNumber` | none |
| `syntax-punctuation` | `syntaxPunctuation` | none |
| `syntax-warning`, `syntax-critical` | `warning`, `error` | bold |
| `syntax-diff-add`, `syntax-diff-delete`, `syntax-diff-unknown` | `diffAdded`, `diffRemoved`, `diffContext` | none |
| `syntax-function-builtin`, `syntax-tag` | `error` | none |
| `syntax-attribute` | `warning` | none |
| `syntax-diff-header` | `diffHunkHeader` | none |
| `markdown-heading`, `markdown-heading-marker` | `markdownHeading` | bold |
| `markdown-link`, `markdown-image` | `markdownLink` | underline |
| `markdown-link-text`, `markdown-image-text`, `markdown-link-delimiter` | `markdownLinkText` | underline |
| `markdown-code`, `markdown-code-block`, `markdown-code-delimiter`, `markdown-code-fence` | `markdownCode` | none |
| `markdown-block-quote`, `markdown-quote-border` | `markdownBlockQuote` | italic |
| `markdown-strong` | `markdownStrong` | bold |
| `markdown-horizontal-rule` | `markdownHorizontalRule` | none |
| `markdown-list-item`, `markdown-list-enumeration` | `markdownListItem` | none |

### Comment foregrounds

The generator resolves `syntaxComment` even when it replaces the foreground for `syntax-comment`.
The replacement applies to that region in both color modes, including outside diffs.
It preserves italics and does not recolor Markdown quotes, service text or other regions that happen to use the same RGB value.

Check comments beside punctuation and code on the ordinary panel, unchanged rows, additions and deletions.
In Cursor Dark the original `#616161` was faint even on the ordinary panel (2.97:1).
The replacement `#8a8a8a` gives 5.34:1 there and 4.05:1 on additions in Truecolor.
If only a converted background causes the loss, prefer a [targeted background exception](indexed-backgrounds.md#diff-backgrounds).

### Text contrast

The generator applies foreground overrides by region, not by matching a shared source color.
For example, HTML tags and YAML keys use `syntax-tag`; changing `syntax-property` would miss those keys.
Check both formats alongside attributes, strings and numeric values.

| Palette | Regions | Foreground |
|---|---|---|
| Nord Dark, Solarized Dark, Dracula Light | `syntax-tag`, `syntax-function-builtin`, `syntax-critical` | `#d9737e`, `#ec423f`, `#c52e22` respectively |
| Solarized Dark | `syntax-number`, `syntax-constant`, `syntax-language-constant` | `#e14490` |
| Solarized Dark | `markdown-strong` | `#da5a25` |
| Solarized Dark | `markdown-link-text`, `markdown-image-text` | `#757acd` |
| Zenburn Dark | `markdown-code`, `markdown-code-block` | `#9fbf9f` |

Quote text uses `markdown-block-quote` independently of the `>` marker and ordinary comments.
The Dark variants with separate quote text overrides are Cursor, Kanagawa, Material, One Dark, Osaka Jade, Palenight and Solarized.
Code fences, link delimiters and horizontal rules retain their own colors.

Check the emitted foreground against all four code backgrounds in both modes.
For example, Dracula Light uses a deeper red so Pi emits index 160 for tags rather than orange 166.
This also keeps tags distinct from the deletion sign at index 124.

### Selected neighboring-role foreground overrides

`scripts/themes/syntax-region-overrides.json` records the contrast adjustments for syntax and Markdown as well as the eleven neighboring-role substitutions below.
The generator retains the donor's attributes. These substitutions do not affect Follow Pi or change the source fixtures.

| Palette | Region | Foreground | Neighboring regions checked |
|---|---|---|---|
| `aura-dark` | `syntax-type` | `#c5a0ff` | `syntax-parameter`, `syntax-variable` |
| `aura-dark` | `syntax-primitive` | `#efb1ff` | `syntax-parameter`, `syntax-variable`, revised `syntax-type` |
| `github-dark` | `syntax-type` | `#ffab66` | `syntax-parameter`, `syntax-variable` |
| `github-light` | `syntax-type` | `#a0261b` | `syntax-parameter`, `syntax-variable` |
| `gruvbox-dark` | `syntax-type` | `#72c77c` | `syntax-parameter`, `syntax-variable` |
| `mercury-dark` | `syntax-type` | `#9addf6` | `syntax-parameter`, `syntax-variable` |
| `mercury-light` | `syntax-type` | `#005f75` | `syntax-parameter`, `syntax-variable` |
| `nord-dark` | `syntax-type` | `#c0e4c2` | `syntax-parameter`, `syntax-variable` |
| `everforest-dark` | `syntax-number` | `#ffa982` | `syntax-parameter` |
| `everforest-dark` | `syntax-attribute` | `#ffa982` | `syntax-tag` |
| `flexoki-light` | `syntax-attribute` | `#994d76` | `syntax-tag` |

The palette regression checks these 20 selected pairings in both modes by comparing the foreground sequences emitted by the prepared Pi color encoder. It does not apply a universal contrast threshold.

The collapsed local taxonomy cannot express every TUI scope difference. For example, TUI's `tag.attribute` uses `syntaxKeyword`, while the common `syntax-attribute` category also contains general `attribute`/`annotation`, which use `warning`; the common semantic vocabulary has no narrower tag-attribute slot. Built-in markdown list markers use `markup.list`, so both local list categories use `markdownListItem` rather than treating TUI's separately exposed but unused `markdownListEnumeration` theme color as a donor. Likewise the common categories share TUI colors where their original grammar distinctions are unavailable; link delimiter underline is later cleared by the existing classifier's delimiter rule. The TUI donor mapping does not add GUI-derived marker shades.

Other deliberate collapses remain.
Only [selected invocation contexts](follow-pi.md#programming-languages-and-source-diff-syntax) use `syntax-call`.
Other calls may still use generic variable or function colors.
Specialized import/function/type keywords versus the generic italic keyword category, and builtin versus ordinary type/variable/constant owners also remain collapsed.
One heading category cannot express the TUI level-one-only underline.
Existing emphasis and strikethrough are independent font modifiers, not additional foreground categories, so the palette cannot supply their separate TUI foregrounds.
Per-token backgrounds such as inline-code backgrounds are likewise outside the semantic binding contract.
These remaining distinctions cannot be reconstructed by replacing palette data alone.

The [palette reference](palettes.md) defines the data format, validation and runtime loading contract.

## Static semantic accents

`scripts/themes/semantic-accents.json` stores a foreground and an empty attribute list for each of the four accents in all 64 palettes.
The offline generator copies these values directly; it does not search colors at runtime or infer them from a TUI role.
The receiver, member and call accents stay near each palette's function hue while separating neighboring syntax colors
and maintaining contrast on fixed card surfaces.
This is a palette-specific design choice, not a universal contrast threshold.

Revision 5 adds `syntax-macro-name` as the last region, leaving existing indices unchanged.
It has its own entry with the same initial color as `syntax-member`.
This separates `SCALE` from both `#define` and `3` in `#define SCALE 3` without relying on font weight.
Using the ordinary variable color instead would merge `lower` and `Twice` in `#define lower Twice(1)`.
Changing a member color does not implicitly recolor macros.
The 28 card roles and pinned TUI source inputs remain unchanged.

## Third-party notices for Light palette adaptations

The combined notice below records external donor values from these three pinned sources, not all eleven Light adaptations.
The other eight adaptations use local OpenCode inputs, as listed above.
See the pinned [Dracula Theme MIT license](https://github.com/dracula/dracula-theme/blob/f7dd2bb6a8a35637a398e8a8a3a0bab5174aa18d/LICENSE), [Kanagawa MIT license](https://github.com/rebelot/kanagawa.nvim/blob/bb85e4bfc8d89b0e62c8fa53ccdd13d12e2f77b3/LICENSE), and [Night Owl MIT license](https://github.com/sdras/night-owl-vscode-theme/blob/cc291eba7976b20d7c66bde6883c27b902196b07/LICENSE.md).
Their pinned files share the same MIT permission and warranty text.
The block below preserves each upstream copyright notice.
```text
MIT License

Copyright (c) 2023 Dracula Theme
Copyright (c) 2021 Tommaso Laurenzi
Copyright (c) 2018 Sarah Drasner

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```