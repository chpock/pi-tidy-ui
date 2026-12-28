import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { foregroundAnsi, rgbColor } from '@earendil-works/pi-tui';
import { THEME_CATALOGUE, THEME_FAMILIES, themeEntry, themeFamilyId } from '../../../../src/themes/catalogue.ts';
import { SEMANTIC_REGIONS } from '../../../../src/appearance/semantic-regions.ts';

type SourceColor = { r: number; g: number; b: number; a: number };
type AuthoringModule = {
  generatePalette: (...args: any[]) => any;
  resolveColorValue: (theme: any, value: any, variant: string) => SourceColor;
  replaceCatalogueBlock: (source: string, replacement: string) => string;
  validateSemanticAccents: (value: unknown) => void;
};
const authoringUrl = new URL('../../../../scripts/themes/opencode-tui.mjs', import.meta.url).href;
const { generatePalette, resolveColorValue, replaceCatalogueBlock, validateSemanticAccents } = await import(authoringUrl) as AuthoringModule;
const fixtureRoot = fileURLToPath(new URL('../../../fixtures/opencode-tui/', import.meta.url));
const sourceRoot = join(fixtureRoot, 'assets');
const metadata = JSON.parse(readFileSync(join(fixtureRoot, 'metadata.json'), 'utf8'));
const LIGHT_OVERLAYS: Record<string, Record<string, string>> = JSON.parse(readFileSync(new URL('../../../../scripts/themes/light-overlays.json', import.meta.url), 'utf8'));
const SEMANTIC_ACCENTS: Record<string, Record<string, { foreground: string; attributes: string[] }>> =
  JSON.parse(readFileSync(new URL('../../../../scripts/themes/semantic-accents.json', import.meta.url), 'utf8'));
const REGION_COLOR_OVERRIDES: Record<string, Record<string, string>> =
  JSON.parse(readFileSync(new URL('../../../../scripts/themes/syntax-region-overrides.json', import.meta.url), 'utf8'));
const SEMANTIC_ACCENT_REGIONS = ['syntax-receiver', 'syntax-member', 'syntax-call', 'syntax-macro-name'] as const;
const APPROVED_REGION_OVERRIDES = {
  'aura-dark': { 'syntax-comment': '#929292', 'syntax-type': '#c5a0ff', 'syntax-primitive': '#efb1ff' },
  'aura-light': { 'syntax-comment': '#929292' },
  'cursor-dark': { 'syntax-comment': '#8a8a8a', 'markdown-block-quote': '#7c7c7c' },
  'dracula-dark': { 'syntax-comment': '#8393c5' },
  'dracula-light': { 'syntax-tag': '#c52e22', 'syntax-function-builtin': '#c52e22', 'syntax-critical': '#c52e22' },
  'github-dark': { 'syntax-type': '#ffab66' },
  'github-light': { 'syntax-type': '#a0261b' },
  'gruvbox-dark': { 'syntax-type': '#72c77c' },
  'mercury-dark': { 'syntax-type': '#9addf6' },
  'mercury-light': { 'syntax-type': '#005f75' },
  'nord-dark': { 'syntax-type': '#c0e4c2', 'syntax-tag': '#d9737e', 'syntax-function-builtin': '#d9737e', 'syntax-critical': '#d9737e' },
  'everforest-dark': { 'syntax-comment': '#8e998c', 'syntax-number': '#ffa982', 'syntax-attribute': '#ffa982' },
  'everforest-light': { 'syntax-comment': '#777e75' },
  'flexoki-dark': { 'syntax-comment': '#7b7a75' },
  'flexoki-light': { 'syntax-attribute': '#994d76' },
  'kanagawa-dark': { 'syntax-comment': '#87867d', 'markdown-block-quote': '#7e7d75' },
  'kanagawa-light': { 'syntax-comment': '#756e61' },
  'material-dark': { 'syntax-comment': '#77939f', 'markdown-block-quote': '#748e9a' },
  'material-light': { 'syntax-comment': '#62747c' },
  'matrix-light': { 'syntax-comment': '#596959' },
  'monokai-dark': { 'syntax-comment': '#8f8a73' },
  'one-dark-dark': { 'syntax-comment': '#848b96', 'markdown-block-quote': '#888f9c' },
  'one-dark-light': { 'syntax-comment': '#707178' },
  'orng-light': { 'syntax-comment': '#717171' },
  'osaka-jade-dark': { 'syntax-comment': '#757c74', 'markdown-block-quote': '#74897c' },
  'palenight-dark': { 'syntax-comment': '#818aad', 'markdown-block-quote': '#959cc3' },
  'palenight-light': { 'syntax-comment': '#697791' },
  'rosepine-dark': { 'syntax-comment': '#817d96' },
  'rosepine-light': { 'syntax-comment': '#787275' },
  'solarized-dark': {
    'syntax-comment': '#71858a', 'syntax-tag': '#ec423f', 'syntax-function-builtin': '#ec423f', 'syntax-critical': '#ec423f',
    'syntax-number': '#e14490', 'syntax-language-constant': '#e14490', 'syntax-constant': '#e14490',
    'markdown-strong': '#da5a25', 'markdown-link-text': '#757acd', 'markdown-image-text': '#757acd', 'markdown-block-quote': '#7f959c',
  },
  'solarized-light': { 'syntax-comment': '#777f7f' },
  'vesper-light': { 'syntax-comment': '#767676' },
  'zenburn-dark': { 'syntax-comment': '#a0b99b', 'markdown-code': '#9fbf9f', 'markdown-code-block': '#9fbf9f' },
} as const;
const TYPE_PALETTE_IDS = [
  'aura-dark', 'github-dark', 'github-light', 'gruvbox-dark', 'mercury-dark', 'mercury-light', 'nord-dark',
] as const;
const TYPE_REGION_PAIRS = [
  ['syntax-type', 'syntax-parameter'], ['syntax-type', 'syntax-variable'],
] as const;
const OUTPUT_MODES = ['truecolor', '256color'] as const;

function emittedAnsi(hex: string, mode: typeof OUTPUT_MODES[number]): string {
  const channels = [1, 3, 5].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16));
  return foregroundAnsi(rgbColor(channels[0]!, channels[1]!, channels[2]!), mode);
}

test('approved neighboring syntax colors remain distinct after Pi encoding in both modes', () => {
  const pairs: Array<readonly [string, string, string]> = [
    ...TYPE_PALETTE_IDS.flatMap(id => TYPE_REGION_PAIRS.map(([left, right]) => [id, left, right] as const)),
    ['aura-dark', 'syntax-primitive', 'syntax-parameter'],
    ['aura-dark', 'syntax-primitive', 'syntax-variable'],
    ['aura-dark', 'syntax-primitive', 'syntax-type'],
    ['everforest-dark', 'syntax-number', 'syntax-parameter'],
    ['everforest-dark', 'syntax-attribute', 'syntax-tag'],
    ['flexoki-light', 'syntax-attribute', 'syntax-tag'],
  ];
  const palettes = new Map([...new Set(pairs.map(([id]) => id))].map(id => [id, paletteFile(id)]));
  const mismatches: string[] = [];
  for (const mode of OUTPUT_MODES) {
    for (const [id, left, right] of pairs) {
      const palette = palettes.get(id)!;
      const leftAnsi = emittedAnsi(palette.regions[left].foreground, mode);
      const rightAnsi = emittedAnsi(palette.regions[right].foreground, mode);
      if (leftAnsi === rightAnsi) mismatches.push(`${id}/${mode}: ${left} and ${right} both emit ${JSON.stringify(leftAnsi)}`);
    }
  }
  assert.deepEqual(mismatches, [], mismatches.join('\n'));
});

test('Dracula Light tags, built-ins and critical text stay distinct from the deletion sign in both modes', () => {
  const { regions, roles } = paletteFile('dracula-light');
  for (const mode of OUTPUT_MODES) {
    const deletion = emittedAnsi(roles.removedSign.foreground, mode);
    for (const name of ['syntax-tag', 'syntax-function-builtin', 'syntax-critical']) {
      const text = emittedAnsi(regions[name].foreground, mode);
      assert.notEqual(text, deletion, `${name}/${mode}`);
      if (mode === '256color') assert.equal(text, '\x1b[38;5;160m', name);
    }
  }
});

test('diff sign RGB adjustments preserve the indexed signs and line numbers, including Gruvbox Light', () => {
  for (const [id, direction, sign, gutter] of [
    ['rosepine-dark', 'added', 66, 103], ['zenburn-dark', 'added', 108, 252],
    ['solarized-dark', 'removed', 166, 103], ['gruvbox-light', 'added', 100, 59],
  ] as const) {
    const { roles } = paletteFile(id);
    assert.equal(emittedAnsi(roles[`${direction}Sign`].foreground, '256color'), `\x1b[38;5;${sign}m`, `${id} sign`);
    assert.equal(emittedAnsi(roles[`${direction}Gutter`].foreground, '256color'), `\x1b[38;5;${gutter}m`, `${id} line number`);
  }
});

const ROLE_NAMES = [
  'panel', 'plain', 'code', 'output', 'empty', 'padding', 'service', 'muted', 'footer', 'reminder', 'overflow',
  'diagnostic', 'title', 'prompt', 'frame', 'error', 'errorFrame', 'warning', 'gutter', 'numbers', 'contextCode',
  'contextGutter', 'addedCode', 'removedCode', 'addedGutter', 'removedGutter', 'addedSign', 'removedSign',
];
const EVERFOREST_INDEXED_BACKGROUND_ROLES = [
  'panel', 'plain', 'code', 'output', 'empty', 'padding', 'service', 'muted', 'footer', 'reminder', 'overflow',
  'diagnostic', 'title', 'prompt', 'frame', 'error', 'errorFrame', 'warning', 'gutter', 'numbers', 'contextCode',
  'contextGutter',
];
const INDEXED_BACKGROUND_GROUPS: Record<string, { index: number; roles: readonly string[] }> = {
  'nord-dark': { index: 237, roles: ROLE_NAMES },
  'everforest-dark': { index: 237, roles: EVERFOREST_INDEXED_BACKGROUND_ROLES },
  'solarized-dark': { index: 236, roles: ROLE_NAMES },
};
const APPROVED_DIFF_INDEXED_BACKGROUND_OVERRIDES: Record<string, Record<string, number>> = {
  'aura-dark': { addedCode: 236 },
  'aura-light': { addedCode: 236 },
  'catppuccin-dark': { addedCode: 236 },
  'catppuccin-macchiato-dark': { addedCode: 236 },
  'catppuccin-macchiato-light': { addedCode: 236 },
  'cobalt2-dark': { addedCode: 236 },
  'cursor-dark': { addedCode: 236 },
  'dracula-dark': { addedCode: 236 },
  'everforest-dark': { addedCode: 235 },
  'github-dark': { addedCode: 236 },
  'gruvbox-light': { addedCode: 194, addedGutter: 194, addedSign: 194, removedCode: 224, removedGutter: 224, removedSign: 224 },
  'material-dark': { addedCode: 236 },
  'mercury-dark': { removedGutter: 53, removedSign: 53 },
  'monokai-dark': { addedCode: 236 },
  'one-dark-dark': { addedCode: 236 },
  'opencode-dark': { addedCode: 236 },
  'palenight-dark': { addedCode: 236 },
  'synthwave84-dark': { addedCode: 236 },
  'tokyonight-dark': { addedCode: 236 },
  'tokyonight-light': { addedCode: 194, addedGutter: 194, addedSign: 194 },
  'zenburn-dark': { addedCode: 237, removedCode: 52, addedGutter: 22, addedSign: 22 },
};
const APPROVED_DIFF_ROLE_FOREGROUND_OVERRIDES: Record<string, Record<string, string>> = {
  'aura-dark': { addedGutter: '#93bda5' },
  'aura-light': { addedGutter: '#93bda5' },
  'catppuccin-dark': { addedGutter: '#93bda5' },
  'cursor-dark': { addedGutter: '#b4bab7', addedSign: '#85ce9a' },
  'github-dark': { addedGutter: '#b4b9bc', addedSign: '#60d881' },
  'nord-dark': { removedSign: '#d27b87' },
  'opencode-dark': { addedGutter: '#93bec2' },
  'tokyonight-dark': { addedGutter: '#93bec2' },
  'tokyonight-light': { removedSign: '#cc2549' },
  'vercel-light': { removedSign: '#dc2847' },
  'carbonfox-dark': { addedGutter: '#93bda5', removedGutter: '#c99b9e' },
  'catppuccin-light': { addedSign: '#2b721d' },
  'catppuccin-macchiato-dark': { addedGutter: '#b4bab7' },
  'catppuccin-macchiato-light': { addedGutter: '#b4bab7' },
  'cobalt2-light': { addedSign: '#409343' },
  'dracula-dark': { addedGutter: '#b4bab7' },
  'dracula-light': { removedSign: '#be2f2c' },
  'everforest-light': { addedSign: '#287548', removedSign: '#ce2355' },
  'flexoki-dark': { addedGutter: '#93bda5', removedGutter: '#c99b9e' },
  'flexoki-light': { addedSign: '#5c730a' },
  'gruvbox-dark': { addedGutter: '#a6cba7', removedGutter: '#d4aeb2' },
  'kanagawa-light': { addedSign: '#287548' },
  'material-light': { addedSign: '#6e8c44', removedSign: '#be2f2c' },
  'matrix-dark': { addedGutter: '#93bda5', removedGutter: '#d4aeb2' },
  'matrix-light': { addedSign: '#287548', removedSign: '#c23535' },
  'monokai-dark': { addedGutter: '#b4bab7' },
  'monokai-light': { addedSign: '#6c931e', removedSign: '#ea246b' },
  'nightowl-dark': { addedGutter: '#93bda5', removedGutter: '#c99b9e' },
  'nord-light': { addedSign: '#287548' },
  'one-dark-dark': { addedGutter: '#b4bab7' },
  'one-dark-light': { removedSign: '#c34a3f' },
  'opencode-light': { removedSign: '#9e2f42' },
  'orng-light': { removedSign: '#ce2355' },
  'osaka-jade-dark': { addedGutter: '#93bda5', removedGutter: '#c99b9e' },
  'osaka-jade-light': { addedSign: '#287548', removedSign: '#a52f25' },
  'palenight-light': { addedSign: '#6e8c44', removedSign: '#be2f2c' },
  'rosepine-dark': { addedSign: '#3b8299' },
  'solarized-dark': { removedSign: '#ea3c2f' },
  'solarized-light': { addedSign: '#647300', removedSign: '#cf2f2c' },
  'synthwave84-dark': { addedGutter: '#b4bab7' },
  'synthwave84-light': { addedSign: '#409343', removedSign: '#be2f2c' },
  'vercel-dark': { addedGutter: '#93bda5' },
  'vesper-dark': { addedGutter: '#93bda5', removedGutter: '#c99b9e' },
  'vesper-light': { addedSign: '#287c65', removedSign: '#c26161' },
  'zenburn-dark': { addedSign: '#95bc95' },
  'zenburn-light': { addedGutter: '#247045', removedGutter: '#a42f22' },
};
function expectedIndexedBackgrounds(id: string): Record<string, number> {
  const group = INDEXED_BACKGROUND_GROUPS[id];
  return {
    ...(group ? Object.fromEntries(group.roles.map(role => [role, group.index])) : {}),
    ...(APPROVED_DIFF_INDEXED_BACKGROUND_OVERRIDES[id] ?? {}),
  };
}
const REGION_DONORS: Record<string, readonly [string, string[]]> = {
  'syntax-comment': ['syntaxComment', ['italic']],
  'syntax-regexp': ['syntaxKeyword', []],
  'syntax-string': ['syntaxString', []],
  'syntax-keyword': ['syntaxKeyword', ['italic']],
  'syntax-primitive': ['syntaxFunction', []],
  'syntax-operator': ['syntaxOperator', []],
  'syntax-variable': ['syntaxVariable', []],
  'syntax-property': ['syntaxVariable', []],
  'syntax-type': ['syntaxType', []],
  'syntax-constant': ['syntaxNumber', []],
  'syntax-punctuation': ['syntaxPunctuation', []],
  'syntax-warning': ['warning', ['bold']],
  'syntax-critical': ['error', ['bold']],
  'syntax-diff-add': ['diffAdded', []],
  'syntax-diff-delete': ['diffRemoved', []],
  'syntax-diff-unknown': ['diffContext', []],
  'markdown-heading': ['markdownHeading', ['bold']],
  'markdown-link': ['markdownLink', ['underline']],
  'markdown-link-text': ['markdownLinkText', ['underline']],
  'markdown-code': ['markdownCode', []],
  'markdown-block-quote': ['markdownBlockQuote', ['italic']],
  'markdown-strong': ['markdownStrong', ['bold']],
  'markdown-horizontal-rule': ['markdownHorizontalRule', []],
  'markdown-list-item': ['markdownListItem', []],
  'markdown-list-enumeration': ['markdownListItem', []],
  'markdown-image': ['markdownLink', ['underline']],
  'markdown-image-text': ['markdownLinkText', ['underline']],
  'markdown-code-block': ['markdownCode', []],
  'syntax-number': ['syntaxNumber', []],
  'syntax-language-constant': ['syntaxNumber', []],
  'syntax-parameter': ['syntaxVariable', []],
  'syntax-function-builtin': ['error', []],
  'syntax-command': ['syntaxFunction', []],
  'syntax-escape': ['syntaxKeyword', []],
  'syntax-string-delimiter': ['syntaxString', []],
  'syntax-tag': ['error', []],
  'syntax-attribute': ['warning', []],
  'syntax-preprocessor': ['syntaxKeyword', ['italic']],
  'syntax-diff-header': ['diffHunkHeader', []],
  'markdown-heading-marker': ['markdownHeading', ['bold']],
  'markdown-code-delimiter': ['markdownCode', []],
  'markdown-link-delimiter': ['markdownLinkText', ['underline']],
  'markdown-code-fence': ['markdownCode', []],
  'markdown-quote-border': ['markdownBlockQuote', ['italic']],
};
const ROLE_DONORS: Record<string, readonly [string, string, string[]]> = {
  panel: ['text', 'panel', []], plain: ['text', 'panel', []], code: ['text', 'panel', []],
  output: ['text', 'panel', []], empty: ['textMuted', 'panel', []], padding: ['text', 'panel', []],
  service: ['textMuted', 'panel', []], muted: ['textMuted', 'panel', []], footer: ['textMuted', 'panel', []],
  reminder: ['textMuted', 'panel', []], overflow: ['textMuted', 'panel', []], diagnostic: ['error', 'panel', []],
  title: ['text', 'panel', []], prompt: ['textMuted', 'panel', []], frame: ['background', 'panel', []],
  error: ['error', 'panel', []], errorFrame: ['error', 'panel', ['bold']], warning: ['warning', 'panel', []],
  gutter: ['textMuted', 'panel', []], numbers: ['textMuted', 'panel', []], contextCode: ['text', 'context', []],
  contextGutter: ['diffLineNumber', 'context', []], addedCode: ['text', 'addedCode', []],
  removedCode: ['text', 'removedCode', []], addedGutter: ['diffLineNumber', 'addedGutter', []],
  removedGutter: ['diffLineNumber', 'removedGutter', []], addedSign: ['diffHighlightAdded', 'addedGutter', []],
  removedSign: ['diffHighlightRemoved', 'removedGutter', []],
};

function sourceTheme(family: string): any {
  return JSON.parse(readFileSync(join(sourceRoot, `${family}.json`), 'utf8'));
}

function sourceColor(theme: any, value: any, variant: string, chain: string[] = []): SourceColor {
  if (typeof value === 'number') {
    if (value < 16) {
      const ansi = ['#000000', '#800000', '#008000', '#808000', '#000080', '#800080', '#008080', '#c0c0c0',
        '#808080', '#ff0000', '#00ff00', '#ffff00', '#0000ff', '#ff00ff', '#00ffff', '#ffffff'];
      return sourceColor(theme, ansi[value], variant);
    }
    if (value < 232) {
      const index = value - 16, level = (n: number) => n === 0 ? 0 : n * 40 + 55;
      return { r: level(Math.floor(index / 36)), g: level(Math.floor(index / 6) % 6), b: level(index % 6), a: 255 };
    }
    const gray = (value - 232) * 10 + 8;
    return { r: gray, g: gray, b: gray, a: 255 };
  }
  if (typeof value === 'string') {
    if (value === 'transparent' || value === 'none') return { r: 0, g: 0, b: 0, a: 0 };
    if (value.startsWith('#')) {
      const hex = value.slice(1), expanded = hex.length <= 4 ? [...hex].map(ch => ch + ch).join('') : hex;
      const bytes = expanded.match(/../gu)!.map(part => Number.parseInt(part, 16));
      return { r: bytes[0]!, g: bytes[1]!, b: bytes[2]!, a: bytes[3] ?? 255 };
    }
    assert.equal(chain.includes(value), false, `pinned source reference cycle: ${[...chain, value].join(' -> ')}`);
    const target = theme.defs?.[value] ?? theme.theme?.[value];
    assert.notEqual(target, undefined, `pinned source reference exists: ${value}`);
    return sourceColor(theme, target, variant, [...chain, value]);
  }
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), 'source style has a recognized value');
  assert.notEqual(value[variant], undefined, `source has ${variant} color value`);
  return sourceColor(theme, value[variant], variant, chain);
}

function selectedColor(theme: any, name: string, variant: string, overrides: Record<string, string>): SourceColor {
  const value = overrides[name] ?? theme.theme[name];
  assert.notEqual(value, undefined, `selected TUI input exists: ${name}`);
  const color = sourceColor(theme, value, variant);
  assert.ok(color.a > 0, `selected TUI input is not fully transparent: ${name}`);
  return color;
}

function opaqueColor(theme: any, name: string, variant: string, overrides: Record<string, string>): SourceColor {
  const color = selectedColor(theme, name, variant, overrides);
  assert.equal(color.a, 255, `required source surface is opaque: ${name}`);
  return color;
}

function composite(source: SourceColor, base: SourceColor): SourceColor {
  const mix = (channel: 'r' | 'g' | 'b') => Math.floor((source[channel] * source.a + base[channel] * (255 - source.a) + 127) / 255);
  return { r: mix('r'), g: mix('g'), b: mix('b'), a: 255 };
}

function toHex(color: SourceColor): string {
  return `#${[color.r, color.g, color.b].map(part => part.toString(16).padStart(2, '0')).join('')}`;
}

function expectedPalette(theme: any, variant: string, overrides: Record<string, string>,
  accents: Record<string, { foreground: string; attributes: string[] }>, paletteId: string) {
  const panel = opaqueColor(theme, 'backgroundPanel', variant, overrides);
  const context = opaqueColor(theme, 'diffContextBg', variant, overrides);
  const surface: Record<string, string> = {
    panel: toHex(panel),
    context: toHex(context),
    addedCode: toHex(composite(selectedColor(theme, 'diffAddedBg', variant, overrides), panel)),
    removedCode: toHex(composite(selectedColor(theme, 'diffRemovedBg', variant, overrides), panel)),
    addedGutter: toHex(composite(selectedColor(theme, 'diffAddedLineNumberBg', variant, overrides), context)),
    removedGutter: toHex(composite(selectedColor(theme, 'diffRemovedLineNumberBg', variant, overrides), context)),
  };
  const regions: Record<string, { foreground: string; attributes: string[] }> = Object.fromEntries(
    Object.entries(REGION_DONORS).map(([name, [source, attributes]]) => [name, {
      foreground: toHex(composite(selectedColor(theme, source, variant, overrides), panel)), attributes,
    }]),
  );
  for (const [name, foreground] of Object.entries(REGION_COLOR_OVERRIDES[paletteId] ?? {})) {
    const region = regions[name];
    assert.ok(region, `region override has an existing donor: ${paletteId}/${name}`);
    regions[name] = { ...region, foreground };
  }
  for (const name of SEMANTIC_ACCENT_REGIONS) regions[name] = accents[name]!;
  const roleOverrides = APPROVED_DIFF_ROLE_FOREGROUND_OVERRIDES[paletteId] ?? {};
  const roles = Object.fromEntries(Object.entries(ROLE_DONORS).map(([name, [foregroundName, backgroundName, attributes]]) => {
    const background = surface[backgroundName];
    return [name, {
      foreground: roleOverrides[name] ?? toHex(composite(selectedColor(theme, foregroundName, variant, overrides), sourceColor({}, background, variant))),
      background,
      attributes,
    }];
  }));
  return { regions, roles };
}

function paletteFile(id: string): any {
  return JSON.parse(readFileSync(new URL(`../../../../src/themes/palettes/${id}.json`, import.meta.url), 'utf8'));
}

function upstreamNamesFromIndex() {
  const source = readFileSync(join(fixtureRoot, 'theme-index.ts.txt'), 'utf8');
  const start = source.indexOf('export const DEFAULT_THEMES:');
  assert.notEqual(start, -1, 'the pinned source declares built-in themes');
  const end = source.indexOf('\n}', start);
  assert.notEqual(end, -1, 'the pinned built-in catalogue is delimited');
  const block = source.slice(start, end);
  return [...block.matchAll(/^\s*(?:\["([^"]+)"\]\s*:|([A-Za-z][\w-]*)\s*(?::|,))/gmu)].map(match => match[1] ?? match[2] ?? '');
}

test('semantic accents exactly cover all 64 palettes with separate receiver, member, call and macro name inputs', () => {
  const ids = THEME_CATALOGUE.map(({ id }) => id).sort();
  assert.equal(ids.length, 64);
  assert.deepEqual(Object.keys(SEMANTIC_ACCENTS).sort(), ids);
  assert.doesNotThrow(() => validateSemanticAccents(SEMANTIC_ACCENTS));
  for (const id of ids) {
    const accents = SEMANTIC_ACCENTS[id]!;
    assert.deepEqual(Object.keys(accents).sort(), [...SEMANTIC_ACCENT_REGIONS].sort(), id);
    assert.deepEqual(accents['syntax-macro-name'], accents['syntax-member'], `${id} approved initial macro accent`);
    for (const region of SEMANTIC_ACCENT_REGIONS) {
      const style = accents[region]!;
      assert.deepEqual(Object.keys(style).sort(), ['attributes', 'foreground'], `${id}/${region}`);
      assert.match(style.foreground, /^#[\da-f]{6}$/u, `${id}/${region}`);
      assert.deepEqual(style.attributes, [], `${id}/${region}`);
    }
  }
  const missingPalette = structuredClone(SEMANTIC_ACCENTS);
  delete missingPalette[ids[0]!];
  assert.throws(() => validateSemanticAccents(missingPalette), /exactly the 64 selected palette IDs/u);
  const extraRegion = structuredClone(SEMANTIC_ACCENTS);
  extraRegion[ids[0]!]!.unexpected = { foreground: '#ffffff', attributes: [] };
  assert.throws(() => validateSemanticAccents(extraRegion), /exactly receiver, member, call and macro name/u);
  const independent = structuredClone(SEMANTIC_ACCENTS);
  independent['github-dark']!['syntax-macro-name']!.foreground = '#123456';
  assert.doesNotThrow(() => validateSemanticAccents(independent));
});

test('catalogue is exactly the selected 32 pinned OpenCode TUI families with separate dark/light variants', () => {
  const sourceNames: string[] = metadata.builtinThemeNames;
  assert.equal(metadata.repository, 'anomalyco/opencode');
  assert.equal(metadata.tag, 'v1.19.5');
  assert.equal(metadata.commit, '810c0eba1a7348036f8bdf61e6632d0c36c6876c');
  assert.equal(metadata.themeIndexPath, 'packages/tui/src/theme/index.ts');
  assert.equal(metadata.assetDirectory, 'packages/tui/src/theme/assets');
  assert.deepEqual([...upstreamNamesFromIndex()].sort(), [...sourceNames].sort(), 'fixture metadata follows DEFAULT_THEMES at the pinned source');
  assert.deepEqual(readdirSync(sourceRoot).filter((name: string) => name.endsWith('.json')).sort(), sourceNames.map((name: string) => `${name}.json`).sort());
  assert.deepEqual(metadata.excludedTheme, {
    name: 'lucent-orng',
    reason: 'Both built-in variants use transparent backgrounds for selected required card surfaces; no opaque backdrop is authored for this palette.',
  });
  const excluded = sourceTheme('lucent-orng');
  for (const variant of ['dark', 'light']) {
    assert.equal(sourceColor(excluded, excluded.theme.backgroundPanel, variant).a, 0, `${variant} panel has no authored opaque backdrop`);
    assert.equal(sourceColor(excluded, excluded.theme.diffContextBg, variant).a, 0, `${variant} context surface has no authored opaque backdrop`);
  }

  const selected = sourceNames.filter((name: string) => name !== metadata.excludedTheme.name).sort();
  assert.equal(sourceNames.length, 33);
  assert.equal(selected.length, 32);
  assert.equal(THEME_CATALOGUE.length, 64);
  assert.equal(THEME_FAMILIES.length, 32);
  assert.deepEqual(THEME_FAMILIES.map(theme => theme.id).sort(), selected);
  assert.deepEqual(THEME_CATALOGUE.map(theme => theme.id).sort(), selected.flatMap(family => [`${family}-dark`, `${family}-light`]).sort());
  for (const family of selected) {
    for (const variant of ['dark', 'light']) {
      const id = `${family}-${variant}`;
      assert.ok(themeEntry(id), `${id} resolves as an owned concrete entry`);
      assert.equal(themeFamilyId(id), family);
    }
  }
  for (const removed of ['amoled', 'oc-2', 'onedarkpro', 'shadesofpurple', 'lucent-orng']) {
    assert.equal(themeFamilyId(removed), undefined);
    assert.equal(themeFamilyId(`${removed}-dark`), undefined);
  }
  assert.equal(themeFamilyId('opencode-dark'), 'opencode');
  assert.equal(themeEntry('opencode-dark')?.label, 'OpenCode Dark');
});

test('all 64 generated v5 palettes retain provenance, exact regions, roles and indexed backgrounds', () => {
  assert.deepEqual(REGION_COLOR_OVERRIDES, APPROVED_REGION_OVERRIDES);
  assert.deepEqual(Object.keys(REGION_DONORS).sort(),
    SEMANTIC_REGIONS.filter(region => !SEMANTIC_ACCENT_REGIONS.includes(region as typeof SEMANTIC_ACCENT_REGIONS[number])).sort());
  assert.deepEqual(SEMANTIC_REGIONS.slice(-4), SEMANTIC_ACCENT_REGIONS);
  assert.equal(SEMANTIC_REGIONS.length, 48);
  assert.deepEqual(Object.keys(ROLE_DONORS).sort(), [...ROLE_NAMES].sort());
  assert.equal(INDEXED_BACKGROUND_GROUPS['nord-dark']!.roles.length, 28);
  assert.equal(INDEXED_BACKGROUND_GROUPS['everforest-dark']!.roles.length, 22);
  assert.equal(INDEXED_BACKGROUND_GROUPS['solarized-dark']!.roles.length, 28);
  for (const entry of THEME_CATALOGUE) {
    const variant = entry.id.endsWith('-dark') ? 'dark' : 'light';
    const family = entry.id.slice(0, -(variant.length + 1));
    const palette = paletteFile(entry.id);
    const generated = generatePalette(family, palette.label.replace(/ (?:Dark|Light)$/u, ''), variant, sourceTheme(family));
    assert.deepEqual(generated, palette, `${entry.id} generator output matches its checked-in asset`);
    assert.deepEqual(Object.keys(palette).sort(), ['id', 'indexedBackgrounds', 'label', 'regions', 'revision', 'roles', 'source'].sort(), entry.id);
    assert.equal(palette.revision, 5, entry.id);
    assert.deepEqual(palette.indexedBackgrounds, expectedIndexedBackgrounds(entry.id), `${entry.id}/indexed backgrounds`);
    assert.equal(palette.id, entry.id);
    assert.equal(palette.label, entry.label);
    assert.deepEqual(palette.source, {
      repository: metadata.repository,
      commit: metadata.commit,
      path: `${metadata.assetDirectory}/${family}.json`,
      variant,
    }, entry.id);
    assert.deepEqual(Object.keys(palette.regions).sort(), [...SEMANTIC_REGIONS].sort(), entry.id);
    assert.deepEqual(Object.keys(palette.roles).sort(), [...ROLE_NAMES].sort(), entry.id);
    for (const [name, style] of Object.entries(palette.regions) as [string, any][]) {
      assert.deepEqual(Object.keys(style).sort(), ['attributes', 'foreground'], `${entry.id}/${name}`);
      assert.match(style.foreground, /^#[\da-f]{6}$/u, `${entry.id}/${name}`);
      assert.ok(Array.isArray(style.attributes), `${entry.id}/${name}`);
    }
    for (const [name, style] of Object.entries(palette.roles) as [string, any][]) {
      assert.deepEqual(Object.keys(style).sort(), ['attributes', 'background', 'foreground'], `${entry.id}/${name}`);
      assert.match(style.foreground, /^#[\da-f]{6}$/u, `${entry.id}/${name}/foreground`);
      assert.match(style.background, /^#[\da-f]{6}$/u, `${entry.id}/${name}/background`);
      assert.ok(Array.isArray(style.attributes), `${entry.id}/${name}`);
      assert.deepEqual(style.attributes, name === 'errorFrame' ? ['bold'] : [], `${entry.id}/${name}`);
    }
    const expected = expectedPalette(sourceTheme(family), variant, variant === 'light' ? LIGHT_OVERLAYS[family] ?? {} : {},
      SEMANTIC_ACCENTS[entry.id]!, entry.id);
    assert.deepEqual(palette.regions, expected.regions, `${entry.id} region color/font mapping follows primary source`);
    assert.deepEqual(palette.roles, expected.roles, `${entry.id} role colors and surfaces follow primary source`);
  }
});

test('GitHub Dark and Gruvbox Dark keep literal TUI role, syntax and authored diff vectors', () => {
  const github = paletteFile('github-dark');
  assert.deepEqual(github.roles.panel, { foreground: '#c9d1d9', background: '#010409', attributes: [] });
  assert.deepEqual(github.roles.frame, { foreground: '#0d1117', background: '#010409', attributes: [] });
  assert.deepEqual(github.roles.error, { foreground: '#f85149', background: '#010409', attributes: [] });
  assert.deepEqual(github.roles.warning, { foreground: '#e3b341', background: '#010409', attributes: [] });
  assert.deepEqual(github.roles.contextCode, { foreground: '#c9d1d9', background: '#010409', attributes: [] });
  assert.deepEqual(github.roles.contextGutter, { foreground: '#95999e', background: '#010409', attributes: [] });
  assert.deepEqual(github.roles.addedCode, { foreground: '#c9d1d9', background: '#033a16', attributes: [] });
  assert.deepEqual(github.roles.removedCode, { foreground: '#c9d1d9', background: '#67060c', attributes: [] });
  assert.deepEqual(github.roles.addedGutter, { foreground: '#b4b9bc', background: '#033a16', attributes: [] });
  assert.deepEqual(github.roles.removedGutter, { foreground: '#95999e', background: '#67060c', attributes: [] });
  assert.deepEqual(github.roles.addedSign, { foreground: '#60d881', background: '#033a16', attributes: [] });
  assert.deepEqual(github.roles.removedSign, { foreground: '#f85149', background: '#67060c', attributes: [] });
  assert.deepEqual(github.regions['syntax-comment'], { foreground: '#8b949e', attributes: ['italic'] });
  assert.deepEqual(github.regions['syntax-keyword'], { foreground: '#ff7b72', attributes: ['italic'] });
  assert.deepEqual(github.regions['syntax-function-builtin'], { foreground: '#f85149', attributes: [] });
  assert.deepEqual(github.regions['syntax-critical'], { foreground: '#f85149', attributes: ['bold'] });

  const gruvbox = paletteFile('gruvbox-dark');
  assert.deepEqual(gruvbox.roles.panel, { foreground: '#ebdbb2', background: '#3c3836', attributes: [] });
  assert.deepEqual(gruvbox.roles.contextCode, { foreground: '#ebdbb2', background: '#3c3836', attributes: [] });
  assert.deepEqual(gruvbox.roles.contextGutter, { foreground: '#a8a29e', background: '#3c3836', attributes: [] });
  assert.deepEqual(gruvbox.roles.addedCode, { foreground: '#ebdbb2', background: '#32302f', attributes: [] });
  assert.deepEqual(gruvbox.roles.removedCode, { foreground: '#ebdbb2', background: '#322929', attributes: [] });
  assert.deepEqual(gruvbox.roles.addedGutter, { foreground: '#a6cba7', background: '#2a2827', attributes: [] });
  assert.deepEqual(gruvbox.roles.removedGutter, { foreground: '#d4aeb2', background: '#2a2222', attributes: [] });
  assert.deepEqual(gruvbox.roles.addedSign, { foreground: '#b8bb26', background: '#2a2827', attributes: [] });
  assert.deepEqual(gruvbox.roles.removedSign, { foreground: '#fb4934', background: '#2a2222', attributes: [] });
  assert.deepEqual(gruvbox.regions['syntax-comment'], { foreground: '#928374', attributes: ['italic'] });
  assert.deepEqual(gruvbox.regions['syntax-keyword'], { foreground: '#fb4934', attributes: ['italic'] });
});
test('Kanagawa Light preserves its approved removed-sign color', () => {
  const kanagawa = paletteFile('kanagawa-light');
  assert.deepEqual(kanagawa.roles.removedSign, { foreground: '#d61f1f', background: '#f2dada', attributes: [] });
});

test('catalogue replacement refuses a missing closer before the later availability array', () => {
  const start = 'export const THEME_CATALOGUE: readonly ThemeCatalogueEntry[] = Object.freeze([';
  const valid = `${start}\n  { id: 'aura-dark', label: 'Aura Dark' },\n]);\nexport const themeEntry = (id: string) => id;`;
  assert.equal(replaceCatalogueBlock(valid, 'replacement'), 'replacement\nexport const themeEntry = (id: string) => id;');

  const malformed = `${start}\n  { id: 'aura-dark', label: 'Aura Dark' },\nexport const themeEntry = (id: string) => id;\n` +
    `const darkOnlyFamilyIds = new Set([\n  'aura',\n]);`;
  assert.throws(() => replaceCatalogueBlock(malformed, 'replacement'), /bounded THEME_CATALOGUE block/u);
  assert.match(malformed, /darkOnlyFamilyIds/u);
});

test('nonopaque source backgrounds and role foregrounds use the specified single integer composite', () => {
  const cursor = paletteFile('cursor-dark');
  assert.deepEqual(cursor.roles.addedCode, { foreground: '#e4e4e4', background: '#1d3024', attributes: [] });
  assert.deepEqual(cursor.roles.addedGutter, { foreground: '#b4bab7', background: '#1d3024', attributes: [] });
  assert.deepEqual(cursor.roles.removedGutter, { foreground: '#97868d', background: '#35101f', attributes: [] });
  assert.deepEqual(cursor.roles.contextGutter, { foreground: '#878787', background: '#141414', attributes: [] });

  const source = sourceTheme('cursor');
  assert.equal(sourceColor(source, source.theme.diffAddedBg, 'dark').a, 0x33);
  assert.equal(sourceColor(source, source.theme.diffRemovedLineNumberBg, 'dark').a, 0x33);
  assert.equal(sourceColor(source, source.theme.diffLineNumber, 'dark').a, 0x87);
  assert.equal(sourceColor(source, source.theme.backgroundPanel, 'dark').a, 255);
  assert.equal(sourceColor(source, source.theme.diffContextBg, 'dark').a, 255);
});

test('TUI color parser selects modes, follows defs before theme references, and rejects invalid references', () => {
  const theme = { defs: { alias: 'base', base: '#123456' }, theme: { base: '#abcdef' } };
  assert.deepEqual(resolveColorValue(theme, 'alias', 'dark'), { r: 18, g: 52, b: 86, a: 255 });
  assert.deepEqual(resolveColorValue({ defs: {}, theme: { base: '#abcdef' } }, 'base', 'dark'), { r: 171, g: 205, b: 239, a: 255 });
  assert.deepEqual(resolveColorValue(theme, { dark: '#abc', light: '#abcd' }, 'dark'), { r: 170, g: 187, b: 204, a: 255 });
  assert.deepEqual(resolveColorValue(theme, { dark: '#abc', light: '#abcd' }, 'light'), { r: 170, g: 187, b: 204, a: 221 });
  assert.deepEqual(resolveColorValue(theme, '#112233', 'dark'), { r: 17, g: 34, b: 51, a: 255 });
  assert.deepEqual(resolveColorValue(theme, '#11223344', 'dark'), { r: 17, g: 34, b: 51, a: 68 });
  assert.throws(() => resolveColorValue({ defs: {}, theme: {} }, 'absent', 'dark'), /not found/u);
  assert.throws(() => resolveColorValue({ defs: { a: 'b', b: 'a' }, theme: {} }, 'a', 'dark'), /Circular/u);
  assert.throws(() => resolveColorValue(theme, { dark: '#fff' }, 'light'), /variant/u);
  assert.equal(resolveColorValue(theme, 'transparent', 'dark').a, 0, 'the source resolver preserves transparency for the authoring boundary to reject');
  assert.throws(() => generatePalette('example', 'Example', 'dark', { theme: {} }), /missing/u);
  assert.throws(() => generatePalette('example', 'Example', 'dark', { theme: { backgroundPanel: 'transparent' } }), /transparent/u);
  assert.throws(() => generatePalette('example', 'Example', 'dark', { theme: { backgroundPanel: '#ffffff80' } }), /not opaque/u);
  assert.throws(() => generatePalette('example', 'Example', 'dark', {
    defs: { first: 'second', second: 'first' }, theme: { backgroundPanel: 'first' },
  }), /Circular/u);
});
test('region and role overrides still require their pinned TUI donor inputs', () => {
  const regionTheme = structuredClone(sourceTheme('github'));
  delete regionTheme.theme.syntaxType;
  assert.throws(() => generatePalette('github', 'GitHub', 'dark', regionTheme),
    /Required TUI theme input "syntaxType" is missing/u);

  const roleTheme = structuredClone(sourceTheme('github'));
  delete roleTheme.theme.diffHighlightAdded;
  assert.throws(() => generatePalette('github', 'GitHub', 'dark', roleTheme),
    /Required TUI theme input "diffHighlightAdded" is missing/u);
});
