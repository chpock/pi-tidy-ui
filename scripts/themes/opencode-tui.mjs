#!/usr/bin/env node
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const LIGHT_ONLY_OVERLAYS = JSON.parse(readFileSync(join(ROOT, 'scripts/themes/light-overlays.json'), 'utf8'));
const SEMANTIC_ACCENTS = JSON.parse(readFileSync(join(ROOT, 'scripts/themes/semantic-accents.json'), 'utf8'));
const REGION_COLOR_OVERRIDES = JSON.parse(readFileSync(join(ROOT, 'scripts/themes/syntax-region-overrides.json'), 'utf8'));
const INPUT_DIR = join(ROOT, 'tests/fixtures/opencode-tui/assets');
const OUTPUT_DIR = join(ROOT, 'src/themes/palettes');
const COMMIT = '810c0eba1a7348036f8bdf61e6632d0c36c6876c';
const REPOSITORY = 'anomalyco/opencode';
const REGION_ORDER = [
  'syntax-comment', 'syntax-regexp', 'syntax-string', 'syntax-keyword', 'syntax-primitive', 'syntax-operator',
  'syntax-variable', 'syntax-property', 'syntax-type', 'syntax-constant', 'syntax-punctuation', 'syntax-warning',
  'syntax-critical', 'syntax-diff-add', 'syntax-diff-delete', 'syntax-diff-unknown',
  'markdown-heading', 'markdown-link', 'markdown-link-text', 'markdown-code', 'markdown-block-quote', 'markdown-strong',
  'markdown-horizontal-rule', 'markdown-list-item', 'markdown-list-enumeration', 'markdown-image', 'markdown-image-text',
  'markdown-code-block', 'syntax-number', 'syntax-language-constant', 'syntax-parameter', 'syntax-function-builtin',
  'syntax-command', 'syntax-escape', 'syntax-string-delimiter', 'syntax-tag', 'syntax-attribute', 'syntax-preprocessor',
  'syntax-diff-header', 'markdown-heading-marker', 'markdown-code-delimiter', 'markdown-link-delimiter',
  'markdown-code-fence', 'markdown-quote-border', 'syntax-receiver', 'syntax-member', 'syntax-call', 'syntax-macro-name',
];

const FAMILIES = [
  ['aura', 'Aura'], ['ayu', 'Ayu'], ['carbonfox', 'Carbonfox'], ['catppuccin', 'Catppuccin'],
  ['catppuccin-frappe', 'Catppuccin Frappe'], ['catppuccin-macchiato', 'Catppuccin Macchiato'],
  ['cobalt2', 'Cobalt2'], ['cursor', 'Cursor'], ['dracula', 'Dracula'], ['everforest', 'Everforest'],
  ['flexoki', 'Flexoki'], ['github', 'GitHub'], ['gruvbox', 'Gruvbox'], ['kanagawa', 'Kanagawa'],
  ['lucent-orng', 'Lucent Orng'], ['material', 'Material'], ['matrix', 'Matrix'], ['mercury', 'Mercury'],
  ['monokai', 'Monokai'], ['nightowl', 'Night Owl'], ['nord', 'Nord'], ['one-dark', 'One Dark'],
  ['opencode', 'OpenCode'], ['orng', 'Orng'], ['osaka-jade', 'Osaka Jade'], ['palenight', 'Palenight'],
  ['rosepine', 'Rose Pine'], ['solarized', 'Solarized'], ['synthwave84', "Synthwave '84"],
  ['tokyonight', 'Tokyonight'], ['vercel', 'Vercel'], ['vesper', 'Vesper'], ['zenburn', 'Zenburn'],
].filter(([id]) => id !== 'lucent-orng');
// Role groups are explicit: equal authored RGB values do not imply shared surfaces.
const ORDINARY_BACKGROUND_ROLES = Object.freeze([
  'panel', 'plain', 'code', 'output', 'empty', 'padding', 'service', 'muted', 'footer', 'reminder', 'overflow',
  'diagnostic', 'title', 'prompt', 'frame', 'error', 'errorFrame', 'warning', 'gutter', 'numbers',
]);
const DIFF_BACKGROUND_ROLES = Object.freeze([
  'addedCode', 'addedGutter', 'addedSign', 'removedCode', 'removedGutter', 'removedSign',
]);
const CONTEXT_BACKGROUND_ROLES = Object.freeze(['contextCode', 'contextGutter']);
const ALL_CARD_ROLES = Object.freeze([...ORDINARY_BACKGROUND_ROLES, ...DIFF_BACKGROUND_ROLES, ...CONTEXT_BACKGROUND_ROLES]);
const EVERFOREST_BACKGROUND_ROLES = Object.freeze([...ORDINARY_BACKGROUND_ROLES, ...CONTEXT_BACKGROUND_ROLES]);
const INDEXED_BACKGROUND_GROUPS = Object.freeze({
  'nord-dark': Object.freeze({ index: 237, roles: ALL_CARD_ROLES }),
  'everforest-dark': Object.freeze({ index: 237, roles: EVERFOREST_BACKGROUND_ROLES }),
  'solarized-dark': Object.freeze({ index: 236, roles: ALL_CARD_ROLES }),
});
const DIFF_INDEXED_BACKGROUND_OVERRIDES = Object.freeze({
  'aura-dark': Object.freeze({ addedCode: 236 }),
  'aura-light': Object.freeze({ addedCode: 236 }),
  'catppuccin-dark': Object.freeze({ addedCode: 236 }),
  'catppuccin-macchiato-dark': Object.freeze({ addedCode: 236 }),
  'catppuccin-macchiato-light': Object.freeze({ addedCode: 236 }),
  'cobalt2-dark': Object.freeze({ addedCode: 236 }),
  'cursor-dark': Object.freeze({ addedCode: 236 }),
  'dracula-dark': Object.freeze({ addedCode: 236 }),
  'everforest-dark': Object.freeze({ addedCode: 235 }),
  'github-dark': Object.freeze({ addedCode: 236 }),
  'gruvbox-light': Object.freeze({ addedCode: 194, addedGutter: 194, addedSign: 194, removedCode: 224, removedGutter: 224, removedSign: 224 }),
  'material-dark': Object.freeze({ addedCode: 236 }),
  'mercury-dark': Object.freeze({ removedGutter: 53, removedSign: 53 }),
  'monokai-dark': Object.freeze({ addedCode: 236 }),
  'one-dark-dark': Object.freeze({ addedCode: 236 }),
  'opencode-dark': Object.freeze({ addedCode: 236 }),
  'palenight-dark': Object.freeze({ addedCode: 236 }),
  'synthwave84-dark': Object.freeze({ addedCode: 236 }),
  'tokyonight-dark': Object.freeze({ addedCode: 236 }),
  'tokyonight-light': Object.freeze({ addedCode: 194, addedGutter: 194, addedSign: 194 }),
  'zenburn-dark': Object.freeze({ addedCode: 237, removedCode: 52, addedGutter: 22, addedSign: 22 }),
});
const DIFF_ROLE_FOREGROUND_OVERRIDES = Object.freeze({
  'aura-dark': Object.freeze({ addedGutter: '#93bda5' }),
  'aura-light': Object.freeze({ addedGutter: '#93bda5' }),
  'carbonfox-dark': Object.freeze({ addedGutter: '#93bda5', removedGutter: '#c99b9e' }),
  'catppuccin-dark': Object.freeze({ addedGutter: '#93bda5' }),
  'catppuccin-light': Object.freeze({ addedSign: '#2b721d' }),
  'catppuccin-macchiato-dark': Object.freeze({ addedGutter: '#b4bab7' }),
  'catppuccin-macchiato-light': Object.freeze({ addedGutter: '#b4bab7' }),
  'cobalt2-light': Object.freeze({ addedSign: '#409343' }),
  'cursor-dark': Object.freeze({ addedGutter: '#b4bab7', addedSign: '#85ce9a' }),
  'dracula-dark': Object.freeze({ addedGutter: '#b4bab7' }),
  'dracula-light': Object.freeze({ removedSign: '#be2f2c' }),
  'everforest-light': Object.freeze({ addedSign: '#287548', removedSign: '#ce2355' }),
  'flexoki-dark': Object.freeze({ addedGutter: '#93bda5', removedGutter: '#c99b9e' }),
  'flexoki-light': Object.freeze({ addedSign: '#5c730a' }),
  'github-dark': Object.freeze({ addedGutter: '#b4b9bc', addedSign: '#60d881' }),
  'gruvbox-dark': Object.freeze({ addedGutter: '#a6cba7', removedGutter: '#d4aeb2' }),
  'kanagawa-light': Object.freeze({ addedSign: '#287548' }),
  'material-light': Object.freeze({ addedSign: '#6e8c44', removedSign: '#be2f2c' }),
  'matrix-dark': Object.freeze({ addedGutter: '#93bda5', removedGutter: '#d4aeb2' }),
  'matrix-light': Object.freeze({ addedSign: '#287548', removedSign: '#c23535' }),
  'monokai-dark': Object.freeze({ addedGutter: '#b4bab7' }),
  'monokai-light': Object.freeze({ addedSign: '#6c931e', removedSign: '#ea246b' }),
  'nightowl-dark': Object.freeze({ addedGutter: '#93bda5', removedGutter: '#c99b9e' }),
  'nord-dark': Object.freeze({ removedSign: '#d27b87' }),
  'nord-light': Object.freeze({ addedSign: '#287548' }),
  'one-dark-dark': Object.freeze({ addedGutter: '#b4bab7' }),
  'one-dark-light': Object.freeze({ removedSign: '#c34a3f' }),
  'opencode-dark': Object.freeze({ addedGutter: '#93bec2' }),
  'opencode-light': Object.freeze({ removedSign: '#9e2f42' }),
  'orng-light': Object.freeze({ removedSign: '#ce2355' }),
  'osaka-jade-dark': Object.freeze({ addedGutter: '#93bda5', removedGutter: '#c99b9e' }),
  'osaka-jade-light': Object.freeze({ addedSign: '#287548', removedSign: '#a52f25' }),
  'palenight-light': Object.freeze({ addedSign: '#6e8c44', removedSign: '#be2f2c' }),
  'rosepine-dark': Object.freeze({ addedSign: '#3b8299' }),
  'solarized-dark': Object.freeze({ removedSign: '#ea3c2f' }),
  'solarized-light': Object.freeze({ addedSign: '#647300', removedSign: '#cf2f2c' }),
  'synthwave84-dark': Object.freeze({ addedGutter: '#b4bab7' }),
  'synthwave84-light': Object.freeze({ addedSign: '#409343', removedSign: '#be2f2c' }),
  'tokyonight-dark': Object.freeze({ addedGutter: '#93bec2' }),
  'tokyonight-light': Object.freeze({ removedSign: '#cc2549' }),
  'vercel-dark': Object.freeze({ addedGutter: '#93bda5' }),
  'vercel-light': Object.freeze({ removedSign: '#dc2847' }),
  'vesper-dark': Object.freeze({ addedGutter: '#93bda5', removedGutter: '#c99b9e' }),
  'vesper-light': Object.freeze({ addedSign: '#287c65', removedSign: '#c26161' }),
  'zenburn-dark': Object.freeze({ addedSign: '#95bc95' }),
  'zenburn-light': Object.freeze({ addedGutter: '#247045', removedGutter: '#a42f22' }),
});
function indexedBackgroundsFor(id) {
  const group = INDEXED_BACKGROUND_GROUPS[id];
  return {
    ...(group ? Object.fromEntries(group.roles.map(role => [role, group.index])) : {}),
    ...(DIFF_INDEXED_BACKGROUND_OVERRIDES[id] ?? {}),
  };
}
const LIGHT_OVERLAY_FAMILIES = [
  'dracula', 'kanagawa', 'nightowl', 'one-dark', 'gruvbox', 'tokyonight',
  'cursor', 'vercel', 'rosepine', 'catppuccin', 'opencode',
];
const LIGHT_OVERLAY_FAMILY_SET = new Set(LIGHT_OVERLAY_FAMILIES);
const SEMANTIC_ACCENT_REGIONS = Object.freeze(['syntax-receiver', 'syntax-member', 'syntax-call', 'syntax-macro-name']);

export function validateSemanticAccents(accents) {
  const ids = FAMILIES.flatMap(([family]) => ['dark', 'light'].map(variant => `${family}-${variant}`));
  if (!accents || typeof accents !== 'object' || Array.isArray(accents)
    || Object.keys(accents).length !== ids.length || ids.some(id => !Object.hasOwn(accents, id))) {
    throw new Error('Semantic accent table must contain exactly the 64 selected palette IDs');
  }
  for (const id of ids) {
    const entry = accents[id];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)
      || Object.keys(entry).length !== SEMANTIC_ACCENT_REGIONS.length
      || SEMANTIC_ACCENT_REGIONS.some(region => !Object.hasOwn(entry, region))) {
      throw new Error(`Semantic accent entry for "${id}" must contain exactly receiver, member, call and macro name`);
    }
    for (const region of SEMANTIC_ACCENT_REGIONS) {
      const style = entry[region];
      if (!style || typeof style !== 'object' || Array.isArray(style)
        || Object.keys(style).length !== 2 || !Object.hasOwn(style, 'foreground') || !Object.hasOwn(style, 'attributes')
        || typeof style.foreground !== 'string' || !/^#[0-9a-f]{6}$/u.test(style.foreground)
        || !Array.isArray(style.attributes) || style.attributes.length !== 0) {
        throw new Error(`Semantic accent "${id}.${region}" must be canonical RGB with no attributes`);
      }
    }
  }
}

validateSemanticAccents(SEMANTIC_ACCENTS);

const REGION_DONORS = {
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
const SOURCE_COLOR_KEYS = new Set([
  ...Object.values(REGION_DONORS).map(([name]) => name),
  'backgroundPanel', 'background', 'text', 'textMuted', 'diffContextBg', 'diffAddedBg', 'diffRemovedBg',
  'diffAddedLineNumberBg', 'diffRemovedLineNumberBg', 'diffLineNumber', 'diffHighlightAdded', 'diffHighlightRemoved',
]);

const ANSI = [
  '#000000', '#800000', '#008000', '#808000', '#000080', '#800080', '#008080', '#c0c0c0',
  '#808080', '#ff0000', '#00ff00', '#ffff00', '#0000ff', '#ff00ff', '#00ffff', '#ffffff',
];
export function validateLightOnlyOverlays(overlays) {
  if (!overlays || typeof overlays !== 'object' || Array.isArray(overlays)) {
    throw new Error('Light donor table must be an object');
  }
  const families = Object.keys(overlays);
  if (families.length !== LIGHT_OVERLAY_FAMILIES.length || families.some(family => !LIGHT_OVERLAY_FAMILY_SET.has(family))) {
    throw new Error(`Light donor table must contain exactly these family IDs: ${LIGHT_OVERLAY_FAMILIES.join(', ')}`);
  }
  for (const family of LIGHT_OVERLAY_FAMILIES) {
    const entry = overlays[family];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).length === 0) {
      throw new Error(`Light donor table entry for "${family}" must be a non-empty source-token map`);
    }
    for (const [name, value] of Object.entries(entry)) {
      if (!SOURCE_COLOR_KEYS.has(name)) throw new Error(`Unknown source token key "${name}" for "${family}"`);
      if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/u.test(value)) {
        throw new Error(`Invalid canonical RGB color for Light donor "${family}.${name}"`);
      }
    }
  }
}

validateLightOnlyOverlays(LIGHT_ONLY_OVERLAYS);

export function parseHexColor(value) {
  if (typeof value !== 'string' || !/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/iu.test(value)) {
    throw new Error(`Invalid TUI theme color: ${String(value)}`);
  }
  const digits = value.slice(1).toLowerCase();
  const expanded = digits.length <= 4 ? [...digits].map(part => part + part).join('') : digits;
  const hasAlpha = expanded.length === 8;
  const channels = expanded.match(/../gu).map(pair => Number.parseInt(pair, 16));
  return { r: channels[0], g: channels[1], b: channels[2], a: hasAlpha ? channels[3] : 255 };
}

function ansiColor(code) {
  if (!Number.isInteger(code) || code < 0 || code > 255) throw new Error(`Invalid TUI ANSI color: ${code}`);
  if (code < 16) return parseHexColor(ANSI[code]);
  if (code < 232) {
    const index = code - 16;
    const channel = value => value === 0 ? 0 : value * 40 + 55;
    return { r: channel(Math.floor(index / 36)), g: channel(Math.floor(index / 6) % 6), b: channel(index % 6), a: 255 };
  }
  const gray = (code - 232) * 10 + 8;
  return { r: gray, g: gray, b: gray, a: 255 };
}

export function resolveColorValue(theme, value, variant, chain = []) {
  if (typeof value === 'number') return ansiColor(value);
  if (typeof value === 'string') {
    if (value === 'transparent' || value === 'none') return { r: 0, g: 0, b: 0, a: 0 };
    if (value.startsWith('#')) return parseHexColor(value);
    if (chain.includes(value)) throw new Error(`Circular color reference: ${[...chain, value].join(' -> ')}`);
    const target = theme.defs?.[value] ?? theme.theme?.[value];
    if (target === undefined) throw new Error(`Color reference "${value}" not found in defs or theme`);
    return resolveColorValue(theme, target, variant, [...chain, value]);
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (value[variant] === undefined) throw new Error(`Color variant "${variant}" missing`);
    return resolveColorValue(theme, value[variant], variant, chain);
  }
  throw new Error(`Unsupported TUI theme color value: ${String(value)}`);
}

function composite(source, base) {
  const alpha = source.a;
  const channel = key => Math.floor((source[key] * alpha + base[key] * (255 - alpha) + 127) / 255);
  return { r: channel('r'), g: channel('g'), b: channel('b'), a: 255 };
}

function hexColor(color) {
  return `#${[color.r, color.g, color.b].map(channel => channel.toString(16).padStart(2, '0')).join('')}`;
}

function sourcePath(family) {
  return `packages/tui/src/theme/assets/${family}.json`;
}

function themeColors(theme, variant, overrides) {
  const cache = new Map();
  return name => {
    if (!cache.has(name)) {
      const value = overrides?.[name] ?? theme.theme[name];
      if (value === undefined) throw new Error(`Required TUI theme input "${name}" is missing`);
      const color = resolveColorValue(theme, value, variant);
      if (color.a === 0) throw new Error(`Required TUI theme input "${name}" is transparent`);
      cache.set(name, color);
    }
    return cache.get(name);
  };
}

function requireOpaque(color, name) {
  if (color.a !== 255) throw new Error(`Required TUI background "${name}" is not opaque`);
  return color;
}

function flatten(color, background) {
  return color.a === 255 ? color : composite(color, background);
}

function roleStyle(colors, foregroundName, background, attributes, foregroundOverride) {
  // Resolve the pinned donor even when an approved RGB replaces its emitted value.
  const foreground = colors(foregroundName);
  return {
    foreground: foregroundOverride ?? hexColor(flatten(foreground, parseHexColor(background))),
    background,
    attributes,
  };
}

export function generatePalette(family, label, variant, sourceTheme) {
  if (variant !== 'dark' && variant !== 'light') throw new Error(`Unsupported TUI palette variant "${variant}"`);
  const overrides = variant === 'light' ? LIGHT_ONLY_OVERLAYS[family] : undefined;
  const roleOverrides = DIFF_ROLE_FOREGROUND_OVERRIDES[`${family}-${variant}`] ?? {};
  const colors = themeColors(sourceTheme, variant, overrides);
  const panelBase = requireOpaque(colors('backgroundPanel'), 'backgroundPanel');
  const contextBase = requireOpaque(colors('diffContextBg'), 'diffContextBg');
  const panel = hexColor(panelBase);
  const context = hexColor(contextBase);
  const background = (name, base) => hexColor(flatten(colors(name), base));
  const addedBackground = background('diffAddedBg', panelBase);
  const removedBackground = background('diffRemovedBg', panelBase);
  const addedGutterBackground = background('diffAddedLineNumberBg', contextBase);
  const removedGutterBackground = background('diffRemovedLineNumberBg', contextBase);
  const accentEntry = SEMANTIC_ACCENTS[`${family}-${variant}`];
  if (!accentEntry) throw new Error(`Missing semantic accents for "${family}-${variant}"`);
  const regions = {};
  const regionOverrides = REGION_COLOR_OVERRIDES[`${family}-${variant}`] ?? {};
  for (const name of REGION_ORDER) {
    const accent = accentEntry[name];
    if (accent) {
      regions[name] = { foreground: accent.foreground, attributes: [...accent.attributes] };
      continue;
    }
    const donor = REGION_DONORS[name];
    if (!donor) throw new Error(`Missing semantic region source for "${name}"`);
    const [source, attributes] = donor;
    const donorForeground = hexColor(flatten(colors(source), panelBase));
    regions[name] = {
      foreground: regionOverrides[name] ?? donorForeground,
      attributes,
    };
  }
  const roles = {
    panel: roleStyle(colors, 'text', panel, []),
    plain: roleStyle(colors, 'text', panel, []),
    code: roleStyle(colors, 'text', panel, []),
    output: roleStyle(colors, 'text', panel, []),
    empty: roleStyle(colors, 'textMuted', panel, []),
    padding: roleStyle(colors, 'text', panel, []),
    service: roleStyle(colors, 'textMuted', panel, []),
    muted: roleStyle(colors, 'textMuted', panel, []),
    footer: roleStyle(colors, 'textMuted', panel, []),
    reminder: roleStyle(colors, 'textMuted', panel, []),
    overflow: roleStyle(colors, 'textMuted', panel, []),
    diagnostic: roleStyle(colors, 'error', panel, []),
    title: roleStyle(colors, 'text', panel, []),
    prompt: roleStyle(colors, 'textMuted', panel, []),
    frame: roleStyle(colors, 'background', panel, []),
    error: roleStyle(colors, 'error', panel, []),
    errorFrame: roleStyle(colors, 'error', panel, ['bold']),
    warning: roleStyle(colors, 'warning', panel, []),
    gutter: roleStyle(colors, 'textMuted', panel, []),
    numbers: roleStyle(colors, 'textMuted', panel, []),
    contextCode: roleStyle(colors, 'text', context, []),
    contextGutter: roleStyle(colors, 'diffLineNumber', context, []),
    addedCode: roleStyle(colors, 'text', addedBackground, []),
    removedCode: roleStyle(colors, 'text', removedBackground, []),
    addedGutter: roleStyle(colors, 'diffLineNumber', addedGutterBackground, [], roleOverrides.addedGutter),
    removedGutter: roleStyle(colors, 'diffLineNumber', removedGutterBackground, [], roleOverrides.removedGutter),
    addedSign: roleStyle(colors, 'diffHighlightAdded', addedGutterBackground, [], roleOverrides.addedSign),
    removedSign: roleStyle(colors, 'diffHighlightRemoved', removedGutterBackground, [], roleOverrides.removedSign),
  };
  const id = `${family}-${variant}`;
  return {
    revision: 5,
    id,
    label: `${label} ${variant === 'dark' ? 'Dark' : 'Light'}`,
    source: { repository: REPOSITORY, commit: COMMIT, path: sourcePath(family), variant },
    regions,
    roles,
    indexedBackgrounds: indexedBackgroundsFor(id),
  };
}

function jsonText(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function catalogueBlockText() {
  const lines = ['export const THEME_CATALOGUE: readonly ThemeCatalogueEntry[] = Object.freeze(['];
  for (const [family, label] of FAMILIES) {
    lines.push(`  { id: '${family}-dark', label: '${`${label} Dark`.replace(/'/gu, "\\'")}' }, { id: '${family}-light', label: '${`${label} Light`.replace(/'/gu, "\\'")}' },`);
  }
  lines.push(']);');
  return lines.join('\n');
}

export function replaceCatalogueBlock(source, replacement) {
  const starts = [...source.matchAll(/^export const THEME_CATALOGUE: readonly ThemeCatalogueEntry\[\] = Object\.freeze\(\[$/gmu)];
  if (starts.length !== 1) throw new Error('Expected exactly one bounded THEME_CATALOGUE block in src/themes/catalogue.ts');
  const start = starts[0].index;
  const nextDeclaration = [...source.matchAll(/^(?:export\s+)?(?:const|let|var|function|class|interface|type)\b/gmu)].find(match => match.index > start);
  const ends = [...source.matchAll(/^\]\);$/gmu)].filter(match => match.index > start && (!nextDeclaration || match.index < nextDeclaration.index));
  if (ends.length !== 1) throw new Error('Expected exactly one bounded THEME_CATALOGUE block in src/themes/catalogue.ts');
  const endMatch = ends[0];
  const end = endMatch.index + endMatch[0].length;
  return `${source.slice(0, start)}${replacement}${source.slice(end)}`;
}

function expectedFiles() {
  const files = new Map();
  for (const [family, label] of FAMILIES) {
    const path = join(INPUT_DIR, `${family}.json`);
    let source;
    try { source = JSON.parse(readFileSync(path, 'utf8')); }
    catch (error) { throw new Error(`Cannot read pinned TUI source ${family}.json: ${error.message}`); }
    for (const variant of ['dark', 'light']) {
      const id = `${family}-${variant}`;
      files.set(`src/themes/palettes/${id}.json`, jsonText(generatePalette(family, label, variant, source)));
    }
  }
  return files;
}

function apply(mode) {
  const expected = expectedFiles();
  const cataloguePath = join(ROOT, 'src/themes/catalogue.ts');
  const currentCatalogue = readFileSync(cataloguePath, 'utf8');
  const generatedCatalogue = catalogueBlockText();
  const updatedCatalogue = replaceCatalogueBlock(currentCatalogue, generatedCatalogue);
  const failures = [];
  if (mode === '--write') {
    writeFileSync(cataloguePath, updatedCatalogue);
    for (const [path, content] of expected) writeFileSync(join(ROOT, path), content);
    const expectedAssets = new Set([...expected.keys()].filter(path => path.startsWith('src/themes/palettes/')).map(path => path.slice('src/themes/palettes/'.length)));
    for (const name of readdirSync(OUTPUT_DIR)) {
      if (name.endsWith('.json') && !expectedAssets.has(name)) rmSync(join(OUTPUT_DIR, name));
    }
    return;
  }

  if (updatedCatalogue !== currentCatalogue) failures.push('generated catalogue entries differ: src/themes/catalogue.ts');
  const actualAssets = new Set(readdirSync(OUTPUT_DIR).filter(name => name.endsWith('.json')));
  const expectedAssets = new Set([...expected.keys()].filter(path => path.startsWith('src/themes/palettes/')).map(path => path.slice('src/themes/palettes/'.length)));
  for (const name of actualAssets) if (!expectedAssets.has(name)) failures.push(`unexpected palette asset: src/themes/palettes/${name}`);
  for (const name of expectedAssets) if (!actualAssets.has(name)) failures.push(`missing palette asset: src/themes/palettes/${name}`);
  for (const [path, content] of expected) {
    let actual;
    try { actual = readFileSync(join(ROOT, path), 'utf8'); }
    catch { failures.push(`missing generated file: ${path}`); continue; }
    if (actual !== content) failures.push(`generated file differs: ${path}`);
  }
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const mode = process.argv[2];
  if (!['--check', '--write'].includes(mode)) {
    console.error('Usage: node scripts/themes/opencode-tui.mjs --check|--write');
    process.exitCode = 2;
  } else {
    try { apply(mode); }
    catch (error) { console.error(error.stack ?? error); process.exitCode = 1; }
  }
}
