import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as paletteGenerator from '../../../scripts/themes/opencode-tui.mjs';

const LIGHT_OVERLAY_SOURCE = readFileSync(new URL('../../../scripts/themes/light-overlays.json', import.meta.url), 'utf8');
const LIGHT_OVERLAYS = JSON.parse(LIGHT_OVERLAY_SOURCE);
const EXPECTED_APPROVED_LIGHT_OVERLAY_SHA256 = 'cb2c57e6902b1570a0d7258aec28d194644a94d6db1e22b4431f2b3a824341c4';
const EXPECTED_FAMILIES = [
  'catppuccin', 'cursor', 'dracula', 'gruvbox', 'kanagawa', 'nightowl',
  'one-dark', 'opencode', 'rosepine', 'tokyonight', 'vercel',
];
const draculaSource = JSON.parse(readFileSync(new URL('../../fixtures/opencode-tui/assets/dracula.json', import.meta.url), 'utf8'));

function assertApprovedLightOverlaySource(source) {
  assert.ok(source.endsWith('\n') && !source.endsWith('\n\n'), 'Light donor data ends with exactly one LF');
  const digest = createHash('sha256').update(source.slice(0, -1)).digest('hex');
  assert.equal(digest, EXPECTED_APPROVED_LIGHT_OVERLAY_SHA256);
}

function hexColor({ r, g, b }) {
  return `#${[r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('')}`;
}

test('Light donor table matches the approved families and exact donor data', () => {
  assert.deepEqual(Object.keys(LIGHT_OVERLAYS).sort(), EXPECTED_FAMILIES);
  assert.doesNotThrow(() => assertApprovedLightOverlaySource(LIGHT_OVERLAY_SOURCE));
  assert.doesNotThrow(() => paletteGenerator.validateLightOnlyOverlays(LIGHT_OVERLAYS));

  const changed = structuredClone(LIGHT_OVERLAYS);
  changed.dracula.syntaxComment = '#000000';
  assert.throws(() => assertApprovedLightOverlaySource(`${JSON.stringify(changed, null, 2)}\n`));
});

test('Light donor validation rejects missing or unknown family IDs and source-token keys', () => {
  const { validateLightOnlyOverlays } = paletteGenerator;
  const missingFamily = structuredClone(LIGHT_OVERLAYS);
  delete missingFamily.opencode;
  assert.throws(() => validateLightOnlyOverlays(missingFamily), /family/i);

  assert.throws(() => validateLightOnlyOverlays({
    ...LIGHT_OVERLAYS,
    'not-a-family': { syntaxString: '#ffffff' },
  }), /family/i);

  const unknownToken = structuredClone(LIGHT_OVERLAYS);
  unknownToken.dracula['syntax-comment'] = '#ffffff';
  assert.throws(() => validateLightOnlyOverlays(unknownToken), /color key|source token/i);
});

test('Light donor validation rejects malformed, empty and non-canonical entries', () => {
  const { validateLightOnlyOverlays } = paletteGenerator;
  for (const entry of [null, [], {}, { syntaxString: '#FFFFFF' }, { syntaxString: '#fff' }, { syntaxString: 'red' }]) {
    const malformed = structuredClone(LIGHT_OVERLAYS);
    malformed.dracula = entry;
    assert.throws(() => validateLightOnlyOverlays(malformed));
  }
  assert.throws(() => validateLightOnlyOverlays(null));
});

test('Light overlays do not change Dark output or mutate the pinned source object', () => {
  const source = structuredClone(draculaSource);
  const before = structuredClone(source);
  const light = paletteGenerator.generatePalette('dracula', 'Dracula', 'light', source);
  const dark = paletteGenerator.generatePalette('dracula', 'Dracula', 'dark', source);
  const originalDarkSyntaxString = paletteGenerator.resolveColorValue(source, source.theme.syntaxString, 'dark');

  assert.equal(light.regions['syntax-string'].foreground, LIGHT_OVERLAYS.dracula.syntaxString);
  assert.equal(dark.regions['syntax-string'].foreground, hexColor(originalDarkSyntaxString));
  assert.deepEqual(source, before);
});

test('palette generation rejects variants outside Dark and Light', () => {
  assert.throws(
    () => paletteGenerator.generatePalette('dracula', 'Dracula', 'sepia', draculaSource),
    /variant/i,
  );
});

test('catalogue replacement leaves later unrelated array endings intact', () => {
  const original = [
    'export const THEME_CATALOGUE: readonly ThemeCatalogueEntry[] = Object.freeze([',
    "  { id: 'old-dark', label: 'Old Dark' },",
    ']);',
    'const darkOnlyFamilyIds = new Set([',
    "  'aura',",
    ']);',
  ].join('\n');
  const replacement = [
    'export const THEME_CATALOGUE: readonly ThemeCatalogueEntry[] = Object.freeze([',
    "  { id: 'new-dark', label: 'New Dark' },",
    ']);',
  ].join('\n');
  const actual = paletteGenerator.replaceCatalogueBlock(original, replacement);
  assert.equal(actual, `${replacement}\nconst darkOnlyFamilyIds = new Set([\n  'aura',\n]);`);
});
