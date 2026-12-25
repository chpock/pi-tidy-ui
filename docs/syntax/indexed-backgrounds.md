# Choosing card backgrounds for 256-color terminals

Start a new bundled theme with `"indexedBackgrounds": {}`.
Pi normally converts each RGB foreground and background to the terminal's output mode.
Override a background only if that conversion makes the card harder to read and a specific terminal color works better across the affected surface.
The map is a list of exceptions, not a second copy of the theme.

## Why conversion alone can fail

Pi converts one color at a time. It does not know which text has to remain readable on a particular background.
The conventional 256-color palette has a color cube with just six levels per channel (0, 95, 135, 175, 215 and 255), plus a finer grayscale ramp.
In Pi TUI 1.0.1 and 1.11.0, the RGB encoder considers that ramp only when the largest and smallest channels differ by less than 10.
This is an observation about those encoders, not a rule for pi-tidy-ui to implement.

For example, Nord Dark's panel `#3b4252` has channels 59, 66 and 82.
Their spread is 23, so the encoder maps all three to 95: index 59, `#5f5f5f`.
The panel becomes much lighter. Changing the original RGB to force a different conversion would also change Truecolor.
Replacing Pi's conversion globally would affect other themes, including ones that already work well.

To isolate the cause, compare the same variable on the same panel. Convert the text and the background separately, then together:

| Nord Dark experiment | Text | Panel | Contrast |
|---|---|---|---:|
| Original RGB | `#8fbcbb` | `#3b4252` | 4.83:1 |
| Convert only the text | `#87afaf` | `#3b4252` | 4.21:1 |
| Convert only the panel | `#8fbcbb` | `#5f5f5f` | 3.06:1 |
| Convert both normally | `#87afaf` | `#5f5f5f` | 2.67:1 |
| Keep the converted text and select index 237 | `#87afaf` | `#3a3a3a` | 4.76:1 |

The two mixed rows are diagnostic calculations, not terminal modes.
If the foreground alone causes the loss, investigate its assignment instead.
A different background cannot separate two tokens emitted with the same foreground and typography.

## Current choices

The ratios below use the emitted `syntax-variable` color and Pi's conventional indexed RGB values.
A terminal can redefine its palette, so these numbers do not describe every display.

| Variant | Panel RGB | Default index → chosen index | Variable contrast | Backgrounds covered |
|---|---|---|---|---|
| Nord Dark | `#3b4252` | 59 → 237 (`#3a3a3a`) | 2.67 → 4.76 | All 28 roles |
| Everforest Dark | `#333c43` | 59 → 237 (`#3a3a3a`) | 2.34 → 4.17 | 20 ordinary roles plus `contextCode` and `contextGutter` |
| Solarized Dark | `#073642` | 23 → 236 (`#303030`) | 2.67 → 4.70 | All 28 roles |

- **Nord:** index 238 (`#444444`) is closer to the original panel in OKLab, but comments reach only 2.84:1 there, compared with 3.31:1 on 237.
- **Everforest:** index 237 stays close to the original panel and keeps comments and numbers readable.
  Use 235 behind added code to distinguish it from context. Leave the number and sign columns and the deletion body to Pi.
- **Solarized:** the cube has no darker teal than `#005f5f` with both green and blue above red.
  Index 236 sacrifices the teal tint for text legibility. The stripe stands out less against the panel.
  With the adjusted comment foreground (66), comments reach 3.33:1 on this background.
  In Nord and Solarized the diff surfaces intentionally follow the panel here. This is an explicit choice, not a rule to replace matching RGB values.

### Diff backgrounds

Check three surfaces separately: the code and its trailing spaces, the line number, and the sign.
The last two share a column but have separate roles. Change both backgrounds to keep the column continuous.

| Variant | Roles | Default index → chosen index | Reason |
|---|---|---|---|
| Gruvbox Light | `addedCode`, `addedGutter`, `addedSign` | 187 → 194 | Separate additions from context. |
| Gruvbox Light | `removedCode`; `removedGutter`, `removedSign` | 187 → 224; 181 → 224 | Give the whole deletion a pink background instead of marking only the number column. |
| Tokyo Night Light | `addedCode`, `addedGutter`, `addedSign` | 188 → 194 | Keep context gray and make additions green. |
| Cursor Dark and GitHub Dark | `addedCode` | 22 → 236 | Use dark gray behind syntax colors. Keep green behind the number and `+` so additions remain easy to locate. |
| Mercury Dark | `removedGutter`, `removedSign` | 59 → 53 | Match the deletion body and improve contrast for the number and `-`. |
| Aura Dark and saved Aura Light | `addedCode` | 59 → 236 | Keep the comment legible on additions without making it too bright on the panel. |
| Catppuccin, Catppuccin Macchiato, Cobalt2, Dracula, Material, Monokai, One Dark, Palenight and Synthwave84 (Dark); saved Catppuccin Macchiato Light | `addedCode` | 22 → 236 | Darken the code area without changing the number column background. |
| OpenCode Dark and Tokyo Night Dark | `addedCode` | 23 → 236 | Keep the original comment color and distinguish additions with the number and sign. |
| Everforest Dark | `addedCode` | 23 → 235 | Keep added code darker than context (237). |
| Zenburn Dark | `addedCode`; `removedCode`; `addedGutter`, `addedSign` | 59 → 237; 59 → 52; 59 → 22 | Separate two previously identical fills and keep a green addition column. |

OpenCode Dark illustrates why changing the comment color is sometimes unnecessary.
The comment stays `#808080` at index 244. Its contrast on added code drops from 3.44:1 in Truecolor to 1.90:1 on index 23.
Changing only the code background to 236 restores 3.34:1 without brightening comments on unchanged lines.

Check how readers locate the addition after losing a green or teal fill.
In Catppuccin Dark, a green number column (22) would reduce the original number's contrast from 6.11:1 to 2.32:1.
Keeping the black column (16) and tinting the number instead gives 8.78:1 next to the green plus.

Vercel Light illustrates when to leave the map empty. Both context and removed code convert to white (231).
Extending the pink number column (224) across a deletion would reduce contrast for all 47 syntax regions.
Keep the pink column and strengthen the minus sign instead.
The [card role donors](opencode-tui-mapping.md#card-role-donors) describe the separate foreground choices for both terminal modes.

In a split diff, alignment space on the shorter side uses `empty` across the entire pane width for that row.
A real blank addition or deletion still has a number and sign. Check both directions before treating an empty area as a missing background.

## Adding or revising a theme

1. **Generate the RGB baseline first.** Follow the [TUI authoring guide](opencode-tui-mapping.md) for the source variant, alpha compositing, role assignments and accents.
   Evaluate Dark and Light separately. Do not copy another variant's exceptions or edit generated files under `src/themes/palettes/` by hand.
2. **Measure the emitted pair.** Use the prepared Pi graph's `foregroundAnsi` and `backgroundAnsi` with `rgbColor` in `truecolor` and `256color`.
   Read the index from the emitted `38;5;n` or `48;5;n` sequence and obtain its model RGB with `colorToRgb(indexedColor(n))`.
   Use `luminance` and `contrast` in `src/syntax/pi-color.ts` for the four comparisons above.
   Check the actual terminal cells too. A generic nearest-color converter does not reproduce Pi's selection.
3. **Compare candidates on whole cards.** Consider standard indices 16–255; avoid the terminal's configurable base colors 0–15.
   Start with colors close to the authored background in OKLab. Compare brightness, hue and text contrast, not distance alone.
   Inspect syntax, comments, line numbers, Markdown, service messages, warnings and errors. Check both normal and changed lines in unified and split diffs.
   The external stripe resets its background to the terminal default. Comparing its ink to the panel measures edge separation, not its contrast against the terminal.
   Use 3:1 only to locate examples worth inspecting. There is no universal pass threshold or runtime contrast adjustment.
4. **Record only justified exceptions.** In `scripts/themes/opencode-tui.mjs`, select the concrete variant and the card roles that own each affected surface.
   Keep code and its padding consistent. Decide separately for context, added and removed code, gutters and signs.
   Record the original conversion, chosen index, affected roles and any compromise in this guide.
   Keep the map empty if ordinary conversion is adequate. Never add a theme-name branch to the renderer.
5. **Regenerate and verify.** Run `node scripts/themes/opencode-tui.mjs --write`, inspect the asset diff, then run `node scripts/themes/opencode-tui.mjs --check`.
   Verify the [asset contract](palettes.md#bundled-owned-palette-data) and [palette tests](../testing/syntax-palettes.md) using isolated inputs as described in [Testing](../testing.md).
   Check unchanged Truecolor, exact selected indices, untouched roles and an unaffected theme. Compare live and restored cards and verify that warm rendering does not repeat preparation.
   Recheck the exception when the source colors or Pi encoder change. Remove it if normal conversion now gives the better result.
