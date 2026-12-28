import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CARD_ROLES } from '../../../../src/appearance/card-roles.ts';
import { SEMANTIC_REGIONS } from '../../../../src/appearance/semantic-regions.ts';
import { parseOwnedPaletteData, validateOwnedPaletteData } from '../../../../src/themes/owned-palette.ts';
import { outputInk } from '../../../../src/appearance/terminal-ink.ts';
import { rgbColor } from '@earendil-works/pi-tui';
import { samplePiPalette } from '../../../../src/syntax/pi-palette.ts';
import { getThemeByName } from '../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';

const roleNames = ['panel', 'plain', 'code', 'output', 'empty', 'padding', 'service', 'muted', 'footer', 'reminder',
  'overflow', 'diagnostic', 'title', 'prompt', 'frame', 'error', 'errorFrame', 'warning', 'gutter', 'numbers',
  'addedCode', 'addedGutter', 'addedSign', 'removedCode', 'removedGutter', 'removedSign', 'contextCode', 'contextGutter'];
const style = (foreground: string, background: string, attributes: string[] = []) => ({ foreground, background, attributes });
function input(): any {
  return { revision: 5, id: 'github-dark', label: 'GitHub Dark',
    source: { repository: 'anomalyco/opencode', commit: '810c0eba1a7348036f8bdf61e6632d0c36c6876c',
      path: 'packages/tui/src/theme/assets/github.json', variant: 'dark' },
    regions: Object.fromEntries(SEMANTIC_REGIONS.map(region => [region, { foreground: '#c9d1d9', attributes: [] }])),
    roles: Object.fromEntries(roleNames.map(role => [role, style('#c9d1d9', '#010409', role === 'errorFrame' ? ['bold'] : [])])),
    indexedBackgrounds: {},
  };
}
function ink(hex: string, mode: 'truecolor' | '256color') {
  const n = Number.parseInt(hex.slice(1), 16);
  return outputInk(rgbColor(n >>> 16, n >>> 8 & 255, n & 255), mode);
}

test('TUI role materialization preserves independent context, code, gutter and sign colors without contrast correction', () => {
  const value = input();
  value.roles.numbers = style('#8b949e', '#010409');
  value.roles.contextCode = style('#c9d1d9', '#161b22');
  value.roles.contextGutter = style('#95999e', '#161b22');
  value.roles.addedCode = style('#c9d1d9', '#033a16');
  value.roles.addedGutter = style('#95999e', '#033a16');
  value.roles.addedSign = style('#3fb950', '#033a16');
  value.roles.removedCode = style('#c9d1d9', '#67060c');
  value.roles.removedGutter = style('#95999e', '#67060c');
  value.roles.removedSign = style('#f85149', '#67060c');
  assert.deepEqual([...CARD_ROLES].sort(), [...roleNames].sort());
  for (const mode of ['truecolor', '256color'] as const) {
    const parsed = parseOwnedPaletteData(value, value.id, mode);
    for (const role of roleNames) {
      const expected = value.roles[role], actual = parsed.roles[role as keyof typeof parsed.roles];
      assert.deepEqual(actual.foreground, ink(expected.foreground, mode), `${mode}/${role}/foreground`);
      assert.deepEqual(actual.background, ink(expected.background, mode), `${mode}/${role}/background`);
      assert.equal(actual.attributes, role === 'errorFrame' ? 1 : 0);
      assert.ok(Object.isFrozen(actual));
    }
    value.roles.contextCode.background = '#ffffff';
    assert.deepEqual(parsed.roles.contextCode.background, ink('#161b22', mode), 'compiled roles detach from parsed file data');
    value.roles.contextCode.background = '#161b22';
  }
});
test('TUI indexed backgrounds are role-specific and leave Truecolor and foregrounds unchanged', () => {
  const value = input();
  for (const role of ['panel', 'code', 'contextCode', 'addedCode']) value.roles[role].background = '#3b4252';
  value.indexedBackgrounds = { panel: 237, code: 237, contextCode: 237 };
  const expectedIndexes = value.indexedBackgrounds as Record<string, number>;
  const truecolor = parseOwnedPaletteData(value, value.id, 'truecolor');
  const indexed = parseOwnedPaletteData(value, value.id, '256color');
  for (const role of CARD_ROLES) {
    assert.deepEqual(truecolor.roles[role].foreground, ink(value.roles[role].foreground, 'truecolor'), `${role}/truecolor/foreground`);
    assert.deepEqual(truecolor.roles[role].background, ink(value.roles[role].background, 'truecolor'), `${role}/truecolor/background`);
    assert.deepEqual(indexed.roles[role].foreground, ink(value.roles[role].foreground, '256color'), `${role}/256color/foreground`);
    const expected = Object.hasOwn(expectedIndexes, role) ? { kind: 'indexed', index: expectedIndexes[role] } : ink(value.roles[role].background, '256color');
    assert.deepEqual(indexed.roles[role].background, expected, `${role}/256color/background`);
  }
});


test('TUI role schema rejects stale revisions and malformed indexed backgrounds', () => {
  const bad: any[] = [];
  const oldV2 = input(); oldV2.revision = 2; bad.push(oldV2);
  const oldV3 = input(); oldV3.revision = 3; bad.push(oldV3);
  const oldV4 = input(); oldV4.revision = 4; bad.push(oldV4);
  const gui = input(); gui.source.path = 'packages/ui/src/theme/themes/github.json'; bad.push(gui);
  const variant = input(); variant.source.variant = 'light'; bad.push(variant);
  const donor = input(); donor.source.path = 'packages/tui/src/theme/assets/gruvbox.json'; bad.push(donor);
  const missingRole = input(); delete missingRole.roles.contextCode; bad.push(missingRole);
  const extraRole = input(); extraRole.roles.unused = style('#ffffff', '#000000'); bad.push(extraRole);
  const alpha = input(); alpha.roles.addedCode.background = '#00ff0080'; bad.push(alpha);
  const extraStyle = input(); extraStyle.roles.addedCode.extra = true; bad.push(extraStyle);
  const type = input(); type.roles.numbers.attributes = ['italic']; bad.push(type);
  const bold = input(); bold.roles.errorFrame.attributes = []; bad.push(bold);
  const missingMap = input(); delete missingMap.indexedBackgrounds; bad.push(missingMap);
  for (const indexedBackgrounds of [null, [], { unknownRole: 237 }, { panel: 15 }, { panel: 256 }, { panel: 237.5 }, { panel: '237' }]) {
    const invalid = input(); invalid.indexedBackgrounds = indexedBackgrounds; bad.push(invalid);
  }
  for (const value of bad) assert.throws(() => validateOwnedPaletteData(value, value.id), /invalid owned palette data/);
  const boundaries = input(); boundaries.indexedBackgrounds = { panel: 16, frame: 255 };
  assert.doesNotThrow(() => validateOwnedPaletteData(boundaries, boundaries.id), 'indices 16 and 255 are supported');
});

test('Follow Pi context roles are exact existing code and number styles in both output modes', () => {
  for (const name of ['dark', 'light']) for (const mode of ['truecolor', '256color'] as const) {
    const palette = samplePiPalette(getThemeByName(name)!, mode);
    assert.deepEqual(palette.roles.contextCode, palette.roles.code, `${name}/${mode}/code`);
    assert.deepEqual(palette.roles.contextGutter, palette.roles.numbers, `${name}/${mode}/numbers`);
  }
});
