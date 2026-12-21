import '../../../fixtures/test-guard.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readInputs } from '../../../../scripts/test/context.mjs';
import { collectOpenCode, collectOpenCodeSweep, neutralWorkspace, sourceProfileForFixture, validatePreparedSourceProfile,
  validateTheme, verifyRuntimeAssets, verifyThemeState, writeSessionFixture } from '../../../../scripts/highlight-compare/adapters/opencode.mjs';
import { prepareOpenCodeTheme } from '../../../../scripts/highlight-compare/adapters/opencode-theme.mjs';
import { mapOpenCodeSource, styledSourceWitness } from '../../../../scripts/highlight-compare/adapters/opencode-source.mjs';
import { digest, normalizeSource } from '../../../../scripts/highlight-compare/model.mjs';


function sourceFixture(id, language, filename, content = '/* first line */\nexport const value = 1;\n') {
  return { kind: 'source', id, language, version: 'test-version', filename, content, sha256: digest(content) };
}

function markedProfile(fixture, parserKind = sourceProfileForFixture(fixture).parserKind) {
  return { ...sourceProfileForFixture(fixture), parserKind, warmup: { fixtureId: fixture.id, filename: fixture.filename,
    fixtureSha256: fixture.sha256, witness: { frame: 3, styles: [{}, {}], observations: [{}] } } };
}
function preparedPython(root, fixture, { withWasm = true } = {}) {
  const preparedRoot = join(root, 'prepared'); mkdirSync(preparedRoot);
  const wasm = 'python wasm bytes', query = '(identifier) @variable\n';
  const wasmPath = join(preparedRoot, 'tree-sitter-python.wasm'), queryPath = join(preparedRoot, 'python-124e65af.scm');
  if (withWasm) writeFileSync(wasmPath, wasm);
  writeFileSync(queryPath, query);
  return { schema: 1, root: preparedRoot, binary: { sha256: '7df4e4136301f16589b0f30bf91a61380fca5f8ef22dd36570f5ebe1d4ec802c' },
    openTui: { commit: '0c8c4f7cff2927e3df63a9757a45eff9a343611c' }, sourceProfile: markedProfile(fixture),
    runtimeAssets: [
      { path: wasmPath, sha256: digest(wasm), bytes: Buffer.byteLength(wasm) },
      { path: queryPath, sha256: digest(query), bytes: Buffer.byteLength(query) },
    ] };
}

function markerExecutable(root) {
  const marker = join(root, 'binary-launched'), binary = join(root, 'fake-opencode');
  writeFileSync(binary, `#!/bin/sh\nprintf launched > ${JSON.stringify(marker)}\n`, { mode: 0o700 });
  return { binary, marker };
}


test('OpenCode source profile maps bundled and native manifest filetypes without inventing a Bash alias', () => {
  for (const [fixture, expected] of [
    [sourceFixture('ts', 'typescript', 'sample.ts'), { language: 'typescript', nativeFiletype: 'typescript', parserKind: 'bundled' }],
    [sourceFixture('js', 'javascript', 'sample.js'), { language: 'javascript', nativeFiletype: 'typescript', parserKind: 'bundled' }],
    [sourceFixture('md', 'markdown', 'sample.md'), { language: 'markdown', nativeFiletype: 'markdown', parserKind: 'bundled' }],
    [sourceFixture('sh', 'bash', 'sample.sh'), { language: 'bash', nativeFiletype: 'shellscript', parserKind: 'external' }],
    [sourceFixture('cpp', 'cpp', 'sample.cpp'), { language: 'cpp', nativeFiletype: 'cpp', parserKind: 'external' }],
  ]) assert.deepEqual(sourceProfileForFixture(fixture), expected);
  assert.throws(() => sourceProfileForFixture(sourceFixture('wrong-sh', 'shellscript', 'sample.sh')), /manifest language/);
});

test('OpenCode external runtime assets must match both the selected native grammar and query', () => {
  const python = sourceProfileForFixture(sourceFixture('python', 'python', 'sample.py'));
  const assets = [
    { path: '/profile/tree-sitter/languages/tree-sitter-python.wasm' },
    { path: '/profile/tree-sitter/queries/python-124e65af.scm' },
  ];
  assert.doesNotThrow(() => verifyRuntimeAssets(assets, python));
  assert.throws(() => verifyRuntimeAssets([assets[0], { path: '/profile/tree-sitter/queries/cpp-deadbeef.scm' }], python), /python highlight query/);
  assert.throws(() => verifyRuntimeAssets([], python), /python Tree-sitter WASM grammar/);
  const shellscript = sourceProfileForFixture(sourceFixture('bash', 'bash', 'sample.sh'));
  assert.throws(() => verifyRuntimeAssets([
    { path: '/profile/tree-sitter/languages/tree-sitter-bash.wasm' },
    { path: '/profile/tree-sitter/queries/bash-deadbeef.scm' },
  ], shellscript), /shellscript Tree-sitter WASM grammar/);
});

test('OpenCode permits empty bundled assets only with pinned runtime and mapped frame evidence', () => {
  const profile = sourceProfileForFixture(sourceFixture('md', 'markdown', 'sample.md'));
  const prepared = { binary: { sha256: '7df4e4136301f16589b0f30bf91a61380fca5f8ef22dd36570f5ebe1d4ec802c' },
    openCode: { commit: '810c0eba1a7348036f8bdf61e6632d0c36c6876c' },
    openTui: { commit: '0c8c4f7cff2927e3df63a9757a45eff9a343611c' } };
  const witness = { frame: 4, styles: [{ foreground: 1 }, { foreground: 2 }], observations: [{ line: 1 }] };
  assert.throws(() => verifyRuntimeAssets([], profile, { prepared, warmupWitness: undefined }), /mapped foreground\/font evidence/);
  assert.doesNotThrow(() => verifyRuntimeAssets([], profile, { prepared, warmupWitness: witness }));
});

test('OpenCode source preparation is reusable by same-language Markdown and rejects cross-language or legacy use', () => {
  const first = sourceFixture('markdown-a', 'markdown', 'first.md'), second = sourceFixture('markdown-b', 'markdown', 'second.md');
  const prepared = { sourceProfile: markedProfile(first) };
  assert.equal(validatePreparedSourceProfile(prepared, second), prepared.sourceProfile);
  assert.throws(() => validatePreparedSourceProfile(prepared, sourceFixture('js', 'javascript', 'sample.js')), /source language mismatch/);
  assert.deepEqual(validatePreparedSourceProfile({}, sourceFixture('py', 'python', 'sample.py')),
    { language: 'python', nativeFiletype: 'python', parserKind: 'external' });
  assert.equal(validatePreparedSourceProfile({}, { kind: 'diff', id: 'diff', filename: 'diff.txt' }), undefined);
  assert.throws(() => validatePreparedSourceProfile({}, first), /only Python source and diff fixtures/);
});
test('OpenCode no-ID Python warmup profile remains compatible with Python and diff', () => {
  const warmup = sourceFixture('runtime-asset-warmup', 'python', 'warmup.py',
    'def highlight_ready():\n    value = "prepared"\n    return value\n');
  const prepared = { sourceProfile: markedProfile(warmup) };
  assert.equal(validatePreparedSourceProfile(prepared, sourceFixture('python-core', 'python', 'python-core.py')), prepared.sourceProfile);
  assert.equal(validatePreparedSourceProfile(prepared, { kind: 'diff', id: 'diff', filename: 'diff.txt' }), prepared.sourceProfile);
});

test('OpenCode external prepared assets must be contained regular files with exact sizes and hashes', () => {
  const root = mkdtempSync(join(tmpdir(), 'hc-prepared-external-assets-'));
  try {
    const fixture = sourceFixture('python-core', 'python', 'sample.py'), profile = sourceProfileForFixture(fixture);
    const prepared = preparedPython(root, fixture), assets = prepared.runtimeAssets;
    assert.doesNotThrow(() => verifyRuntimeAssets(assets, profile, { prepared }));
    assert.throws(() => verifyRuntimeAssets([...assets, null], profile, { prepared }), /asset descriptor/);
    assert.throws(() => verifyRuntimeAssets([{ ...assets[0], path: 'tree-sitter-python.wasm' }, assets[1]], profile, { prepared }), /absolute/);
    assert.throws(() => verifyRuntimeAssets(assets, profile, { prepared: { ...prepared, binary: { sha256: '0'.repeat(64) } } }), /pinned/);

    const outside = join(root, 'tree-sitter-python.wasm');
    writeFileSync(outside, 'python wasm bytes');
    assert.throws(() => verifyRuntimeAssets([{ ...assets[0], path: outside }, assets[1]], profile, { prepared }), /escaped/);
    assert.throws(() => verifyRuntimeAssets([{ ...assets[0], bytes: assets[0].bytes + 1 }, assets[1]], profile, { prepared }), /size/);
    assert.throws(() => verifyRuntimeAssets([{ ...assets[0], sha256: '0'.repeat(64) }, assets[1]], profile, { prepared }), /hash/);

    const wasmPath = assets[0].path;
    rmSync(wasmPath); mkdirSync(wasmPath);
    assert.throws(() => verifyRuntimeAssets(assets, profile, { prepared }), /regular file/);
    rmSync(wasmPath, { recursive: true });
    assert.throws(() => verifyRuntimeAssets(assets, profile, { prepared }), /missing/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('OpenCode collection rejects a missing external asset before output or executable launch', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hc-prepared-asset-admission-'));
  try {
    const fixture = sourceFixture('python-core', 'python', 'sample.py');
    const prepared = preparedPython(root, fixture, { withWasm: false });
    const { binary, marker } = markerExecutable(root), output = join(root, 'capture');
    await assert.rejects(collectOpenCodeSweep({ inputs: readInputs(), binary, prepared, fixture, families: ['github'],
      variant: 'dark', dimensions: { columns: 80, rows: 24 }, output, onFrame() {} }), /missing/);
    assert.equal(existsSync(output), false);
    assert.equal(existsSync(marker), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('OpenCode collection hashes the actual pinned executable before output or --version', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hc-prepared-binary-admission-'));
  try {
    const fixture = sourceFixture('python-core', 'python', 'sample.py');
    const prepared = preparedPython(root, fixture), { binary, marker } = markerExecutable(root), output = join(root, 'capture');
    await assert.rejects(collectOpenCodeSweep({ inputs: readInputs(), binary, prepared, fixture, families: ['github'],
      variant: 'dark', dimensions: { columns: 80, rows: 24 }, output, onFrame() {} }), /hash differs|pinned/);
    assert.equal(existsSync(output), false);
    assert.equal(existsSync(marker), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});


test('OpenCode collect and sweep reject mismatched source preparation before output or app launch', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hc-source-profile-admission-'));
  try {
    const inputs = readInputs(), python = sourceFixture('python', 'python', 'sample.py');
    const prepared = { schema: 1, openTui: { commit: '0c8c4f7cff2927e3df63a9757a45eff9a343611c' },
      sourceProfile: markedProfile(python), runtimeAssets: [] };
    const fixture = sourceFixture('typescript', 'typescript', 'sample.ts');
    const sweepOutput = join(root, 'sweep'), collectOutput = join(root, 'collect');
    await assert.rejects(collectOpenCodeSweep({ inputs, binary: join(root, 'missing-opencode'), prepared, fixture,
      families: ['github'], variant: 'dark', dimensions: { columns: 80, rows: 24 }, output: sweepOutput, onFrame() {} }), /source language mismatch/);
    await assert.rejects(collectOpenCode({ inputs, binary: join(root, 'missing-opencode'), prepared, fixture,
      theme: 'github', variant: 'dark', dimensions: { columns: 80, rows: 24 }, output: collectOutput }), /source language mismatch/);
    assert.equal(existsSync(sweepOutput), false);
    assert.equal(existsSync(collectOutput), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test('one-shot OpenCode collection refuses a prepared descriptor for another family before launch', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hc-one-shot-theme-admission-'));
  try {
    const inputs = readInputs(), preparedRoot = join(root, 'prepared'); mkdirSync(preparedRoot);
    const themeInputs = prepareOpenCodeTheme({ inputs, output: preparedRoot, theme: 'github', variant: 'dark',
      commit: '810c0eba1a7348036f8bdf61e6632d0c36c6876c', version: '1.19.5' });
    const prepared = { schema: 1, root: preparedRoot, openTui: { commit: '0c8c4f7cff2927e3df63a9757a45eff9a343611c' },
      themeInputs, binary: { sha256: '0'.repeat(64) }, runtimeAssets: [] };
    const fixture = { id: 'unit-diff', kind: 'diff', filename: 'sample.txt', before: '', after: 'new\n',
      patch: '--- a/sample.txt\n+++ b/sample.txt\n@@ -0,0 +1 @@\n+new\n' };
    for (const attempt of [1, 2]) {
      const output = join(root, `capture-${attempt}`);
      await assert.rejects(collectOpenCode({ inputs, binary: join(root, 'missing-opencode'), prepared, fixture,
        theme: 'one-dark', variant: 'dark', dimensions: { columns: 80, rows: 24 }, output }), /Prepared native theme family mismatch/);
      assert.equal(existsSync(output), false, 'repeated family mismatch is refused before output creation or application launch');
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const source = 'def f():\n    return 1\n';
function page(rows = ['  ┃ # Wrote demo.py', '  ┃   1 def f():', '  ┃   2     return 1', 'def UI_keyword():']) {
  return { frame: 7, rendering: false, screen: rows, cells: rows.map(row => Array.from(row.padEnd(60), (text, x) => ({
    text, width: 1, fgMode: 0x3000000, fg: x < 8 ? 0xff0000 : 0xe6edf3, bgMode: 0x3000000, bg: 0x0d1117,
    bold: false, dim: false, italic: false, underline: false, strike: false, inverse: false,
  }))) };
}

test('OpenCode readiness rejects uniform explicit RGB source despite colored header, gutter and unrelated code-like UI', () => {
  const candidate = page(), alignment = mapOpenCodeSource(source, [candidate]);
  candidate.cells[3][0].fg = 0xabcdef;
  assert.equal(alignment.bodyColumn, 8);
  assert.deepEqual(alignment.maps[0].map(range => range.row), [1, 2]);
  assert.equal(styledSourceWitness(source, candidate, alignment), null);
  assert.equal(normalizeSource(source, [candidate], alignment.maps).coveredLines, 2);
});

test('OpenCode readiness distinguishes a mapped styled source publication from background-only changes', () => {
  const candidate = page(), alignment = mapOpenCodeSource(source, [candidate]);
  candidate.cells[1][8].bg = 0xabcdef;
  assert.equal(styledSourceWitness(source, candidate, alignment), null);
  candidate.cells[1][8].fg = 0xff7b72;
  const witness = styledSourceWitness(source, candidate, alignment);
  assert.equal(witness.frame, 7);
  assert.equal(witness.styles.length, 2);
  candidate.cells[1][8].fg = 0xe6edf3;
  candidate.cells[1][8].italic = true;
  assert.equal(styledSourceWitness(source, candidate, alignment).styles.length, 2);
});

test('OpenCode readiness requires native frame completion, not arbitrary saved screen colors', () => {
  const candidate = page(), alignment = mapOpenCodeSource(source, [candidate]);
  candidate.frame = 0;
  assert.throws(() => styledSourceWitness(source, candidate, alignment), /completed native synchronized frame/);
});

test('OpenCode source readiness rejects a partial new native frame after an older completed one', () => {
  const candidate = page(), alignment = mapOpenCodeSource(source, [candidate]);
  candidate.cells[1][8].fg = 0xff7b72;
  assert.equal(styledSourceWitness(source, candidate, alignment).frame, 7, 'completed positive control');
  candidate.rendering = true;
  assert.throws(() => styledSourceWitness(source, candidate, alignment), /completed native synchronized frame/);
});

test('OpenCode alignment does not certify missing, changed or whitespace-trimmed source', () => {
  const candidate = page(), alignment = mapOpenCodeSource(source, [candidate]);
  for (const changed of ['def f():\nreturn 1\n', 'def f():\n    return 2\n', source + '# missing\n']) {
    assert.throws(() => normalizeSource(changed, [candidate], alignment.maps), /mismatch|coverage|range/i);
  }
});

test('OpenCode neutral workspace refuses a foreign ancestor theme directory without reading it', () => {
  const parent = mkdtempSync(join(tmpdir(), 'hc-native-ancestor-'));
  try {
    mkdirSync(join(parent, '.opencode'));
    const nested = join(parent, 'nested'); mkdirSync(nested);
    assert.throws(() => neutralWorkspace(nested), /foreign .opencode ancestor/);
    assert.deepEqual(readdirSync(nested), [], 'the rejected owned workspace is cleaned up');
    assert.deepEqual(readdirSync(parent).sort(), ['.opencode', 'nested']);
  } finally { rmSync(parent, { recursive: true, force: true }); }
});

test('OpenCode neutral workspace belongs to the explicit clean parent, not the result or user project', () => {
  assert.throws(() => neutralWorkspace(), /explicit prepared neutral run root/);
  const parent = mkdtempSync(join(tmpdir(), 'hc-native-workspace-'));
  try { assert.equal(dirname(neutralWorkspace(parent)), parent); }
  finally { rmSync(parent, { recursive: true, force: true }); }
});

test('OpenCode capture rejects unknown or GUI-variant theme IDs instead of certifying native fallback', () => {
  for (const name of ['github', 'one-dark', 'lucent-orng', 'catppuccin-frappe']) for (const variant of ['dark', 'light']) assert.doesNotThrow(() => validateTheme(name, variant));
  for (const name of ['missing-theme', 'github-dark', 'system']) assert.throws(() => validateTheme(name, 'dark'), /built-in family/);
  assert.throws(() => validateTheme('github', 'auto'), /variant must be/);
});

test('OpenCode effective theme requires applied native TUI configuration, not core debug config', () => {
  const parent = mkdtempSync(join(tmpdir(), 'hc-native-tui-config-'));
  try {
    const configPath = join(parent, 'tui with space.json'), kvPath = join(parent, 'kv.json');
    writeFileSync(configPath, JSON.stringify({ theme: 'github', mouse: false, diff_style: 'stacked' }));
    writeFileSync(kvPath, JSON.stringify({ theme: 'github', theme_mode_lock: 'dark', tool_details_visibility: true, sidebar: 'hide' }));
    const nativeLog = 'message="applying tui config" path=' + JSON.stringify(configPath) + ' order=1\n';
    const result = verifyThemeState('github', 'dark', configPath, kvPath, nativeLog);
    assert.equal(result.family, 'github');
    assert.equal(result.evidence.nativeApplied.records, 1);
    for (const invalid of ['{}', '{"theme":"github"}', nativeLog.replace('with space', 'foreign')]) assert.throws(() => verifyThemeState('github', 'dark', configPath, kvPath, invalid), /did not confirm|undeclared configuration/);
    assert.throws(() => verifyThemeState('github', 'light', configPath, kvPath, nativeLog), /variant lock/);
    writeFileSync(configPath, JSON.stringify({ theme: 'opencode', mouse: false, diff_style: 'stacked' }));
    assert.throws(() => verifyThemeState('github', 'dark', configPath, kvPath, nativeLog), /immutable TUI configuration changed/);
  } finally { rmSync(parent, { recursive: true, force: true }); }
});

test('OpenCode source map uses its observed two-column tab expansion rather than the Pi four-column default', () => {
  const tabbed = 'def f():\n\treturn 1\n';
  const candidate = page(['  ┃ # Wrote demo.py', '  ┃   1 def f():', '  ┃   2   return 1']);
  const alignment = mapOpenCodeSource(tabbed, [candidate]);
  const normalized = normalizeSource(tabbed, [candidate], alignment.maps, { tabSize: alignment.tabSize });
  assert.equal(alignment.tabSize, 2);
  const tab = normalized.spans.find(span => span.text === '\t');
  assert.equal(tab.columns, 2);
  assert.equal(tab.projection.map(cell => cell.text).join(''), '  ');
  const wrong = mapOpenCodeSource(tabbed, [candidate], { tabSize: 4 });
  assert.throws(() => normalizeSource(tabbed, [candidate], wrong.maps, { tabSize: 4 }), /Incomplete source coverage/);
});

test('OpenCode inline tabs keep fixed native width at odd logical columns', () => {
  const tabbed = 'def f():\n\tx = "ab\tZ"\n';
  const candidate = page(['  ┃ # Wrote demo.py', '  ┃   1 def f():', '  ┃   2   x = "ab  Z"']);
  const alignment = mapOpenCodeSource(tabbed, [candidate]);
  const normalized = normalizeSource(tabbed, [candidate], alignment.maps, { tabSize: alignment.tabSize, tabMode: alignment.tabMode });
  assert.equal(normalized.tabMode, 'fixed');
  assert.deepEqual(normalized.spans.filter(span => span.text === '\t').map(span => span.columns), [2, 2]);
  const wrong = mapOpenCodeSource(tabbed, [candidate], { tabSize: 2, tabMode: 'stops' });
  assert.throws(() => normalizeSource(tabbed, [candidate], wrong.maps, { tabSize: 2, tabMode: 'stops' }), /Incomplete source coverage/);
});

test('OpenCode imported metadata selects a real pinned offline-catalogue model without a model invocation', () => {
  const root = mkdtempSync(join(tmpdir(), 'hc-native-session-model-'));
  try {
    const path = join(root, 'session.json');
    writeSessionFixture({ kind: 'source', id: 'unit-native-model', filename: 'demo.py', content: source }, root, 'ses_unitmodel', path);
    const session = JSON.parse(readFileSync(path, 'utf8'));
    // Verified with the pinned executable's network-isolated `models opencode` catalogue command.
    const selected = { providerID: 'opencode', modelID: 'big-pickle' };
    const user = session.messages.find(message => message.info.role === 'user');
    const assistant = session.messages.find(message => message.info.role === 'assistant');
    assert.deepEqual(user.info.model, selected);
    assert.equal(assistant.info.providerID, selected.providerID);
    assert.equal(assistant.info.modelID, selected.modelID);
    assert.equal(assistant.parts[0].state.status, 'completed');
    assert.equal(assistant.parts[0].state.input.content, source);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('OpenCode native diff style is explicit while source capture remains stacked by default', () => {
  const root = mkdtempSync(join(tmpdir(), 'hc-native-diff-style-'));
  try {
    const config = join(root, 'tui.json'), kv = join(root, 'kv.json');
    writeFileSync(config, JSON.stringify({ theme: 'github', mouse: false, diff_style: 'auto' }));
    writeFileSync(kv, JSON.stringify({ theme: 'github', theme_mode_lock: 'dark', tool_details_visibility: true, sidebar: 'hide' }));
    const log = 'message="applying tui config" path=' + JSON.stringify(config) + '\n';
    assert.equal(verifyThemeState('github', 'dark', config, kv, log, 'auto').evidence.diffStyle, 'auto');
    assert.throws(() => verifyThemeState('github', 'dark', config, kv, log), /diff style/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
