import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { colorToRgb, rgbColor, type TerminalColorMode } from '@earendil-works/pi-tui';
import type { LiteralInk } from '../../../../src/occipital/wire/style-types.ts';
import type { DiagnosticSink } from '../../../../src/diagnostics/diagnostics.ts';
import { SEMANTIC_REGIONS } from '../../../../src/appearance/semantic-regions.ts';
import { outputInk } from '../../../../src/appearance/terminal-ink.ts';
import { CARD_ROLES } from '../../../../src/appearance/card-roles.ts';
import { OWNED_PALETTE_FILE_BYTES, parseOwnedPaletteBytes, parseOwnedPaletteData, sampleOwnedPalette, validateOwnedPaletteData } from '../../../../src/themes/owned-palette.ts';
import { THEME_CATALOGUE } from '../../../../src/themes/catalogue.ts';
import { resolveTheme } from '../../../../src/themes/selection.ts';
import { palettePreference } from '../../../fixtures/syntax/palettes/palette-preference.ts';
import { PaletteInputOwner } from '../../../../src/syntax/pi-input-owner.ts';
import { DataBudget } from '../../../../src/resources/data-budget.ts';
import { getThemeByName } from '../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
import { RuntimeHealth } from '../../../../src/diagnostics/runtime-health.ts';

function paletteFile(id = 'gruvbox-dark'): any {
  return JSON.parse(readFileSync(new URL(`../../../../src/themes/palettes/${id}.json`, import.meta.url), 'utf8'));
}
function color(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  return rgbColor(value >>> 16, value >>> 8 & 255, value & 255);
}
function ink(hex: string, mode: TerminalColorMode): LiteralInk { return outputInk(color(hex), mode); }

const ATTRIBUTE_BITS = Object.freeze({ bold: 1, italic: 2, underline: 4, faint: 8, strike: 16 });

test('all 64 TUI palettes supply every authored role and exactly 48 semantic bindings in both output modes', () => {
  assert.equal(THEME_CATALOGUE.length, 64);
  assert.equal(SEMANTIC_REGIONS.length, 48);
  assert.deepEqual(SEMANTIC_REGIONS.slice(-4), ['syntax-receiver', 'syntax-member', 'syntax-call', 'syntax-macro-name']);
  for (const theme of THEME_CATALOGUE) for (const mode of ['truecolor', '256color'] as const) {
    const input = paletteFile(theme.id);
    const indexedBackgrounds = structuredClone(input.indexedBackgrounds);
    const data = validateOwnedPaletteData(input, theme.id), palette = sampleOwnedPalette(theme.id, mode);
    assert.ok(indexedBackgrounds && typeof indexedBackgrounds === 'object', `${theme.id} has the required indexed background map`);
    assert.deepEqual(data.indexedBackgrounds, indexedBackgrounds, `${theme.id} validation preserves the raw indexed background map`);
    assert.equal(palette.bindings.length, 48, `${theme.id}/${mode}`);
    assert.deepEqual(Object.keys(palette.roles).sort(), [...CARD_ROLES].sort(), `${theme.id}/${mode}`);
    assert.deepEqual(Object.keys(palette.compiledRoles).sort(), [...CARD_ROLES].sort(), `${theme.id}/${mode}`);
    const expectedBindings = SEMANTIC_REGIONS.map(region => {
      const input = data.regions[region];
      return { ink: ink(input.foreground, mode),
        attributes: input.attributes.reduce((bits, name) => bits | ATTRIBUTE_BITS[name as keyof typeof ATTRIBUTE_BITS], 0),
        attribute_mask: 31 };
    });
    assert.deepEqual(palette.bindings, expectedBindings, `${theme.id}/${mode}/semantic bindings`);
    for (const role of CARD_ROLES) {
      assert.deepEqual(palette.roles[role].foreground, ink(data.roles[role].foreground, mode), `${theme.id}/${mode}/${role}/foreground`);
      const index = indexedBackgrounds[role];
      const background = mode === '256color' && index !== undefined ? { kind: 'indexed', index } : ink(data.roles[role].background, mode);
      assert.deepEqual(palette.roles[role].background, background, `${theme.id}/${mode}/${role}/background`);
    }
  }
});

test('owned palette revision 5 applies independent accent inks and refuses stale or mixed assets', () => {
  const input = paletteFile('github-dark');
  assert.equal(input.revision, 5);
  assert.deepEqual(input.indexedBackgrounds, { addedCode: 236 }, 'GitHub Dark has its approved added-code index');
  assert.deepEqual(paletteFile('gruvbox-dark').indexedBackgrounds, {}, 'unaffected Gruvbox Dark uses Pi conversion');
  const expected = {
    'syntax-receiver': '#7fa5ff',
    'syntax-member': '#c9d967',
    'syntax-call': '#dfa3ed',
    'syntax-macro-name': '#c9d967',
  } as const;
  assert.deepEqual(Object.keys(input.regions).slice(-4), Object.keys(expected));
  for (const [region, foreground] of Object.entries(expected))
    assert.deepEqual(input.regions[region], { foreground, attributes: [] }, region);
  const parsed = parseOwnedPaletteData(input, input.id, 'truecolor');
  for (const [region, foreground] of Object.entries(expected)) {
    const slot = SEMANTIC_REGIONS.indexOf(region as typeof SEMANTIC_REGIONS[number]);
    assert.deepEqual(parsed.bindings[slot], { ink: ink(foreground, 'truecolor'), attributes: 0, attribute_mask: 31 }, region);
  }
  const tuned = structuredClone(input);
  tuned.regions['syntax-macro-name'].foreground = '#123456';
  const bindings = parseOwnedPaletteData(tuned, tuned.id, 'truecolor').bindings;
  assert.deepEqual(bindings[47]!.ink, ink('#123456', 'truecolor'));
  assert.deepEqual(bindings[45]!.ink, ink('#c9d967', 'truecolor'));
  const stale = structuredClone(input); stale.revision = 4;
  assert.throws(() => validateOwnedPaletteData(stale, stale.id), /invalid owned palette data/);
  const mixed = structuredClone(input); delete mixed.regions['syntax-macro-name'];
  assert.throws(() => validateOwnedPaletteData(mixed, mixed.id), /invalid owned palette data/);
});
test('owned palette inputs compile each role once, share warm owners, and release prior stores across all 64 choices', () => {
  const owner = new PaletteInputOwner(), budget = new DataBudget(1_000_000), funding = { budget, grant: (bytes: number) => budget.reserve(bytes) };
  type Lease = NonNullable<ReturnType<PaletteInputOwner['prepare']>>;
  let current: Lease | undefined, currentExpected: ReturnType<typeof sampleOwnedPalette> | undefined;
  let compilations = 0, observeCompilations = false;
  const freeze = Object.freeze;
  Object.freeze = ((value: any) => {
    if (observeCompilations && value && typeof value.open === 'string' && typeof value.close === 'string') compilations++;
    return freeze(value);
  }) as typeof Object.freeze;
  let peakOverlapBytes = 0;
  try {
    for (const { id } of THEME_CATALOGUE) {
      const palette = resolveTheme(palettePreference(id)).effective;
      const revision = owner.palette(undefined, palette);
      observeCompilations = false;
      const expected = sampleOwnedPalette(id, 'truecolor');
      const beforeCold = compilations;
      observeCompilations = true;
      const cold = owner.prepare(undefined, palette, revision, 'truecolor', funding, false);
      observeCompilations = false;
      assert.ok(cold, `${id} receives a funded input`);
      assert.equal(compilations - beforeCold, CARD_ROLES.length, `${id} compiles exactly one immutable value per role`);
      assert.equal(cold.visit(read => assert.deepEqual(read.compiledRoles, expected.compiledRoles)), true);

      const beforeWarm = compilations;
      observeCompilations = true;
      const warm = owner.prepare(undefined, palette, revision, 'truecolor', funding, false);
      observeCompilations = false;
      assert.ok(warm, `${id} warm owner shares the live input`);
      assert.equal(compilations, beforeWarm, `${id} warm reuse performs no compilation`);
      assert.equal(warm.allocationBytes, cold.allocationBytes);
      if (current) assert.equal(current.visit(read => assert.deepEqual(read.compiledRoles, currentExpected!.compiledRoles)), true,
        'the prior immutable lease stays valid while its replacement is prepared');
      peakOverlapBytes = Math.max(peakOverlapBytes, budget.stats().retainedBytes);

      current?.dispose();
      cold.dispose();
      assert.equal(budget.stats().retainedBytes, warm.allocationBytes, `${id} settled state retains only the current shared store`);
      assert.equal(warm.visit(read => assert.deepEqual(read.compiledRoles, expected.compiledRoles)), true);
      current = warm;
      currentExpected = expected;
    }
  } finally {
    observeCompilations = false; Object.freeze = freeze;
    current?.dispose(); owner.dispose();
  }
  assert.equal(budget.stats().retainedBytes, 0);
  console.log(JSON.stringify({ ownedPaletteInputChurn: { choices: THEME_CATALOGUE.length, roleCompilationsPerColdStore: CARD_ROLES.length,
    warmCompilations: 0, peakOverlapBytes, settledStores: 1, finalRetainedBytes: budget.stats().retainedBytes } }));
});

test('owned palette input funding refusal refunds each partial reservation before parsing or compiling', () => {
  let compilations = 0, observeCompilations = false;
  const freeze = Object.freeze;
  Object.freeze = ((value: any) => {
    if (observeCompilations && value && typeof value.open === 'string' && typeof value.close === 'string') compilations++;
    return freeze(value);
  }) as typeof Object.freeze;
  try {
    for (const deniedGrant of [1, 2, 3]) {
      const owner = new PaletteInputOwner(), palette = resolveTheme({ kind: 'theme', id: 'gruvbox', variant: 'dark' }).effective;
      const revision = owner.palette(undefined, palette), budget = new DataBudget(1_000_000);
      let grants = 0;
      const funding = { budget, grant(bytes: number) { grants++; return grants === deniedGrant ? undefined : budget.reserve(bytes); } };
      const before = compilations; observeCompilations = true;
      const lease = owner.prepare(undefined, palette, revision, 'truecolor', funding, false);
      observeCompilations = false;
      assert.equal(lease, undefined, `grant ${deniedGrant} refusal rejects the incomplete input`);
      assert.equal(grants, deniedGrant);
      assert.equal(compilations, before, 'unfunded candidates never compile role tables');
      assert.deepEqual(budget.stats(), { retainedBytes: 0, outstandingPeakBytes: 0, limit: 1_000_000, closed: false });
      owner.dispose();
    }
  } finally { observeCompilations = false; Object.freeze = freeze; }
});

test('owned palette schema accepts normal-typography #rrggbb strings and rejects unsupported hex shorthand', () => {
  const input = paletteFile();
  input.regions['syntax-comment'] = '#aabbcc';
  const normalized = validateOwnedPaletteData(input, input.id);
  assert.deepEqual(normalized.regions['syntax-comment'], { foreground: '#aabbcc', attributes: [] });
  const parsed = parseOwnedPaletteData(input, input.id, 'truecolor');
  const commentInk = parsed.bindings[SEMANTIC_REGIONS.indexOf('syntax-comment')]!.ink;
  assert.equal(commentInk.kind, 'rgb');
  if (commentInk.kind === 'rgb') assert.deepEqual(colorToRgb(commentInk), { r: 170, g: 187, b: 204 });
  input.regions['syntax-comment'] = '#abc';
  assert.throws(() => validateOwnedPaletteData(input, input.id), /invalid owned palette data/);
  assert.equal(parsed.bindings[SEMANTIC_REGIONS.indexOf('syntax-comment')]!.attributes, 0);
  assert.equal(parsed.bindings[SEMANTIC_REGIONS.indexOf('syntax-comment')]!.attribute_mask, 31);
});

test('owned palette parser accepts 32 KiB and rejects valid palettes one byte over the cap', () => {
  assert.equal(OWNED_PALETTE_FILE_BYTES, 32 * 1024);
  const serialized = Buffer.from(JSON.stringify(paletteFile()));
  assert.ok(serialized.length < OWNED_PALETTE_FILE_BYTES);
  const exact = Buffer.alloc(OWNED_PALETTE_FILE_BYTES, 0x20); serialized.copy(exact);
  const data = parseOwnedPaletteBytes(exact);
  assert.equal(validateOwnedPaletteData(data, 'gruvbox-dark').regions['syntax-comment'] !== undefined, true);

  const plusOne = Buffer.concat([exact, Buffer.from('\n')]);
  assert.equal(plusOne.byteLength, OWNED_PALETTE_FILE_BYTES + 1);
  assert.deepEqual(JSON.parse(plusOne.toString('utf8')), data, 'the extra byte does not alter the accepted palette');
  assert.throws(() => parseOwnedPaletteBytes(plusOne), /invalid owned palette data/);

  const oversized = Buffer.from(`${serialized.toString('utf8').slice(0, -1)},"padding":"${'x'.repeat(OWNED_PALETTE_FILE_BYTES)}"}`);
  assert.ok(oversized.length > OWNED_PALETTE_FILE_BYTES);
  assert.doesNotThrow(() => JSON.parse(oversized.toString('utf8')), 'the over-cap control is otherwise valid JSON');
  assert.throws(() => parseOwnedPaletteBytes(oversized), /invalid owned palette data/);
});

test('owned palette rejects missing/extra regions and malformed styles', () => {
  const missing = paletteFile(); delete missing.regions['syntax-comment'];
  assert.throws(() => parseOwnedPaletteData(missing, missing.id, 'truecolor'), /invalid owned palette data/);
  const extra = paletteFile(); extra.regions['unknown-region'] = '#aabbcc';
  assert.throws(() => parseOwnedPaletteData(extra, extra.id, 'truecolor'), /invalid owned palette data/);
  const malformed = paletteFile(); malformed.regions['syntax-comment'] = { foreground: '#12', attributes: ['bold'] };
  assert.throws(() => parseOwnedPaletteData(malformed, malformed.id, 'truecolor'), /invalid owned palette data/);
  const malformedCommit = paletteFile(); malformedCommit.source.commit = [malformedCommit.source.commit];
  assert.throws(() => validateOwnedPaletteData(malformedCommit, malformedCommit.id), /invalid owned palette data/);
});

test('missing selected assets use a bounded Pi fallback and recover on a new valid selection', () => {
  const native = getThemeByName('dark')!, counts = { fg: 0, bg: 0 };
  const theme = { colors: native.colors, getFgAnsi(role: Parameters<typeof native.getFgAnsi>[0]) { counts.fg++; return native.getFgAnsi(role); },
    getBgAnsi(role: Parameters<typeof native.getBgAnsi>[0]) { counts.bg++; return native.getBgAnsi(role); } };
  const warnings: string[] = [], owner = new PaletteInputOwner((level, _area, explanation) => { if (level === 'WARN') warnings.push(explanation); });
  const budget = new DataBudget(1_000_000), funding = { budget, grant: (bytes: number) => budget.reserve(bytes) };
  const missing = { kind: 'theme' as const, id: 'missing-palette', label: 'Missing', fingerprint: 'missing' };
  const revision = owner.palette(theme, missing);
  const fallback = owner.prepare(theme, missing, revision, 'truecolor', funding)!;
  assert.equal(fallback.paletteId, 'pi');
  const sampled = { ...counts };
  const repeated = owner.prepare(theme, missing, revision, 'truecolor', funding)!;
  assert.deepEqual(counts, sampled, 'a memoized missing identity does not resample Pi or reread the owned asset');
  assert.equal(warnings.length, 1, 'one visible warning for the failed identity');
  const expected = sampleOwnedPalette('gruvbox-dark', 'truecolor');
  const valid = resolveTheme({ kind: 'theme', id: 'gruvbox', variant: 'dark' }).effective;
  const nextRevision = owner.palette(theme, valid);
  const recovered = owner.prepare(theme, valid, nextRevision, 'truecolor', funding)!;
  assert.equal(recovered.paletteId, valid.id);
  assert.equal(recovered.paletteRevision, nextRevision);
  let recoveredBindings = 0;
  assert.equal(recovered.visit(read => { recoveredBindings = read.bindings.length; }), true);
  assert.equal(recoveredBindings, expected.bindings.length);
  fallback.dispose(); repeated.dispose(); recovered.dispose(); owner.dispose();
  assert.equal(budget.stats().retainedBytes, 0);
});

test('failed owned identity refreshes and lazily reacquires its Pi fallback after a public theme change', () => {
  const dark = getThemeByName('dark')!, light = getThemeByName('light')!;
  const pi = (native: typeof dark) => ({ colors: native.colors,
    getFgAnsi: native.getFgAnsi.bind(native), getBgAnsi: native.getBgAnsi.bind(native) });
  const darkTheme = pi(dark), lightTheme = pi(light), owner = new PaletteInputOwner();
  const budget = new DataBudget(1_000_000), funding = { budget, grant: (bytes: number) => budget.reserve(bytes) };
  const missing = { kind: 'theme' as const, id: 'missing-palette', label: 'Missing', fingerprint: 'missing' };
  const firstRevision = owner.palette(darkTheme, missing);
  const first = owner.prepare(darkTheme, missing, firstRevision, 'truecolor', funding)!;
  let firstInk = '';
  assert.equal(first.visit(read => { firstInk = read.compiledRoles.code.open; }), true);
  const nextRevision = owner.palette(lightTheme, missing);
  assert.ok(nextRevision > firstRevision, 'the failed palette follows the actual public Pi color object');
  let lazyReads = 0;
  const replacement = owner.prepare(undefined, missing, nextRevision, 'truecolor', funding, true, () => { lazyReads++; return lightTheme; })!;
  let replacementInk = '';
  assert.equal(replacement.paletteId, 'pi');
  assert.equal(replacement.paletteRevision, nextRevision);
  assert.equal(replacement.visit(read => { replacementInk = read.compiledRoles.code.open; }), true);
  assert.notEqual(replacementInk, firstInk, 'the fallback uses the newly sampled public Pi palette');
  assert.equal(lazyReads, 1, 'the owned card does not read Pi until fallback input is needed');
  replacement.dispose();
  const reacquired = owner.prepare(undefined, missing, nextRevision, 'truecolor', funding, true, () => { lazyReads++; return lightTheme; })!;
  assert.equal(reacquired.paletteId, 'pi', 'a released fallback is reacquired through its lazy Pi input');
  assert.equal(lazyReads, 2);
  first.dispose(); reacquired.dispose(); owner.dispose();
  assert.equal(budget.stats().retainedBytes, 0);
});

test('known missing, corrupt, incomplete and invalid indexed palette assets notify once and recover', async () => {
  const native = getThemeByName('dark')!;
  const theme = { colors: native.colors, getFgAnsi: native.getFgAnsi.bind(native), getBgAnsi: native.getBgAnsi.bind(native) };
  const selected = resolveTheme({ kind: 'theme', id: 'gruvbox', variant: 'dark' }).effective;
  assert.equal(selected.id, 'gruvbox-dark', 'fallback fixture matches the selected palette');
  const target = fileURLToPath(new URL(`../../../../src/themes/palettes/${selected.id}.json`, import.meta.url));
  const directory = fs.mkdtempSync(join(tmpdir(), 'toolview-palette-failure-'));
  const corruptPath = join(directory, 'replacement.json');
  const originalOpen = fs.openSync;
  let replacement: string | undefined, opens = 0;
  const intercepted = ((file: string | URL, flags: string | number, mode?: number) => {
    if (String(file) === target) {
      opens++;
      if (replacement === undefined) throw Object.assign(new Error('missing palette'), { code: 'ENOENT' });
      return originalOpen(replacement, flags, mode);
    }
    return originalOpen(file, flags, mode);
  }) as typeof fs.openSync;
  Object.defineProperty(fs, 'openSync', { configurable: true, writable: true, value: intercepted });
  syncBuiltinESMExports();
  try {
    const incomplete = paletteFile(selected.id); delete incomplete.regions['syntax-comment'];
    const invalidIndexed = paletteFile(selected.id);
    assert.equal(invalidIndexed.id, selected.id, 'invalid-map fixture is the selected asset');
    assert.deepEqual(invalidIndexed.indexedBackgrounds, {}, 'selected Gruvbox Dark starts with a valid empty map');
    const validIndexedBase = structuredClone(invalidIndexed);
    invalidIndexed.indexedBackgrounds = { panel: 15 };
    assert.deepEqual({ ...invalidIndexed, indexedBackgrounds: validIndexedBase.indexedBackgrounds }, validIndexedBase,
      'invalid-map fixture changes only the selected asset’s indexed map');
    const cases: readonly [string, string | undefined][] = [
      ['missing', undefined], ['corrupt', '{'], ['incomplete', JSON.stringify(incomplete)],
      ['invalid indexed background', JSON.stringify(invalidIndexed)],
    ];
    for (const [name, contents] of cases) {
      replacement = contents === undefined ? undefined : corruptPath;
      if (contents !== undefined) fs.writeFileSync(corruptPath, contents);
      opens = 0;
      const notices: string[] = [], directNotices: string[] = [], health = new RuntimeHealth(message => notices.push(message), () => 1_000);
      const diagnostic: DiagnosticSink = health.sink(() => {}), owner = new PaletteInputOwner(diagnostic, message => directNotices.push(message));
      const budget = new DataBudget(1_000_000), funding = { budget, grant: (bytes: number) => budget.reserve(bytes) };
      const revision = owner.palette(theme, selected);
      const fallback = owner.prepare(theme, selected, revision, 'truecolor', funding);
      assert.ok(fallback, `${name} asset returns a usable whole-card fallback`);
      assert.equal(fallback.paletteId, 'pi');
      const opensAfterFailure = opens;
      const repeated = owner.prepare(theme, selected, revision, 'truecolor', funding);
      assert.ok(repeated); assert.equal(repeated.paletteId, 'pi');
      assert.equal(opens, opensAfterFailure, `${name} asset is not reread for an unchanged failed identity`);
      assert.equal(opens, 1, `${name} path was reached through the known catalogue ID`);
      assert.equal(health.snapshot().active, 1, `${name} failure is visible in the current status without relying on file logging`);
      await turn();
      assert.equal(notices.length, 1, `${name} failure uses runtime-health notification`);
       assert.equal(directNotices.length, 0, `${name} failure does not duplicate the health notification through direct UI`);
       assert.match(notices[0]!, /built-in color palette could not be loaded/u);
      const recoveredTheme = resolveTheme({ kind: 'theme', id: 'gruvbox', variant: 'light' }).effective;
      const recoveredRevision = owner.palette(theme, recoveredTheme);
      assert.equal(health.snapshot().active, 0, `${name} issue is released when the failed selection is abandoned`);
      assert.equal(health.snapshot().last?.state, 'released');
      const recovered = owner.prepare(theme, recoveredTheme, recoveredRevision, 'truecolor', funding);
      assert.ok(recovered); assert.equal(recovered.paletteId, recoveredTheme.id, `${name} failure recovers for a valid selection`);
      fallback.dispose(); repeated.dispose(); recovered.dispose(); owner.dispose(); health.dispose();
      assert.equal(budget.stats().retainedBytes, 0);
    }
  } finally {
    Object.defineProperty(fs, 'openSync', { configurable: true, writable: true, value: originalOpen });
    syncBuiltinESMExports(); fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('owned diff roles preserve authored Gruvbox TUI code, gutter, sign and number colors', () => {
  const input = paletteFile();
  const expected = {
    panel: ['#ebdbb2', '#3c3836'], numbers: ['#928374', '#3c3836'],
    contextCode: ['#ebdbb2', '#3c3836'], contextGutter: ['#a8a29e', '#3c3836'],
    addedCode: ['#ebdbb2', '#32302f'], addedGutter: ['#a6cba7', '#2a2827'], addedSign: ['#b8bb26', '#2a2827'],
    removedCode: ['#ebdbb2', '#322929'], removedGutter: ['#d4aeb2', '#2a2222'], removedSign: ['#fb4934', '#2a2222'],
  };
  for (const mode of ['truecolor', '256color'] as const) {
    const palette = parseOwnedPaletteData(input, input.id, mode);
    for (const [role, [foreground, background]] of Object.entries(expected)) {
      const actual = palette.roles[role as keyof typeof palette.roles];
      assert.deepEqual(actual.foreground, ink(foreground!, mode), `${mode}/${role}/foreground`);
      assert.deepEqual(actual.background, ink(background!, mode), `${mode}/${role}/background`);
    }
  }
});

test('owned palette materialization does not modify poor authored contrast', () => {
  const input = paletteFile();
  for (const role of CARD_ROLES) {
    input.roles[role].background = '#101010'; input.roles[role].foreground = '#111111';
  }
  for (const mode of ['truecolor', '256color'] as const) {
    const palette = parseOwnedPaletteData(input, input.id, mode);
    for (const role of CARD_ROLES) {
      assert.deepEqual(palette.roles[role].foreground, ink('#111111', mode), `${mode}/${role}/foreground`);
      assert.deepEqual(palette.roles[role].background, ink('#101010', mode), `${mode}/${role}/background`);
    }
  }
});
