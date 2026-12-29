import '../../fixtures/test-guard.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseOptions } from '../../../scripts/highlight-compare/run.mjs';
import { readInputs } from '../../../scripts/test/context.mjs';
import { digest, normalizeSource } from '../../../scripts/highlight-compare/model.mjs';
import { approvedUnresolvedOpenCodeSweepFrame, assertSweepGeometryUnchanged, execute, executeSweep, isApprovedDiffViewIdentityMismatch,
  summarizeComparison, verifySweepRoundTrip } from '../../../scripts/highlight-compare/capture.mjs';
import { hasEquivalentStructuralThemeWithoutRgbWitness } from '../../../scripts/highlight-compare/adapters/opencode-diff.mjs';
import { themePickerRows, waitForOpenCodeTheme } from '../../../scripts/highlight-compare/adapters/opencode.mjs';
import { adapters } from '../../../scripts/highlight-compare/adapters/index.mjs';

const base = ['--inputs', resolve('sweep-inputs.json'), '--output', resolve('sweep-output'), '--fixture', 'python-core', '--variant', 'dark', '--binary', resolve('/usr/bin/opencode')];

const testCell = (text, fg) => ({ text, width: 1, fg, fgMode: 0x3000000, bg: -1, bgMode: 0,
  bold: false, dim: false, italic: false, underline: false, strike: false, inverse: false });
function sourceCapture(family, fg, source = 'x', tabSize = 4) {
  const display = source === '\tX' ? `${' '.repeat(tabSize)}X` : source;
  const cells = Array.from(display, character => testCell(character, fg));
  const normalized = normalizeSource(source, [{ width: cells.length, rows: 1, cells: [cells] }],
    [[{ row: 0, line: 1, start: 0, end: source.length, column: 0 }]], { tabSize, tabMode: 'stops' });
  return { ...normalized, schema: 1, status: 'ready', application: 'test-only',
    fixture: { id: 'sweep-test', kind: 'source', sha256: digest(source) }, source,
    theme: { family, variant: 'dark' }, readiness: { status: 'ready', method: 'test-only' } };
}

const structuralKeys = ['backgroundPanel', 'diffContextBg', 'diffAddedBg', 'diffRemovedBg', 'diffAddedLineNumberBg',
  'diffRemovedLineNumberBg', 'diffLineNumber', 'diffHighlightAdded', 'diffHighlightRemoved'];
function equivalentModeFrame() {
  const dark = Object.fromEntries(structuralKeys.map((key, index) => [key, index + 1]));
  const light = { ...dark }, fixture = { kind: 'diff', logicalRows: [{ role: 'added', text: 'x' }] };
  const surface = { page: 0, row: 7, kind: 'body-background', role: 'added', side: 'new', logicalRow: 1 };
  const observation = { sample: 0, ...surface, key: 'diffAddedBg', channel: 'background', expected: dark.diffAddedBg,
    exclusive: false, matched: false, observed: [{ color: { mode: 'rgb', value: dark.diffAddedBg }, count: 1 }],
    alternatives: [{ family: 'github', variant: 'light', expected: light.diffAddedBg }] };
  const themeWitness = { status: 'indistinguishable', family: 'github', variant: 'dark', witnesses: [],
    structuralModes: { keys: structuralKeys, dark, light, equal: true }, observations: [observation],
    provenance: { requested: { family: 'github', variant: 'dark' } } };
  const normalized = { logicalRows: fixture.logicalRows, surfaces: [surface] };
  const raw = { readiness: { status: 'unresolved', method: 'complete-native-plain-text-diff-with-equivalent-opposite-mode-palette',
    reasonCode: 'equivalent-opposite-mode-structural-palette-has-no-discriminating-rgb-witness', viewIdentity: 'split',
    logicalRows: 1, frames: [{ frame: 3, witnesses: [] }, { frame: 5, witnesses: [] }], themeWitness },
    diffMap: { viewIdentity: 'split' }, pages: [{ frame: 3, rendering: false, width: 180, rows: 150 },
      { frame: 5, rendering: false, width: 180, rows: 150 }], dimensions: { columns: 180, rows: 150 },
    effectiveTheme: { family: 'github', variant: 'dark' },
    themeEvidence: { family: 'github', variant: 'dark', evidence: { selectedFamily: 'github', themeModeLock: 'dark' } },
    themeSwitch: { family: 'github', variant: 'dark' } };
  return { fixture, normalized, themeWitness, raw };
}

test('only a complete mapped diff with an equivalent opposite-mode structural palette stays unresolved', () => {
  const { fixture, normalized, themeWitness, raw } = equivalentModeFrame();
  assert.equal(hasEquivalentStructuralThemeWithoutRgbWitness(fixture, normalized, themeWitness), true);
  assert.equal(approvedUnresolvedOpenCodeSweepFrame(raw, fixture, 'github', 'dark'), true);

  const changedMode = structuredClone(themeWitness);
  changedMode.structuralModes.light.diffRemovedBg++;
  assert.equal(hasEquivalentStructuralThemeWithoutRgbWitness(fixture, normalized, changedMode), false);
  const wrongObservedColor = structuredClone(themeWitness);
  wrongObservedColor.observations[0].observed[0].color.value++;
  assert.equal(hasEquivalentStructuralThemeWithoutRgbWitness(fixture, normalized, wrongObservedColor), false);
  const incomplete = structuredClone(fixture);
  incomplete.logicalRows.push({ role: 'added', text: 'missing' });
  assert.equal(hasEquivalentStructuralThemeWithoutRgbWitness(incomplete, normalized, themeWitness), false);

  const staleFrame = structuredClone(raw);
  staleFrame.pages[0].rendering = true;
  assert.equal(approvedUnresolvedOpenCodeSweepFrame(staleFrame, fixture, 'github', 'dark'), false);
  const wrongReason = structuredClone(raw);
  wrongReason.readiness.reasonCode = 'stale-frame';
  assert.equal(approvedUnresolvedOpenCodeSweepFrame(wrongReason, fixture, 'github', 'dark'), false);
  const wrongTheme = structuredClone(raw);
  wrongTheme.themeSwitch.family = 'catppuccin';
  assert.equal(approvedUnresolvedOpenCodeSweepFrame(wrongTheme, fixture, 'github', 'dark'), false);
});

test('only the exact native diff-view refusal is classified as non-comparable', () => {
  assert.equal(isApprovedDiffViewIdentityMismatch(new Error('Diff view identity mismatch'), 'diff'), true);
  assert.equal(isApprovedDiffViewIdentityMismatch(new Error('Diff view identity mismatch: extra'), 'diff'), false);
  assert.equal(isApprovedDiffViewIdentityMismatch(Object.assign(new TypeError('Diff view identity mismatch')), 'diff'), false);
  assert.equal(isApprovedDiffViewIdentityMismatch(new Error('Diff view identity mismatch'), 'source'), false);
});

test('OpenCode prefix filtering keeps the exact native theme among related results', () => {
  const screen = ['Themes                         esc', 'Search', 'catppuccin', 'catppuccin-frappe', 'catppuccin-macchiato', ''];
  const rows = themePickerRows({ screen });
  assert.deepEqual(rows.map(row => row.family), ['catppuccin', 'catppuccin-frappe', 'catppuccin-macchiato']);
  assert.ok(rows.some(row => row.family === 'catppuccin'));
});

test('theme sweep CLI preserves the requested ordered family sequence', () => {
  const options = parseOptions(['sweep', ...base, '--families', 'github,one-dark,github', '--prepared', resolve('opencode-prepared.json')]);
  assert.equal(options.command, 'sweep');
  assert.equal(options.fixture, 'python-core');
  assert.equal(options.variant, 'dark');
  assert.deepEqual(options.families, ['github', 'one-dark', 'github']);
  assert.equal(options.prepared, resolve('opencode-prepared.json'));
});
test('theme sweep rejects a native-only family before either application collector starts', async () => {
  const root = mkdtempSync(join(tmpdir(), 'highlight-sweep-family-preflight-'));
  const output = join(root, 'sweep'), collectionStarts = [];
  const registry = Object.fromEntries(['opencode', 'pi-tidy-ui'].map(adapter => [adapter, {
    collectSweep: 'collectSweep',
    load: async () => ({ ...await adapters[adapter].load(), collectSweep: async () => { collectionStarts.push(adapter); } }),
  }]));
  try {
    await assert.rejects(executeSweep({ families: ['github', 'lucent-orng'], output }, undefined, undefined, undefined, registry),
      /Theme sweep families must be supported by both OpenCode and pi-tidy-ui; pi-tidy-ui does not support: lucent-orng/);
    assert.deepEqual(collectionStarts, [], 'both application theme catalogues are checked before collection');
    assert.equal(existsSync(output), false, 'preflight failure leaves no partial frame artifacts');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('capture execution retains fixture diagnostics but starts no collectors for a native-only family', async () => {
  const root = mkdtempSync(join(tmpdir(), 'highlight-sweep-family-execute-'));
  const output = join(root, 'sweep'); mkdirSync(output);
  const inputs = readInputs(), collectionStarts = [];
  const registry = Object.fromEntries(['opencode', 'pi-tidy-ui'].map(adapter => [adapter, {
    collectSweep: 'collectSweep',
    load: async () => ({ ...await adapters[adapter].load(), collectSweep: async () => { collectionStarts.push(adapter); } }),
  }]));
  try {
    await assert.rejects(execute({ command: 'sweep', fixture: 'python-core', families: ['github', 'lucent-orng'],
      output, variant: 'dark', prepared: join(root, 'missing-prepared.json'), binary: '/usr/bin/opencode', columns: 180, rows: 150 }, inputs, registry),
    /Theme sweep families must be supported by both OpenCode and pi-tidy-ui; pi-tidy-ui does not support: lucent-orng/);
    assert.deepEqual(collectionStarts, [], 'the sweep preflight rejects before either application collector starts');
    assert.deepEqual(readdirSync(output), ['fixture.json'], 'capture execution preserves fixture diagnostics without app-specific frame directories');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('theme sweep rejects a saved capture substituted after collection', async () => {
  const root = mkdtempSync(join(tmpdir(), 'highlight-sweep-capture-substitution-'));
  const output = join(root, 'sweep'), prepared = join(root, 'prepared.json');
  writeFileSync(prepared, '{}\n');
  const inputs = readInputs(), fixture = { id: 'saved-capture-probe', kind: 'source', content: 'x',
    sha256: digest(Buffer.from('x')), cases: [] };
  let substituted = false, substitutedApplication;
  const registry = Object.fromEntries(['opencode', 'pi-tidy-ui'].map(adapter => [adapter, {
    collectSweep: 'collectSweep',
    load: async () => ({ supportsThemeFamily: () => true, collectSweep: async ({ families, variant, dimensions, output: adapterOutput, onFrame }) => {
      for (const [index, family] of families.entries()) {
        const raw = { pages: [{ width: dimensions.columns, rows: dimensions.rows, rendering: false, receipt: { id: index + 1 },
          cells: [[testCell('x', adapter === 'opencode' ? 0x112233 : 0x445566)]] }],
          readiness: { status: 'ready', method: 'controlled-substitution-probe' }, effectiveTheme: { family, variant },
          identity: { application: adapter, version: 'controlled-probe' }, runtimeAssets: [],
          sourceMap: { tabSize: 4, tabMode: 'stops', maps: [[{ row: 0, line: 1, column: 0, start: 0, end: 1 }]] } };
        await onFrame({ family, raw });
        if (adapter === 'pi-tidy-ui' && index === 0) {
          const openCodePath = join(output, 'opencode', 'frames', '00-github', 'capture.json');
          const piPath = join(adapterOutput, 'frames', '00-github', 'capture.json');
          writeFileSync(openCodePath, readFileSync(piPath));
          substitutedApplication = JSON.parse(readFileSync(openCodePath, 'utf8')).application;
          substituted = true;
        }
      }
    } }),
  }]));
  try {
    let failure;
    try {
      await executeSweep({ output, prepared, families: ['github', 'one-dark'], variant: 'dark', columns: 1, rows: 1 },
        inputs, { manifestSha256: 'controlled-probe' }, fixture, registry);
    } catch (error) { failure = error; }
    assert.equal(substituted, true, 'the Pi collector replaces the already-saved OpenCode frame');
    assert.equal(substitutedApplication, 'pi-tidy-ui', 'the substituted bytes are a valid capture from the other app');
    assert.equal(existsSync(join(output, 'comparisons', '00-github', 'comparison.json')), false,
      'a substituted capture must not produce an accepted comparison');
    assert.ok(failure, 'the sweep must reject saved capture bytes that differ from the recorded frame digest');
    assert.match(failure.message, /opencode github saved capture digest mismatch/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('theme sweep CLI rejects omitted or malformed family sequences and missing OpenCode inputs', () => {
  const prepared = resolve('opencode-prepared.json');
  assert.throws(() => parseOptions(['sweep', ...base, '--prepared', prepared]), /families/);
  assert.throws(() => parseOptions(['sweep', ...base, '--families', 'github,one-dark,github']), /prepared/);
  const command = (families, preparedPath = prepared) => parseOptions([
    'sweep', ...base, '--families', families, '--prepared', preparedPath,
  ]);
  assert.throws(() => command(''), /families/);
  assert.throws(() => command('github,,one-dark'), /families/);
  assert.throws(() => command('GitHub,one-dark'), /families/);
  assert.throws(() => command('github,one-dark,github', 'relative-prepared.json'), /prepared/);
  const noBinary = base.filter((value, index) => index !== base.length - 1);
  assert.throws(() => parseOptions(['sweep', ...noBinary, '--families', 'github,one-dark,github', '--prepared', prepared]), /binary/);
});

test('sweep summaries separate changed source positions, per-channel counts, and geometry', () => {
  assert.deepEqual(summarizeComparison({ changed: Array.from({ length: 1225 }, () => ({})), positionsCompared: 1225,
    differences: { foreground: 1208, background: 2, attributes: 9 }, geometryDifferences: [{}] }, 'source'), {
    changedSourcePositions: 1225, sourcePositionsCompared: 1225,
    channelDifferences: { foreground: 1208, background: 2, attributes: 9 }, sourceProjectionWidthDifferences: 1,
  });
  assert.deepEqual(summarizeComparison({ differences: [{ channel: 'bodyBackground' }, { channel: 'lineNumber' }], rowsCompared: 12,
    geometryDifferences: { sourceProjectionDifferences: [{}] } }, 'diff'), {
    changedStructuralChannelEntries: 2, structuralRowsCompared: 12,
    channelDifferences: { bodyBackground: 1, lineNumber: 1 }, sourceProjectionWidthDifferences: 1,
  });
});

test('sweep cycle rejects stale B paint, failed A restoration, and theme-dependent source geometry', () => {
  const a = sourceCapture('github', 0x123456), b = sourceCapture('one-dark', 0xabcdef), aAgain = sourceCapture('github', 0x123456);
  const result = verifySweepRoundTrip([a, b, aAgain], { kind: 'source' }, 'test adapter');
  assert.equal(result.repeat.changedSourcePositions, 0);
  assert.equal(result.transition.changedSourcePositions, 1);
  assert.throws(() => verifySweepRoundTrip([a, sourceCapture('one-dark', 0x123456), aAgain], { kind: 'source' }, 'test adapter'),
    /switch produced no distinguishable physical style change/);
  assert.throws(() => verifySweepRoundTrip([a, b, sourceCapture('github', 0x654321)], { kind: 'source' }, 'test adapter'),
    /did not restore the original physical styles/);

  const wideA = sourceCapture('github', 0x123456, '\tX', 4);
  const narrowB = sourceCapture('one-dark', 0xabcdef, '\tX', 2);
  assert.throws(() => verifySweepRoundTrip([wideA, narrowB, wideA], { kind: 'source' }, 'test adapter'), /source projection width/i);
});

test('diff sweep geometry guard detects width, page, structural-surface, and tab changes', () => {
  const baseGeometry = { sourceProjectionDifferences: [], leftScreen: [{ width: 100 }], rightScreen: [{ width: 100 }],
    leftSurfaces: [{ kind: 'body', start: 4, end: 12 }], rightSurfaces: [{ kind: 'body', start: 4, end: 12 }],
    leftTab: { size: 2, mode: 'fixed' }, rightTab: { size: 2, mode: 'fixed' } };
  const report = geometryDifferences => ({ geometryDifferences });
  assert.doesNotThrow(() => assertSweepGeometryUnchanged(report(baseGeometry), 'diff', 'test adapter', 'A→B'));

  const controls = [
    [ { ...baseGeometry, sourceProjectionDifferences: [{}] }, /source projection width/ ],
    [ { ...baseGeometry, rightScreen: [{ width: 99 }] }, /terminal page geometry/ ],
    [ { ...baseGeometry, rightSurfaces: [{ kind: 'body', start: 4, end: 11 }] }, /structural surface geometry/ ],
    [ { ...baseGeometry, rightTab: { size: 4, mode: 'stops' } }, /diff tab projection/ ],
  ];
  for (const [geometry, message] of controls) {
    assert.throws(() => assertSweepGeometryUnchanged(report(geometry), 'diff', 'test adapter', 'A→B'), message);
  }
});
test('OpenCode waits for delayed theme KV after the closed frame without another render', { timeout: 2000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const directory = mkdtempSync(join(tmpdir(), 'pi-tidy-ui-theme-kv-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const configPath = join(directory, 'tui.json'), kvPath = join(directory, 'kv.json');
  writeFileSync(configPath, JSON.stringify({ theme: 'aura', mouse: false, diff_style: 'stacked' }));
  const writeKv = theme => writeFileSync(kvPath, JSON.stringify({ theme, theme_mode_lock: 'dark',
    tool_details_visibility: true, sidebar: 'hide' }));
  writeKv('github');
  const frame = { frame: 37, rendering: false, screen: [''] }, snapshots = [];
  const pty = { state: { completedRenders: 37, rendering: false }, check() {}, snapshot() {
    snapshots.push({ frame: frame.frame, theme: JSON.parse(readFileSync(kvPath, 'utf8')).theme });
    return frame;
  } };
  const pending = waitForOpenCodeTheme(pty, 'catppuccin-macchiato', 'dark', { configPath, kvPath },
    'stacked', 'aura', 36);
  assert.equal(await Promise.race([pending, turn('pending')]), 'pending');
  assert.deepEqual(snapshots.at(-1), { frame: 37, theme: 'github' });
  t.mock.timers.runAll();
  assert.equal(await Promise.race([pending, turn('pending')]), 'pending', 'time alone cannot publish the new preference');
  writeKv('catppuccin-macchiato');
  t.mock.timers.runAll();
  const result = await pending;
  assert.equal(result.page.frame, 37);
  assert.equal(result.effectiveTheme.family, 'catppuccin-macchiato');
  assert.equal(result.effectiveTheme.variant, 'dark');
  assert.equal(pty.state.completedRenders, 37);
  assert.deepEqual(snapshots.at(-1), { frame: 37, theme: 'catppuccin-macchiato' });
});
