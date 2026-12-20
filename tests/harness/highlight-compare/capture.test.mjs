import '../../fixtures/test-guard.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { adapters } from '../../../scripts/highlight-compare/adapters/index.mjs';
import { execute } from '../../../scripts/highlight-compare/capture.mjs';
import { digest, logicalLines, normalizeSource } from '../../../scripts/highlight-compare/model.mjs';
import { mapOpenCodeDiff } from '../../../scripts/highlight-compare/adapters/opencode-diff.mjs';
import { readInputs } from '../../../scripts/test/context.mjs';
import { loadOpenCodeTheme, prepareOpenCodeTheme, assessOpenCodeSourceTheme } from '../../../scripts/highlight-compare/adapters/opencode-theme.mjs';
import { verifyThemeState } from '../../../scripts/highlight-compare/adapters/opencode.mjs';

function reference(fixture, readiness, { foregrounds = [0x123456], effectiveTheme = { family: 'github', variant: 'dark' } } = {}) {
  const lines = logicalLines(fixture.content), rows = 150, width = 180;
  const cells = Array.from({ length: rows }, (_, row) => Array.from({ length: width }, (_, column) => ({
    text: lines[row]?.text[column] ?? ' ', width: 1, fg: foregrounds[(row * width + column) % foregrounds.length], fgMode: 0x3000000, bg: 0, bgMode: 0,
  })));
  return { pages: [{ width, rows, screen: cells.map(row => row.map(cell => cell.text).join('')), cells }], readiness,
    effectiveTheme, identity: { version: 'test-only-reference' }, runtimeAssets: [],
    sourceMap: { tabSize: 4, tabMode: 'stops', maps: [lines.map((line, row) => ({ row, line: row + 1, column: 0, start: 0, end: line.text.length }))] } };
}

async function collect(readiness, check, { fixture: fixtureId = 'python-3.14', build = reference, columns = 180, rows = 150 } = {}) {
  const output = mkdtempSync(join(tmpdir(), 'highlight-reference-'));
  let loads = 0;
  adapters['test-reference'] = { collect: 'collect', load: async () => {
    loads++;
    return { collect: async ({ fixture }) => build(fixture, readiness) };
  } };
  try {
    await check(() => execute({ command: 'collect', adapter: 'test-reference', fixture: fixtureId,
      theme: 'github', variant: 'dark', columns, rows, output }), output);
    assert.equal(loads, 1);
  } finally { delete adapters['test-reference']; rmSync(output, { recursive: true, force: true }); }
}

test('a registered reference without native numbered gutters traverses the common capture pipeline', async () => {
  await collect({ status: 'ready', method: 'test-only-reference' }, async (run, output) => {
    await run();
    const result = JSON.parse(readFileSync(join(output, 'capture.json'), 'utf8'));
    assert.equal(result.application, 'test-reference');
    assert.equal(result.status, 'ready');
    assert.equal(result.fixture.sha256, digest(result.source));
    assert.equal(result.coveredLines, logicalLines(result.source).length);
    assert.equal(result.spans.map(span => span.text).join(''), result.source.replaceAll('\n', ''));
    assert.equal(result.identity.application.version, 'test-only-reference');
    assert.equal(result.spans[0].projection[0].style.foreground.value, 0x123456);
  });
});

test('exact source coverage cannot turn unresolved adapter readiness into an accepted capture', async () => {
  await collect({ status: 'unresolved', method: 'test-only-reference' }, async (run, output) => {
    await assert.rejects(run, /Adapter did not establish ready/);
    assert.equal(existsSync(join(output, 'capture.json')), false);
    assert.equal(JSON.parse(readFileSync(join(output, 'readiness.json'), 'utf8')).status, 'unresolved');
  });
});
test('fallback-colored multistyle source cannot become a capture with matching native theme state', async () => {
  const root = mkdtempSync(join(tmpdir(), 'highlight-source-theme-gate-'));
  try {
    const inputs = readInputs(), native = { commit: '810c0eba1a7348036f8bdf61e6632d0c36c6876c', version: '1.19.5' };
    const themeRoot = join(root, 'prepared'); mkdirSync(themeRoot);
    const themeInputs = prepareOpenCodeTheme({ inputs, output: themeRoot, theme: 'github', variant: 'dark', ...native });
    const target = loadOpenCodeTheme({ root: themeRoot, themeInputs }, 'github', 'dark', native.commit, native.version);
    const paletteProbe = assessOpenCodeSourceTheme({ spans: [] }, target);
    const fallbackColors = paletteProbe.themeTransition.fallbackColors.slice(0, 3);
    assert.ok(fallbackColors.length > 1, 'native fallback provides multiple source colors');

    const configPath = join(root, 'tui.json'), kvPath = join(root, 'kv.json');
    writeFileSync(configPath, JSON.stringify({ theme: 'github', mouse: false, diff_style: 'stacked' }));
    writeFileSync(kvPath, JSON.stringify({ theme: 'github', theme_mode_lock: 'dark', tool_details_visibility: true, sidebar: 'hide' }));
    const nativeLog = `message="applying tui config" path=${JSON.stringify(configPath)} order=1\n`;
    const effectiveTheme = verifyThemeState('github', 'dark', configPath, kvPath, nativeLog);
    let assessment, mappedForegrounds;

    await collect({ status: 'ready' }, async (run, output) => {
      await assert.rejects(run, /Adapter did not establish ready/);
      assert.equal(effectiveTheme.family, 'github');
      assert.equal(effectiveTheme.variant, 'dark');
      assert.equal(effectiveTheme.evidence.nativeApplied.records, 1);
      assert.equal(assessment.status, 'unresolved');
      assert.equal(assessment.themeTransition.status, 'indistinguishable');
      assert.deepEqual(assessment.themeTransition.witnesses, []);
      assert.ok(mappedForegrounds.size > 1, 'the exact mapped source contains multiple fallback colors');
      assert.equal(existsSync(join(output, 'pages.json')), true);
      const readiness = JSON.parse(readFileSync(join(output, 'readiness.json'), 'utf8'));
      assert.equal(readiness.status, 'unresolved');
      assert.equal(readiness.themeTransition.status, 'indistinguishable');
      assert.equal(existsSync(join(output, 'capture.json')), false);
    }, { fixture: 'python-core', build(fixture) {
      const raw = reference(fixture, { status: 'ready' }, { foregrounds: fallbackColors, effectiveTheme });
      const normalized = normalizeSource(fixture.content, raw.pages, raw.sourceMap.maps,
        { tabSize: raw.sourceMap.tabSize, tabMode: raw.sourceMap.tabMode });
      mappedForegrounds = new Set(normalized.spans.flatMap(span => span.projection.map(glyph => glyph.style.foreground.value)));
      assessment = assessOpenCodeSourceTheme(normalized, target);
      raw.readiness = assessment;
      return raw;
    } });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the common preparation pipeline forwards the requested native family and variant', async () => {
  const output = mkdtempSync(join(tmpdir(), 'highlight-prepare-'));
  let selected;
  adapters['test-reference'] = { prepare: 'prepare', load: async () => ({ prepare: async ({ theme, variant }) => {
    selected = { theme, variant };
    return { schema: 1, selected };
  } }) };
  try {
    await execute({ command: 'prepare', adapter: 'test-reference', theme: 'one-dark', variant: 'light', output });
    assert.deepEqual(selected, { theme: 'one-dark', variant: 'light' });
    assert.deepEqual(JSON.parse(readFileSync(join(output, 'prepared.json'), 'utf8')).selected, selected);
  } finally { delete adapters['test-reference']; rmSync(output, { recursive: true, force: true }); }
});

function diffReference(fixture, readiness) {
  const digits = String(Math.max(...fixture.logicalRows.flatMap(row => [row.oldLine ?? 0, row.newLine ?? 0]))).length;
  const screen = ['  ┃', '  ┃  ← Edit ' + fixture.filename, '  ┃', ...fixture.logicalRows.map(row => {
    const number = row.newLine ?? row.oldLine, sign = row.role === 'added' ? '+' : row.role === 'removed' ? '-' : ' ';
    return '  ┃    ' + String(number).padStart(digits) + ' ' + sign + ' ' + row.text;
  }), '  ┃'].map(row => row.padEnd(80));
  while (screen.length < 10) screen.push(' '.repeat(80));
  const pages = [{ width: 80, rows: 10, screen, cells: screen.map(row => Array.from(row, text => ({
    text, width: 1, fg: 0x123456, fgMode: 0x3000000, bg: 0x010409, bgMode: 0x3000000,
  }))) }];
  return { pages, readiness, diffMap: mapOpenCodeDiff(fixture, pages),
    effectiveTheme: { family: 'github', variant: 'dark' }, identity: { version: 'test-only-diff-reference' }, runtimeAssets: [] };
}

test('a registered diff reference traverses native mapping, stored comparison and readable reporting', async () => {
  await collect({ status: 'ready', method: 'test-only-diff-reference' }, async (run, output) => {
    await run();
    const capturePath = join(output, 'capture.json'), capture = JSON.parse(readFileSync(capturePath, 'utf8'));
    assert.equal(capture.application, 'test-reference');
    assert.equal(capture.fixture.kind, 'diff');
    assert.equal(capture.viewIdentity, 'unified');
    assert.deepEqual(capture.logicalRows.map(row => row.role), ['added', 'added', 'added']);
    assert.equal(capture.logicalRows[0].text, '');
    assert.equal(capture.sources.unified.coveredLines, 3);
    assert.equal(capture.identity.application.version, 'test-only-diff-reference');
    assert.ok(capture.evidence.diffMap.sha256);
    const comparison = join(output, 'comparison'); mkdirSync(comparison);
    await execute({ command: 'compare', left: capturePath, right: capturePath, output: comparison });
    const report = JSON.parse(readFileSync(join(comparison, 'comparison.json'), 'utf8'));
    assert.equal(report.fixture.kind, 'diff');
    assert.equal(report.differences.length, 0);
    const markdown = readFileSync(join(comparison, 'comparison.md'), 'utf8');
    assert.match(markdown, /structural diff comparison/i);
    for (const channel of ['bodyBackground', 'gutterBackground', 'paddingBackground', 'lineNumberForeground', 'signForeground']) {
      assert.ok(markdown.includes(channel), channel + ' remains independently readable');
    }
    assert.match(markdown, /#010409/);
    assert.match(markdown, /#123456/);
    assert.equal(existsSync(join(comparison, 'comparison.ansi')), true, 'diff comparison includes literal captured-style excerpts');
  }, { fixture: 'empty-old-side-with-blank-addition', build: diffReference, columns: 80, rows: 10 });
});

test('complete diff mapping cannot turn unresolved structural readiness into an accepted capture', async () => {
  await collect({ status: 'unresolved', reason: 'test-only-native-theme-pending' }, async (run, output) => {
    await assert.rejects(run, /Adapter did not establish ready/);
    assert.equal(existsSync(join(output, 'capture.json')), false);
    assert.equal(JSON.parse(readFileSync(join(output, 'readiness.json'), 'utf8')).status, 'unresolved');
  }, { fixture: 'empty-old-side-with-blank-addition', build: diffReference, columns: 80, rows: 10 });
});

test('a source comparison emits side-by-side terminal-style excerpts as well as exact data', async () => {
  await collect({ status: 'ready', method: 'test-only-reference' }, async (run, output) => {
    await run();
    const capturePath = join(output, 'capture.json'), comparison = join(output, 'comparison');
    mkdirSync(comparison);
    await execute({ command: 'compare', left: capturePath, right: capturePath, output: comparison });
    assert.equal(existsSync(join(comparison, 'comparison.json')), true);
    assert.equal(existsSync(join(comparison, 'comparison.md')), true);
    assert.equal(existsSync(join(comparison, 'comparison.ansi')), true, 'source comparison includes literal captured-style excerpts');
    assert.equal(readFileSync(join(comparison, 'comparison.ansi'), 'utf8').includes('\x1b['), true, 'the preview retains terminal styles, not just uncolored text');
  });
});
